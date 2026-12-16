import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { MAX_GALLERY_METADATA_BYTES, MAX_GALLERY_REPORT_PATH_LENGTH } from "./GalleryDlExecutorHost.service.js";
import { PublicationRecord } from "./YtDlpExecutorPublication.model.js";
import type { TaskInput } from "@vidbee/task-queue/Task.model";

const PRIVATE_MARKER = "__VIDBEE_YTDLP_PUBLICATION__";
const MAX_FRAME_LENGTH = MAX_GALLERY_METADATA_BYTES + MAX_GALLERY_REPORT_PATH_LENGTH * 6 + 256;
const decodePublication = S.decodeOption(PublicationRecord);
const encodeMetadata = S.encodeOption(S.fromJsonString(S.Unknown));
const utf8 = new TextEncoder();

interface PublicationSource {
  readonly id: string;
  readonly site: "facebook" | "tiktok";
}

export function publicationSource(input: TaskInput): PublicationSource | undefined {
  if (
    (input.kind !== "video" && input.kind !== "subscription-item") ||
    (input.rawArgs?.length ?? 0) !== 0 ||
    input.options?.type === "audio" ||
    input.options?.mediaKind === "photo" ||
    input.options?.mediaKind === "recording"
  )
    return undefined;
  const url = URL.parse(input.url);
  if (
    url === null ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== ""
  )
    return undefined;
  if (/^(?:(?:www|m)\.)?facebook\.com$/.test(url.hostname)) {
    const id = /^\/reel\/(\d{1,32})\/?$/.exec(url.pathname)?.[1];
    if (id !== undefined) return { site: "facebook", id };
  }
  if (/^(?:(?:www|m)\.)?tiktok\.com$/.test(url.hostname)) {
    const id = /^\/@[A-Za-z0-9_.]+\/video\/(\d{1,32})\/?$/.exec(url.pathname)?.[1];
    if (id !== undefined) return { site: "tiktok", id };
  }
  return undefined;
}

export function publicationPrintTemplate(site: PublicationSource["site"]): string {
  const fields = "id,filepath,description,timestamp,comment_count,uploader_id,tags";
  // TikTok's uploader is the unique account handle. Facebook's uploader can be a page title.
  return `after_move:${PRIVATE_MARKER}\t%(.{${fields}${site === "tiktok" ? ",uploader" : ""}})j`;
}

export const decodePublicationMember = (source: PublicationSource) => (frame: string) => {
  if (!Str.startsWith("\t")(frame)) return undefined;
  const record = Option.getOrUndefined(decodePublication(Str.slice(1)(frame)));
  if (record === undefined || record.id !== source.id || record.filepath === "") return undefined;
  const { id, filepath, description, timestamp, comment_count, uploader_id, tags, uploader } = record;
  const metadata = encodeMetadata({
    site: source.site,
    kind: "video-publication",
    id,
    description: description ?? undefined,
    timestamp: timestamp ?? undefined,
    comment_count: comment_count ?? undefined,
    uploader_id: uploader_id ?? undefined,
    tags: tags ?? undefined,
    uploader:
      source.site === "tiktok" && uploader != null && /^[A-Za-z0-9_.]{1,64}$/.test(uploader) ? uploader : undefined,
  });
  if (Option.isNone(metadata) || utf8.encode(metadata.value).length > MAX_GALLERY_METADATA_BYTES) return undefined;
  return { path: filepath, metadata: metadata.value };
};

/** Hold possible marker bytes until they can be distinguished from public output. */
function publicationTextFilter(receive?: (frame: string) => void) {
  let prefix = "";
  let privateLine = false;
  let frame: string | undefined;
  return (chunk: string): string => {
    let text = prefix + chunk;
    prefix = "";
    let visible = "";
    while (text !== "") {
      if (privateLine) {
        const newline = Option.getOrElse(Str.indexOf("\n")(text), () => -1);
        const end = newline < 0 ? text.length : newline;
        if (frame !== undefined) {
          frame = frame.length + end <= MAX_FRAME_LENGTH ? frame + Str.slice(0, end)(text) : undefined;
        }
        if (newline < 0) break;
        if (frame !== undefined) receive?.(frame);
        text = Str.slice(newline + 1)(text);
        privateLine = false;
        continue;
      }
      const marker = Option.getOrElse(Str.indexOf(PRIVATE_MARKER)(text), () => -1);
      if (marker >= 0) {
        visible += Str.slice(0, marker)(text);
        text = Str.slice(marker + PRIVATE_MARKER.length)(text);
        frame = receive === undefined ? undefined : "";
        privateLine = true;
        continue;
      }
      let suffixLength = Math.min(text.length, PRIVATE_MARKER.length - 1);
      while (suffixLength > 0 && !Str.startsWith(Str.slice(-suffixLength)(text))(PRIVATE_MARKER)) suffixLength--;
      if (suffixLength > 0) prefix = Str.slice(-suffixLength)(text);
      visible += Str.slice(0, text.length - suffixLength)(text);
      break;
    }
    return visible;
  };
}

export function publicationStreamFilter(receive?: (frame: string) => void) {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const filter = publicationTextFilter(receive);
  return (chunk: Uint8Array): Uint8Array => utf8.encode(filter(decoder.decode(chunk, { stream: true })));
}

export function sanitizePublicationError(message: string): string {
  return publicationTextFilter()(message);
}

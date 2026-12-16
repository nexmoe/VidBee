import * as S from "effect/Schema";
import { MAX_GALLERY_REPORT_PATH_LENGTH } from "./GalleryDlExecutorHost.service.js";

export const PublicationRecord = S.fromJsonString(
  S.Struct({
    id: S.String.check(S.isPattern(/^\d{1,32}$/)),
    filepath: S.String.check(S.isMaxLength(MAX_GALLERY_REPORT_PATH_LENGTH)),
    description: S.String.pipe(S.NullOr, S.optional),
    timestamp: S.Finite.pipe(S.NullOr, S.optional),
    comment_count: S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(S.NullOr, S.optional),
    uploader_id: S.String.check(S.isMaxLength(256)).pipe(S.NullOr, S.optional),
    tags: S.String.pipe(S.Array, S.NullOr, S.optional),
    uploader: S.String.pipe(S.NullOr, S.optional),
  })
);

import { dual } from "effect/Function";
/**
 * Kind-specific success guards for `running/processing → completed`.
 *
 * Download tasks still require a non-empty output file; subtitle tasks also
 * require their committed transcript. Transcription tasks
 * require a committed transcript or explicit no-speech result — never a
 * media file check.
 */
import type { TaskKind, TaskOutput } from "./types.js";

export interface OutputCompleteCheck {
  filePresent: (path: string) => boolean;
}

export const isOutputComplete: {
  (kind: TaskKind, output: TaskOutput, check: OutputCompleteCheck): boolean;
  (output: TaskOutput, check: OutputCompleteCheck): (kind: TaskKind) => boolean;
} = dual(3, (kind: TaskKind, output: TaskOutput, check: OutputCompleteCheck): boolean => {
  if (kind === "social-media") {
    return Boolean(
      output.collectionSummary &&
        output.collectionSummary.reason !== "incomplete" &&
        output.collectionSummary.failed === 0 &&
        output.outputDirectory &&
        check.filePresent(output.outputDirectory) &&
        check.filePresent(output.collectionSummary.manifestPath)
    );
  }
  if (
    kind === "instagram-profile-category" ||
    kind === "pinterest-gallery" ||
    kind === "vsco-gallery" ||
    kind === "facebook-gallery" ||
    kind === "tiktok-photo" ||
    kind === "threads-post" ||
    kind === "threads-profile" ||
    kind === "snapchat-media" ||
    kind === "linkedin-media" ||
    kind === "vk-media"
  ) {
    return Boolean(
      output.outputDirectory &&
        output.fileCount &&
        output.fileCount > 0 &&
        output.size > 0 &&
        (output.failedCount ?? 0) === 0 &&
        check.filePresent(output.outputDirectory)
    );
  }
  if (kind === "transcription") {
    const result = output.transcript;
    return Boolean(result?.transcriptId && (result.resultKind === "transcript" || result.resultKind === "no-speech"));
  }
  if (
    kind === "subtitles" &&
    !(output.transcript?.resultKind === "transcript" && Boolean(output.transcript.transcriptId))
  ) {
    return false;
  }
  return Boolean(output.filePath) && output.size > 0 && check.filePresent(output.filePath);
});

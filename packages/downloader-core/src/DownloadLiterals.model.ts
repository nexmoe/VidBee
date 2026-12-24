import { LiteralKit } from "@vidbee/schema/LiteralKit";

export const FacebookMapCategory = LiteralKit(["photos", "albums", "reels"]);
export const DownloadMediaType = LiteralKit(["audio", "video"]);
export const OnlyFansFeed = LiteralKit(["messages", "media"]);
export const SnapchatUrlKind = LiteralKit(["profile", "stories", "spotlights", "story-snap", "spotlight"]);
export const SnapchatMapCategory = LiteralKit(["stories", "spotlight"]);
export const LinkedInUrlKind = LiteralKit(["profile", "photo", "background", "posts", "post"]);
export const LinkedInMapCategory = LiteralKit(["posts", "photos"]);
export const VkUrlKind = LiteralKit(["profile", "photos", "videos", "clips", "photo", "video", "clip"]);
export const VkMapCategory = LiteralKit(["photos", "videos", "clips"]);
export const ThreadsUrlKind = LiteralKit(["post", "profile"]);
export const VscoUrlKind = LiteralKit(["gallery", "media", "video"]);
export const YouTubeUrlKind = LiteralKit(["channel", "video"]);
/** Channel tabs a map can list. YouTube names the Live tab `streams` in its URLs. */
export const YouTubeChannelTab = LiteralKit(["videos", "shorts", "streams"]);
export const SubtitleSkipReason = LiteralKit(["auth-required", "automatic-captions-disabled"]);
export const ProcessOutputEnd = LiteralKit(["stdoutEnd", "stderrEnd"]);
export const TerminationSignal = LiteralKit(["SIGTERM", "SIGKILL"]);
export const ProcessOutputChannel = LiteralKit(["stdout", "stderr"]);
export const GalleryOutputFailureKind = LiteralKit(["unknown", "output-missing"]);
export const SubtitleVisibility = LiteralKit(["public", "private", "unlisted"]);
export const YtDlpPreflightFailureKind = LiteralKit(["unknown", "binary-missing"]);

export const SubtitleSourceKeys = LiteralKit(["type", "url"]);
export const InstagramInspectionKeys = LiteralKit([
  "inspectionId",
  "profile",
  "totalSourceCount",
  "totalAssetCount",
  "mapping",
]);

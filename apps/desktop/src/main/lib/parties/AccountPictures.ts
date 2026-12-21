/**
 * A profile picture that a mapper just read from its site. The signed URL expires within days, so consume it at once.
 *
 * @category models
 * @since 0.0.0
 */
export interface AccountPicture {
  readonly pictureUrl: string;
  readonly profileUrl: string;
}
type Listener = (picture: AccountPicture) => void;
let installed: { readonly listener: Listener } | undefined;

/**
 * Register the library's consumer for this desktop boot. The returned disposer only removes its own registration.
 *
 * **Example** (Count announced pictures without recording signed URLs)
 *
 * ```ts
 * import { observeAccountPictures } from "./AccountPictures.js"
 * export const follow = (count: () => void) => observeAccountPictures(() => count())
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export const observeAccountPictures = (listener: Listener): (() => void) => {
  const sink = { listener };
  installed = sink;
  return () => {
    if (installed === sink) installed = undefined;
  };
};

/**
 * Hand a freshly mapped picture to the library. Without a registered consumer the picture is dropped.
 *
 * **Example** (Announce the picture found beside a mapped profile)
 *
 * ```ts
 * import { announceAccountPicture } from "./AccountPictures.js"
 * export const mapped = (pictureUrl: string) =>
 *   announceAccountPicture({ profileUrl: "https://www.instagram.com/northline/", pictureUrl })
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export const announceAccountPicture = (picture: AccountPicture): void => installed?.listener(picture);

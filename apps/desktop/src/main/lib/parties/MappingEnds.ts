type Listener = () => void;
let installed: { readonly listener: Listener } | undefined;

/**
 * Register the library's consumer for this desktop boot. The returned disposer only removes its own registration.
 *
 * **Example** (Schedule work after each map)
 *
 * ```ts
 * import { observeMappingEnds } from "./MappingEnds.js"
 * export const follow = (schedule: () => void) => observeMappingEnds(schedule)
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export const observeMappingEnds = (listener: Listener): (() => void) => {
  const sink = { listener };
  installed = sink;
  return () => {
    if (installed === sink) installed = undefined;
  };
};

/**
 * Report that a mapper has just released a profile and saved what it found, whoever asked for the map. Without a
 * registered consumer nothing happens.
 *
 * **Example** (Report the end of a map)
 *
 * ```ts
 * import { announceMappingEnd } from "./MappingEnds.js"
 * export const follow = (map: Promise<void>) => map.finally(announceMappingEnd)
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export const announceMappingEnd = (): void => installed?.listener();

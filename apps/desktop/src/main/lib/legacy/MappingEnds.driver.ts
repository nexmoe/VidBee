import type { OnlyFansProfiles } from '@vidbee/browser-capture-legacy/onlyfans-profile'
import type { InstagramProfileInspector } from '@vidbee/downloader-core-legacy'
import type { SocialProfileManager } from '@vidbee/downloader-core-legacy/social-profile-manager'
import { announceMappingEnd } from '../parties/MappingEnds'

const pollMs = 2000

/** Look again until a map that runs in the background has ended. The timer never keeps the application open. */
const announceOnce = (ended: () => boolean, waitMs: number): void => {
  setTimeout(() => {
    let over = true
    try {
      over = ended()
    } catch {
      // A mapper that no longer answers has nothing left to wait for.
    }
    if (over) {
      announceMappingEnd()
    } else {
      announceOnce(ended, waitMs)
    }
  }, waitMs).unref()
}

const announceAfter = <T>(map: Promise<T>): Promise<T> => {
  Promise.resolve(map).then(announceMappingEnd, announceMappingEnd)
  return map
}

/** Report every Instagram map of this inspector once its result is saved. */
export const announceInstagramMaps = <
  T extends Pick<InstagramProfileInspector, 'inspectStoredProfile'>
>(
  inspector: T
): T => {
  // `inspect` goes through this method as well.
  const { inspectStoredProfile } = inspector
  inspector.inspectStoredProfile = (...input) => {
    const inspection = inspectStoredProfile.apply(inspector, input)
    const [, , categories] = input
    // Without a category it only reads what earlier maps saved. Windows and agents poll that way.
    return categories?.length === 0 ? inspection : announceAfter(inspection)
  }
  return inspector
}

/** Report every social map of this manager once its result is saved, also when a queued map is stopped. */
export const announceSocialMaps = <
  T extends Pick<SocialProfileManager, 'jobs' | 'map' | 'mapAndWait' | 'stop'>
>(
  manager: T,
  waitMs = pollMs
): T => {
  const { map, mapAndWait, stop } = manager
  manager.map = (...input) => {
    const [, category] = input
    const started = map.apply(manager, input)
    announceOnce(
      () =>
        !manager
          .jobs()
          .some((job) => job.profileUrl === started.profileUrl && job.category === category),
      waitMs
    )
    return started
  }
  manager.mapAndWait = (...input) => announceAfter(mapAndWait.apply(manager, input))
  // A stopped job leaves the registry before its last page is saved.
  manager.stop = (...input) => announceAfter(stop.apply(manager, input))
  return manager
}

/** Report every OnlyFans or Fansly map of this owner once the browser session is released. */
export const announceBrowserMaps = <T extends Pick<OnlyFansProfiles, 'command' | 'get'>>(
  profiles: T,
  waitMs = pollMs
): T => {
  const { command } = profiles
  profiles.command = async (input) => {
    const profile = await command.apply(profiles, [input])
    if (input.action === 'map') {
      announceOnce(() => profiles.get(input.url).state !== 'mapping', waitMs)
    }
    return profile
  }
  return profiles
}

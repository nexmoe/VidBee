import { makeCollections } from "./PartyCollections.js";
import { makeDirectory } from "./PartyDirectory.js";
import { makeEvidence } from "./PartyEvidence.js";
import { makeLibrary } from "./PartyLibrary.js";
import { makeLinks } from "./PartyLinks.js";
import { makeMedia } from "./PartyMedia.js";
import { makeRecovery } from "./PartyRecovery.js";
import { makeSession } from "./PartySession.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { StorageOwner } from "./PartyRecovery.js";
import type { Store } from "./PartyStore.js";

/**
 * Give all library operations one session and the same store. Recreate the services after a database swap.
 *
 * **Example** (Load the header for a party after opening the store)
 *
 * ```ts
 * import { makePartyServices } from "./PartyServices.js"
 * export const header = (ports: Parameters<typeof makePartyServices>[0]) =>
 *   makePartyServices(ports).directory.get("band")
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makePartyServices = (options: {
  readonly db: Store;
  readonly files: PartyFiles;
  readonly storage: StorageOwner;
  readonly liveTask: (id: string, path: string) => boolean;
}) => {
  const { db } = options;
  const session = makeSession();
  const evidence = makeEvidence(db);
  const directory = makeDirectory({ db, evidence, session });
  const library = makeLibrary({ db, directory, session });
  const media = makeMedia({ ...options, evidence, library, session });
  const links = makeLinks({ db, evidence, library, files: options.files, session });
  const recovery = makeRecovery({ ...options, session, evidence, library });
  const collections = makeCollections({ db, evidence, session });
  return { db, session, evidence, directory, library, links, media, recovery, collections };
};
/**
 * Services sharing one open store and one collection of opaque document tokens.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyServices = ReturnType<typeof makePartyServices>;

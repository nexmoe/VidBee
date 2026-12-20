/**
 * Store immutable review selections and their queue handoffs in the party database.
 * Only pending and active rows reserve a download across batches.
 *
 * **Example** (Include the tables before advancing the store version)
 * ```ts
 * import { downloadSchema } from "./PartyDownloadSchema.js"
 * export const migration = [...downloadSchema, "PRAGMA user_version=10"]
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const downloadSchema: ReadonlyArray<string> = [
  `CREATE TABLE download_batch (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL, created INTEGER NOT NULL,
    phase TEXT NOT NULL CHECK(phase IN ('preview','running','paused','cancelled','complete')),
    reason TEXT, client INTEGER, session TEXT, turn INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  "CREATE INDEX download_turn ON download_batch(phase,turn,created,id)",
  "CREATE INDEX download_clock ON download_batch(turn)",
  `CREATE TABLE download_item (
    batch TEXT NOT NULL REFERENCES download_batch(id) ON DELETE CASCADE,
    identity TEXT NOT NULL, party TEXT NOT NULL, round INTEGER NOT NULL,
    candidate TEXT NOT NULL, target TEXT NOT NULL, task TEXT NOT NULL UNIQUE,
    state TEXT NOT NULL CHECK(state IN ('preview','pending','active','completed','failed','skipped')),
    retry INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(batch,identity)
  ) STRICT`,
  "CREATE UNIQUE INDEX download_reserved ON download_item(identity) WHERE state IN ('pending','active')",
  "CREATE INDEX download_next ON download_item(batch,state,round)",
  "CREATE INDEX download_active ON download_item(state,batch)",
  "CREATE INDEX download_party ON download_item(party,batch)",
];

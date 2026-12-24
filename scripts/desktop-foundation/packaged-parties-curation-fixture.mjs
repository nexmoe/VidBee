import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { crc32 } from 'node:zlib'

export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const subject = 'Studio Sample'
const extras = Array.from({ length: 200 }, (_, i) => 'X' + String(i).padStart(3, '0'))
export const candidates = ['A', 'C', 'F', 'G', ...extras]

// A PNG comment changes the file identity without changing the pixels.
export function copyWithComment(png, comment) {
  assert.equal(png.subarray(-8, -4).toString(), 'IEND')
  const data = Buffer.from('tEXtComment\0' + comment)
  const chunk = Buffer.alloc(8 + data.length)
  chunk.writeUInt32BE(data.length - 4)
  data.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(data), data.length + 4)
  return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)])
}

export function graphDigest(db) {
  const tables = ['party', 'account', 'claim', 'content', 'occurrence', 'observation',
    'appearance', 'answer_version', 'exclusion', 'reference']
  return digest(JSON.stringify(tables.map(table =>
    db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all())))
}

export async function createReviewStills(work, main, encode, smallIds) {
  const media = path.join(work, 'stills')
  await fs.mkdir(media, { mode: 0o700 })
  const file = id => path.join(media, id + '.png')
  const figure = x => 'drawbox=x=' + (x + 70) + ':y=175:w=180:h=180:c=white:t=fill,' +
    'drawbox=x=' + x + ':y=375:w=320:h=480:c=white:t=fill'
  for (const [id, filter] of [
    ['A', 'testsrc=size=1024x1024'],
    ['C', 'smptebars=size=2048x1024,' + figure(350) + ',' + figure(1374)],
    ['F', 'testsrc2=size=1024x1024']
  ]) {
    await encode(['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', filter,
      '-frames:v', '1', '-threads', '1', '-update', '1', file(id)])
  }
  const a = await fs.readFile(file('A'))
  await fs.writeFile(file('B'), a, { flag: 'wx' })
  await fs.writeFile(file('G'), copyWithComment(a, 'repost'), { flag: 'wx' })
  const small = await fs.readFile(path.join(main.media, 'Z-unrelated.png'))
  for (const id of smallIds) {
    await fs.writeFile(file(id), copyWithComment(small, id), { flag: 'wx' })
  }
  return file
}

export async function createCurationSeed(work, main, encode) {
  const { tsImport } = await import('tsx/esm/api')
  const schema = await tsImport('../../apps/desktop/src/main/lib/parties/PartySchema.ts', import.meta.url)
  const { physicalStamp } = await tsImport('../../apps/desktop/src/main/lib/parties/PartyFilesNode.ts', import.meta.url)
  const seed = path.join(work, 'curation-seed')
  // The general fixture has saved profiles that would discover additional
  // accounts on startup. This journey owns the entire input graph.
  await fs.mkdir(seed, { mode: 0o700 })
  for (const name of ['config.json', 'ai.json']) {
    await fs.copyFile(path.join(main.seed, name), path.join(seed, name), fs.constants.COPYFILE_EXCL)
  }
  const other = ['D', 'E', 'excluded', 'other']
  const file = await createReviewStills(work, main, encode, [...extras, ...other])
  const db = new DatabaseSync(path.join(seed, 'parties.db'))
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN')
    for (const statements of [schema.initialSchema, schema.secondSchema, schema.thirdSchema,
      schema.fourthSchema, schema.fifthSchema, schema.sixthSchema, schema.seventhSchema, schema.eighthSchema,
      schema.ninthSchema, schema.tenthSchema, schema.eleventhSchema, schema.twelfthSchema, schema.thirteenthSchema,
      schema.fourteenthSchema]) {
      for (const ddl of statements) db.exec(ddl)
    }
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, schema.schemaVersion)
    const person = db.prepare("INSERT INTO party VALUES(?,?,'person',?)")
    person.run('P', subject, 'P')
    person.run('Q', 'Second Subject', 'Q')
    db.exec("INSERT INTO account(id,site,handle,url) VALUES('studio','x','studio','https://x.com/studio'); INSERT INTO claim VALUES('studio','P')")
    const content = db.prepare("INSERT INTO content(id,sha,kind) VALUES(?,?,'image')")
    const occurrence = db.prepare('INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,?,1)')
    const observation = db.prepare(`INSERT INTO observation VALUES(?,?,'studio','studio','posts',?,'1',?,'publisher','supported',1)`)
    const verdict = db.prepare('INSERT INTO appearance VALUES(?,?,?)')
    for (const id of [...candidates, ...other]) {
      content.run(id, digest(await fs.readFile(file(id))))
      for (const copy of id === 'A' ? ['A', 'B'] : [id]) {
        occurrence.run(copy, id, file(copy), physicalStamp(await fs.stat(file(copy), { bigint: true })))
        observation.run(copy, copy, 'post-' + copy, 'task-' + copy)
      }
      if (id !== 'D') verdict.run(id === 'other' ? 'Q' : 'P', id, id === 'E' ? 'absent' : 'appears')
    }
    verdict.run('Q', 'C', 'appears')
    db.exec(`INSERT INTO answer_version SELECT party_id,item_id,1 FROM appearance;
      INSERT INTO exclusion VALUES('P','excluded');
      INSERT INTO reference VALUES('P','A',0),('P','C',0),('P','F',0),('P','G',0),('P','X000',0);`)
    db.exec(schema.rebuildAccounts)
    db.exec(schema.rebuildDirty)
    db.exec('DELETE FROM dirty; UPDATE library SET revision=1; COMMIT')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
    await fs.writeFile(path.join(work, 'graph.sha256'), graphDigest(db), { flag: 'wx' })
  } finally {
    db.close()
  }
  await fs.mkdir(path.join(seed, 'party-recovery'))
  await fs.writeFile(path.join(seed, 'party-recovery/generation'), '0', { flag: 'wx' })
  return seed
}

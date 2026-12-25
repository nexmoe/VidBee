import { expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import { graphContext, graphSchema } from '../../src/main/lib/parties/PartyGraph.js'
import {
  fifteenthSchema,
  fourthSchema,
  initialSchema,
  secondSchema,
  thirdSchema
} from '../../src/main/lib/parties/PartySchema.js'

const fixture = (test) => {
  const db = new Database(':memory:')
  try {
    db.pragma('foreign_keys=ON')
    for (const ddl of [
      ...initialSchema,
      ...secondSchema,
      ...thirdSchema,
      ...fourthSchema,
      ...fifteenthSchema
    ]) {
      db.exec(ddl)
    }
    const installed = db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='party_graph'")
      .get()
    if (installed === undefined) {
      for (const ddl of graphSchema) {
        db.exec(ddl)
      }
    }
    const read = () => {
      const rows = Array.from(
        db.prepare('SELECT node FROM party_graph').iterate(),
        ({ node }) => node
      )
      return JSON.parse(`{"@context":${graphContext},"@graph":[${rows.join(',')}]}`)
    }
    test(db, read)
  } finally {
    db.close()
  }
}

const id = (kind, ...keys) =>
  `https://vidbee.org/id/parties/${kind}/${keys.map((key) => Buffer.from(key).toString('hex')).join('/')}`
const index = (doc) => new Map(doc['@graph'].map((node) => [node.id, node]))
const typed = (doc, type) =>
  doc['@graph'].filter((node) =>
    Array.isArray(node.type) ? node.type.includes(type) : node.type === type
  )

const seed = (db) =>
  db.exec(`
  INSERT INTO party VALUES ('p','Quartz Demo','person','p'),('q','Synthetic Archive','organization','q'),
    ('r','Fixture Collective','collective','r');
  INSERT INTO account(id,site,handle,url) VALUES
    ('selected','instagram','quartz_demo','https://www.instagram.com/quartz_demo/'),
    ('second','instagram','archive_demo','https://www.instagram.com/archive_demo/'),
    ('unused','instagram','staged','https://www.instagram.com/staged/'),
    ('unsafe','instagram','unsafe','https://www.instagram.com.evil.invalid/fixture');
  INSERT INTO claim VALUES ('selected','p'),('second','q'),('unsafe','r');
  INSERT INTO content VALUES ('one',printf('%064x',1),'image',1),('two',printf('%064x',2),'video',1),
    ('ignored',printf('%064x',3),'audio',1),('quarantined',NULL,'image',1),
    ('provisional',NULL,'image',1),('third',printf('%064x',4),'image',1);
  INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES
    ('first','one','/fixture/private/first.jpg','private-stamp',1700000000123),
    ('next','two','/fixture/private/next.mp4','private-stamp',1700000000124),
    ('ignored','ignored','/fixture/private/ignored.jpg','private-stamp',1700000000125),
    ('quarantined','quarantined','/fixture/private/quarantined.jpg','private-stamp',1700000000126),
    ('provisional','provisional','/fixture/private/provisional.jpg','private-stamp',1700000000127),
    ('third','third','/fixture/private/third.jpg','private-stamp',1700000000128);
  INSERT INTO ignored VALUES (printf('%064x',3));
  INSERT INTO quarantine VALUES ('quarantined');
  INSERT INTO pending_member(task_id,attempt_id,created,completed,path) VALUES ('stage','stage',1,2,'/fixture/stage');
  INSERT INTO pending_social VALUES ('stage','/fixture/stage','{"secret":"dormant-secret"}');

  INSERT INTO social_actor VALUES
    ('author','instagram','internalauthor','quartz_demo','990','selected'),
    ('tagged','instagram','internaltagged','archive_demo','991','second'),
    ('commenter','instagram','internalcommenter','art_demo','992',NULL),
    ('coauthor','instagram','internalcoauthor','music_demo','993',NULL),
    ('forgotten','instagram','private-forgotten','forgotten_actor','994',NULL),
    ('orphan','instagram','private-orphan','orphan_actor','995',NULL);
  INSERT INTO social_run(id,request_id,account_id,site,handle,url,listing,tool,version,started,finished,count,status,reason)
  VALUES
    ('download','private-download-request','selected','instagram','quartz_demo','https://www.instagram.com/quartz_demo/',
      'tagged-media','download','1.2.3',1700000000100,1700000000122,2,'observed',NULL),
    ('forgotten-download','private-forgotten-request','selected','instagram','quartz_demo','https://www.instagram.com/quartz_demo/',
      'posts','download','1.2.3',1700000000100,1700000000122,1,'observed',NULL),
    ('followers','f1','selected','instagram','quartz_demo','https://www.instagram.com/quartz_demo/',
      'followers','reader','2',1700000000100,1700000000130,1,'observed',NULL),
    ('following','f2','selected','instagram','quartz_demo','https://www.instagram.com/quartz_demo/',
      'following','reader','2',1700000000100,1700000000130,1,'partial','rate_limit'),
    ('comments','c1','selected','instagram','quartz_demo','https://www.instagram.com/quartz_demo/',
      'comments','reader','2',1700000000100,1700000000130,2,'partial','limited'),
    ('zero','empty','selected','instagram','quartz_demo','https://www.instagram.com/quartz_demo/',
      'posts','reader','2',1700000000100,1700000000130,0,'unavailable','requires_sign_in'),
    ('staged','staged','unused','instagram','staged','https://www.instagram.com/staged/',
      'posts','reader','2',1700000000100,NULL,0,'queued',NULL);
  INSERT INTO social_post VALUES
    ('post','instagram','Demo9','900','https://www.instagram.com/p/Demo9/','author','A caption with @fixture and #Demo.',
      '["Demo","synthetic"]',1700000000000,2,18),
    ('gone','instagram','Gone1','901','https://www.instagram.com/p/Gone1/','forgotten','private forgotten caption',
      '["Gone"]',1700000000000,1,0),
    ('hidden','instagram','Hide1','902','https://www.instagram.com/p/Hide1/','orphan','hidden caption',
      '[]',1700000000000,2,0);
  INSERT INTO social_member VALUES
    ('m1','post','first','1',1,'xmp'),('m2','post','next','2',2,'quicktime'),
    ('m3','gone','third','1',1,'sidecar'),('ignored','hidden','ignored','1',1,'failed'),
    ('quarantined','hidden','quarantined','2',2,'failed');
  INSERT INTO social_source VALUES ('download','m1',1700000000140),('download','m2',1700000000141),
    ('forgotten-download','m3',1700000000142);
  INSERT INTO social_tag VALUES
    ('tag-file','post','m1','tagged','download',1700000000143,'file',0),
    ('tag-post','post',NULL,'tagged','download',1700000000143,'post',1),
    ('tag-listing','post',NULL,'tagged','download',1700000000143,'listing',1),
    ('coauthor','post',NULL,'coauthor','download',1700000000143,'coauthor',0),
    ('hidden-tag','hidden','ignored','orphan','download',1700000000143,'file',0);
  INSERT INTO social_comment VALUES
    ('root','post','100',NULL,'Nice work.','commenter',1700000000150,'comments',1700000000160),
    ('reply','post','101','100','Thanks!','author',1700000000151,'comments',1700000000160),
    ('limited','post','102','999','Limited thread.',NULL,NULL,'comments',1700000000160);
  INSERT INTO social_comment_state VALUES ('post','comments','partial','limited',3);
  INSERT INTO social_follow VALUES
    ('in','followers','commenter',1700000000170),('out','following','tagged',1700000000171),
    ('not-a-list','download','orphan',1700000000172);
  INSERT INTO social_assertion VALUES ('mother','p','r','motherOf',1700000000180),
    ('friend','q','p','friendOf',1700000000181);

  INSERT INTO mapped_post VALUES ('mapping','selected','posts','Demo9','https://www.instagram.com/p/Demo9/',
    2,'quartz_demo',1700000000000);
  INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
  VALUES ('obs','first','selected','selected','posts','Demo9','1','private-task-id','mapped','supported');
  INSERT INTO appearance VALUES ('p','one','appears'),('q','two','absent'),('r','ignored','appears');
  INSERT INTO reference VALUES ('p','one',1);
  INSERT INTO exclusion VALUES ('q','one');
`)

it('projects linked social provenance, directional observations and explicit operator judgments', () =>
  fixture((db, read) => {
    seed(db)
    const doc = read()
    const nodes = index(doc)
    expect(nodes.size).toBe(doc['@graph'].length)
    expect(doc['@context'].accounts).toEqual({
      '@id': 'foaf:account',
      '@type': '@id',
      '@container': '@set'
    })
    expect(nodes.get(id('party', 'p'))).toMatchObject({
      type: 'foaf:Person',
      accounts: [id('account', 'selected')]
    })
    expect(nodes.get(id('party', 'q'))).toMatchObject({
      type: 'foaf:Organization',
      accounts: [id('account', 'second')]
    })
    expect(nodes.get(id('party', 'r'))).toMatchObject({ type: 'foaf:Group' })
    expect(nodes.get(id('account', 'second'))).toMatchObject({
      type: 'foaf:OnlineAccount',
      handle: 'archive_demo'
    })
    expect(nodes.get(id('actor', 'tagged'))).toMatchObject({
      boundAccount: id('account', 'second'),
      nativeId: '991'
    })

    expect(nodes.get(id('post', 'post'))).toMatchObject({
      page: 'https://www.instagram.com/p/Demo9/',
      publisher: id('actor', 'author'),
      hashtags: ['Demo', 'synthetic'],
      caption: 'A caption with @fixture and #Demo.',
      publishedAt: '2023-11-14T22:13:20.000Z',
      commentCount: 18
    })
    expect(nodes.get('https://www.instagram.com/p/Demo9/').type).toBe('foaf:Document')
    expect(nodes.get(id('member', 'm1'))).toMatchObject({
      post: id('post', 'post'),
      occurrence: id('occurrence', 'first'),
      embedding: 'xmp',
      ordinal: 1
    })
    expect(nodes.get(id('occurrence', 'first'))).toMatchObject({
      content: id('content', 'one'),
      savedAt: '2023-11-14T22:13:20.123Z',
      available: true
    })
    expect(nodes.get(id('source', 'download', 'm1'))).toMatchObject({
      member: id('member', 'm1'),
      generatedBy: id('run', 'download'),
      observedAt: '2023-11-14T22:13:20.140Z'
    })
    expect(nodes.get(id('run', 'download'))).toMatchObject({
      listing: 'tagged-media',
      tool: 'download',
      toolVersion: '1.2.3',
      selectedAccount: id('account', 'selected')
    })
    expect(nodes.get(id('run', 'zero'))).toMatchObject({
      count: 0,
      status: 'unavailable',
      reason: 'requires_sign_in'
    })

    expect(nodes.get(id('tag', 'tag-file'))).toMatchObject({
      scope: 'file',
      member: id('member', 'm1'),
      superseded: false
    })
    for (const tag of ['tag-post', 'tag-listing']) {
      expect(nodes.get(id('tag', tag))).toMatchObject({
        post: id('post', 'post'),
        superseded: true
      })
      expect(nodes.get(id('tag', tag))).not.toHaveProperty('member')
    }
    expect(typed(doc, 'vb:CoauthorObservation')).toEqual([
      expect.objectContaining({ actor: id('actor', 'coauthor') })
    ])

    expect(nodes.get(id('comment', 'reply'))).toMatchObject({
      text: 'Thanks!',
      replyTo: id('comment', 'root'),
      parentNativeId: '100',
      author: id('actor', 'author')
    })
    expect(nodes.get(id('comment', 'limited'))).toMatchObject({ parentNativeId: '999' })
    expect(nodes.get(id('comment', 'limited'))).not.toHaveProperty('replyTo')
    expect(nodes.get(id('comment-state', 'post', 'comments'))).toMatchObject({
      count: 3,
      status: 'partial'
    })
    expect(typed(doc, 'vb:FollowObservation')).toHaveLength(2)
    expect(nodes.get(id('follow', 'in'))).toMatchObject({
      follower: id('actor', 'commenter'),
      followed: id('account', 'selected'),
      observedAt: '2023-11-14T22:13:20.170Z'
    })
    expect(nodes.get(id('follow', 'out'))).toMatchObject({
      follower: id('account', 'selected'),
      followed: id('actor', 'tagged'),
      observedAt: '2023-11-14T22:13:20.171Z'
    })

    expect(typed(doc, 'vb:AppearanceReview')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          party: id('party', 'p'),
          content: id('content', 'one'),
          verdict: 'appears'
        }),
        expect.objectContaining({
          party: id('party', 'q'),
          content: id('content', 'two'),
          verdict: 'absent'
        })
      ])
    )
    expect(typed(doc, 'vb:AppearanceReview')).toHaveLength(2)
    expect(typed(doc, 'rdf:Statement')).toHaveLength(2)
    expect(nodes.get(id('assertion', 'mother'))).toMatchObject({
      subject: id('party', 'p'),
      predicate: 'vb:motherOf',
      object: id('party', 'r'),
      attributedTo: '_:operator'
    })
    expect(nodes.get(id('assertion', 'friend'))).toMatchObject({
      subject: id('party', 'q'),
      predicate: 'vb:friendOf',
      object: id('party', 'p'),
      attributedTo: '_:operator'
    })
    expect(JSON.stringify(doc)).not.toMatch(
      /foaf:knows|private-task-id|private-download-request|dormant-secret|\/fixture\/|private-stamp|internaltagged|hidden caption|orphan_actor/
    )
    for (const [term, definition] of Object.entries(doc['@context'])) {
      if (definition?.['@type'] !== '@id' || term === 'predicate') {
        continue
      }
      for (const node of nodes.values()) {
        const link = node[term]
        if (link === undefined) {
          continue
        }
        for (const target of Array.isArray(link) ? link : [link]) {
          expect(nodes.has(target)).toBe(true)
        }
      }
    }
  }))

it('filters URL envelopes and treats staged, ignored and quarantined data as invisible', () =>
  fixture((db, read) => {
    seed(db)
    db.exec(`
      UPDATE social_run SET url='https://quartz:secret@www.instagram.com/quartz_demo/' WHERE id='comments';
      UPDATE social_post SET page='https://www.instagram.com/p/Gone1/?token=privacy-secret' WHERE id='gone';
      UPDATE social_post SET page='https://www.facebook.com/photo/?fbid=42',site='facebook' WHERE id='post';
      UPDATE mapped_post SET url='file:///fixture/private/source' WHERE id='mapping';
      UPDATE observation SET member='/fixture/private/legacy-member' WHERE id='obs';
      UPDATE account SET url='https://www.instagram.com/quartz_demo/'||char(0)||'private-tail' WHERE id='selected';
    `)
    const doc = read()
    const nodes = index(doc)
    expect(nodes.get(id('post', 'post')).page).toBe('https://www.facebook.com/photo/?fbid=42')
    expect(nodes.get(id('post', 'gone'))).not.toHaveProperty('page')
    db.exec(
      `UPDATE social_post SET page='https://vk.com/photo-98765432101_42',site='vk' WHERE id='post'`
    )
    expect(index(read()).get(id('post', 'post')).page).toBe('https://vk.com/photo-98765432101_42')
    db.exec(
      `UPDATE social_post SET page='https://www.youtube.com/watch?v=Demo_123-45',site='youtube' WHERE id='post'`
    )
    expect(index(read()).get(id('post', 'post')).page).toBe(
      'https://www.youtube.com/watch?v=Demo_123-45'
    )
    for (const page of [
      'https://www.youtube.com/watch?v=Demo_123-45&t=1',
      'https://www.youtube.com/watch?v=Demo_123-4',
      'https://www.youtube.com/watch?v=Demo_123-4!'
    ]) {
      db.exec(`UPDATE social_post SET page='${page}' WHERE id='post'`)
      expect(index(read()).get(id('post', 'post'))).not.toHaveProperty('page')
    }
    // A handle in another script is stored percent-encoded, the way the URL model writes it.
    const encoded = 'https://www.youtube.com/@%E6%96%99%E7%90%86'
    db.exec(`UPDATE social_post SET page='${encoded}' WHERE id='post'`)
    expect(index(read()).get(id('post', 'post')).page).toBe(encoded)
    for (const page of [
      'https://www.youtube.com/@%E6%96%99%E7%90%8',
      'https://www.youtube.com/@%E6%96%99%G7%90%86',
      'https://www.youtube.com/@%E6%96%99/../x',
      'https://www.youtube.com/@%E6%96%99?x=1'
    ]) {
      db.exec(`UPDATE social_post SET page='${page}' WHERE id='post'`)
      expect(index(read()).get(id('post', 'post'))).not.toHaveProperty('page')
    }
    expect(nodes.get(id('account', 'unsafe'))).not.toHaveProperty('page')
    expect(nodes.get(id('account', 'selected'))).not.toHaveProperty('page')
    expect(nodes.get(id('run', 'comments'))).not.toHaveProperty('page')
    expect(nodes.get(id('mapping', 'mapping'))).not.toHaveProperty('page')
    expect(nodes.get(id('observation', 'obs'))).not.toHaveProperty('memberKey')
    for (const key of ['ignored', 'quarantined', 'provisional']) {
      expect(nodes.has(id('content', key))).toBe(false)
    }
    expect(nodes.has(id('run', 'staged'))).toBe(false)
    expect(nodes.has(id('account', 'unused'))).toBe(false)
    expect(JSON.stringify(doc)).not.toMatch(/evil\.invalid|privacy-secret|quartz:secret|file:\/\//)

    db.exec('DELETE FROM ignored')
    const after = index(read())
    expect(after.has(id('content', 'provisional'))).toBe(true)
    expect(after.has(id('content', 'quarantined'))).toBe(false)
  }))

it('rebuilds ownership, corrections, visible shared evidence and judgment from current rows', () =>
  fixture((db, read) => {
    seed(db)
    const before = index(read())
    db.exec(`
      UPDATE account SET handle='renamed_demo',url='https://www.instagram.com/renamed_demo/' WHERE id='second';
      DELETE FROM claim WHERE account_id='selected';
      INSERT INTO claim VALUES ('selected','q');
      INSERT INTO correction VALUES ('move','q','split','selected','second','p','q',1,1,8);
      INSERT INTO correction_member VALUES ('move','obs','selected',2);
      UPDATE observation SET account_id='second',version=2 WHERE id='obs';
      UPDATE appearance SET verdict='absent' WHERE party_id='p' AND item_id='one';
      UPDATE occurrence SET available=0 WHERE id='first';
      INSERT INTO occurrence(id,item_id,path,stamp,saved)
        VALUES ('copy','one','/fixture/private/copy.jpg','copy-stamp',1700000000129);
    `)
    const edited = index(read())
    expect(edited.get(id('account', 'second'))).toMatchObject({
      id: before.get(id('account', 'second')).id,
      handle: 'renamed_demo'
    })
    expect(edited.get(id('party', 'p')).accounts).toEqual([])
    expect(edited.get(id('party', 'q')).accounts).toEqual(
      expect.arrayContaining([id('account', 'selected'), id('account', 'second')])
    )
    expect(edited.get(id('observation', 'obs'))).toMatchObject({
      observedAccount: id('account', 'selected'),
      resolvedAccount: id('account', 'second')
    })
    expect(edited.get(id('correction', 'move'))).toMatchObject({
      previousOwner: id('party', 'p'),
      newOwner: id('party', 'q'),
      associatedWith: '_:operator'
    })
    expect(edited.get(id('correction-member', 'move', 'obs')).previousAccount).toBe(
      id('account', 'selected')
    )
    expect(edited.get(id('review', 'p', 'one')).verdict).toBe('absent')
    expect(edited.get(id('occurrence', 'first')).available).toBe(false)
    expect(edited.has(id('member', 'm1'))).toBe(true)

    // Apply the forget transaction's evidence deletions and let the real schema cascade.
    db.exec(`
      DELETE FROM correction WHERE id='move';
      INSERT INTO ignored VALUES (printf('%064x',1)),(printf('%064x',4));
      DELETE FROM content WHERE id IN ('one','third');
    `)
    const forgotten = index(read())
    for (const [kind, ...keys] of [
      ['content', 'one'],
      ['occurrence', 'first'],
      ['member', 'm1'],
      ['tag', 'tag-file'],
      ['observation', 'obs'],
      ['mapping', 'mapping'],
      ['review', 'p', 'one'],
      ['correction', 'move'],
      ['post', 'gone'],
      ['actor', 'forgotten'],
      ['run', 'forgotten-download'],
      ['source', 'forgotten-download', 'm3']
    ]) {
      expect(forgotten.has(id(kind, ...keys))).toBe(false)
    }
    expect(forgotten.has('https://www.instagram.com/p/Gone1/')).toBe(false)
    expect(forgotten.get(id('post', 'post'))).toEqual(before.get(id('post', 'post')))
    expect(forgotten.has(id('comment', 'reply'))).toBe(true)
    expect(forgotten.has(id('source', 'download', 'm2'))).toBe(true)
    // The stored narrowing remains authoritative even though the specific
    // member and tag are no longer part of the graph.
    for (const tag of ['tag-post', 'tag-listing']) {
      expect(forgotten.get(id('tag', tag))).toMatchObject({
        recordedSuperseded: true,
        superseded: true
      })
      expect(forgotten.get(id('tag', tag))).not.toHaveProperty('member')
    }

    db.exec("UPDATE occurrence SET available=0 WHERE id='next'")
    expect(index(read()).has(id('post', 'post'))).toBe(false)
    db.exec("UPDATE occurrence SET available=1 WHERE id='next'")
    expect(index(read()).get(id('post', 'post'))).toEqual(before.get(id('post', 'post')))
  }))

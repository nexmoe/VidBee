-- Read-only thought experiment for the party library. No application schema.
-- sqlite3 -init /dev/null -header -column :memory: < docs/plans/party-library/examples/membership.sql
-- All names are fictional. A, B and C stand for three verified stored-byte digests.
-- D is a changed version of the first photo in the final scenario.
-- The two A paths are byte-identical copies. The unsaved post has no occurrence.
WITH
  files(path_id, content, account, post) AS (
    VALUES ('stage-1', 'A', 'ig', 'stage'),
           ('stage-2', 'B', 'ig', 'stage'),
           ('recap',   'A', 'x',  'recap'),
           ('check',   'C', 'ig', 'soundcheck')
  ),
  -- Each row is an independent example. The expected sets are written by hand.
  cases(id, scenario, party, expected_default, expected_confirmed, expected_hide_absent) AS (
    VALUES ( 1, 'Combined library',          'Northline', 'ABC', '',   'ABC'),
           ( 2, 'No inherited appearances', 'Rei',       '',    '',   ''),
           ( 3, 'Two people in one photo',  'Rei',       'A',   'A',  'A'),
           ( 4, 'Same photo, other person', 'Sol',       'A',   'A',  'A'),
           ( 5, 'Source plus appearance',   'Northline', 'ABC', 'A',  'ABC'),
           ( 6, 'Absent on own account',    'Northline', 'ABC', '',   'AC'),
           ( 7, 'Both accounts unlinked',   'Northline', 'A',   'A',  'A'),
           ( 8, 'New owner of Instagram',   'Rei',       'ABC', '',   'ABC'),
           ( 9, 'Only one copy available',  'Rei',       'A',   'A',  'A'),
           (10, 'Neither copy available',   'Rei',       '',    '',   ''),
           (11, 'Exclude from Northline',   'Northline', 'BC',  '',   'BC'),
           (12, 'Rei still sees it',       'Rei',       'A',   'A',  'A'),
           (13, 'Forget A everywhere',      'Northline', 'BC',  '',   'BC'),
           (14, 'After forget, Rei',        'Rei',       '',    '',   ''),
           (15, 'X alone remains linked',   'Northline', 'A',   '',   'A'),
           (16, 'Whole video confirmed',    'Sol',       'C',   'C',  'C'),
           (17, 'History cleared',          'Northline', 'ABC', 'A',  'ABC'),
           (18, 'Rescan after forget',      'Northline', 'BC',  '',   'BC'),
           (19, 'Ignore entry cleared',     'Northline', 'ABC', '',   'ABC'),
           (20, 'Different bytes at path',  'Northline', 'BCD', '',   'BCD')
  ),
  -- One current owner per account in each scenario, with no ownership column on a file.
  claims(id, account, owner) AS (
    SELECT id, 'ig', CASE WHEN id = 8 THEN 'Rei' ELSE 'Northline' END
    FROM cases WHERE id NOT IN (7, 15)
    UNION ALL
    SELECT id, 'x', 'Northline' FROM cases WHERE id <> 7
  ),
  judgments(id, party, content, verdict) AS (
    SELECT id, 'Rei', 'A', 'yes' FROM cases WHERE id IN (3, 4, 9, 10, 11, 12)
    UNION ALL
    SELECT id, 'Sol', 'A', 'yes' FROM cases WHERE id IN (3, 4)
    UNION ALL
    SELECT id, 'Northline', 'A', 'yes' FROM cases WHERE id IN (5, 7, 8, 11, 12, 17)
    UNION ALL SELECT 6, 'Northline', 'B', 'no'
    UNION ALL SELECT 16, 'Sol', 'C', 'yes'
  ),
  exclusions(id, party, content) AS (
    VALUES (11, 'Northline', 'A'), (12, 'Northline', 'A')
  ),
  -- In cases 13 and 14 the removal has just completed. In 18 through 20 the
  -- same posts are still discoverable in VidBee. Only a digest suppresses them.
  ignored(id, content) AS (
    VALUES (13, 'A'), (14, 'A'), (18, 'A'), (20, 'A')
  ),
  observed AS (
    SELECT c.id, f.* FROM cases c CROSS JOIN files f
    WHERE NOT (c.id IN (13, 14) AND f.content = 'A')
      AND NOT (c.id = 20 AND f.path_id = 'stage-1')
    UNION ALL SELECT 20, 'stage-1', 'D', 'ig', 'stage'
  ),
  retained AS (
    SELECT o.* FROM observed o LEFT JOIN ignored i USING (id, content)
    WHERE i.content IS NULL
  ),
  -- A source observation can survive the loss of its original path if another
  -- verified occurrence remains.
  available AS (
    SELECT DISTINCT id, content FROM retained
    WHERE NOT (id = 9 AND path_id = 'stage-1')
      AND NOT (id = 10 AND content = 'A')
  ),
  qualifies AS (
    SELECT r.id, cl.owner AS party, r.content
    FROM retained r JOIN claims cl USING (id, account)
    UNION
    SELECT id, party, content FROM judgments WHERE verdict = 'yes'
  ),
  gallery AS (
    SELECT q.id, q.party, q.content, j.verdict
    FROM qualifies q JOIN available USING (id, content)
    LEFT JOIN judgments j USING (id, party, content)
    LEFT JOIN exclusions e USING (id, party, content)
    WHERE e.content IS NULL
  ),
  actual AS (
    SELECT c.*,
      coalesce(group_concat(g.content, '' ORDER BY g.content), '') AS library,
      coalesce(group_concat(g.content, '' ORDER BY g.content) FILTER (WHERE g.verdict = 'yes'), '') AS confirmed,
      coalesce(group_concat(g.content, '' ORDER BY g.content) FILTER (WHERE g.verdict IS NOT 'no'), '') AS hidden
    FROM cases c LEFT JOIN gallery g USING (id, party)
    GROUP BY c.id
  )
SELECT id, scenario, party, library, confirmed, hidden AS hide_absent,
       CASE WHEN library = expected_default AND confirmed = expected_confirmed AND hidden = expected_hide_absent
            THEN 'PASS' ELSE 'FAIL' END AS result
FROM actual ORDER BY id;

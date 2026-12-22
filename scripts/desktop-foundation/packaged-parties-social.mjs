import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { names } from './packaged-parties-fixture.mjs'

const execute = promisify(execFile)

// Use a synthetic downloader under the existing network namespace. Electron,
// the worker, Python job, ExifTool, database, RPC and renderer are all real.
export const offlineGallery = String.raw`#!/usr/bin/python3 -IB
import json, pathlib, shutil, sys, time
if '--version' in sys.argv:
    print('synthetic-1')
    sys.exit(0)
root=pathlib.Path(__file__).parent
args=sys.argv[1:]
assert '--config-ignore' in args and '--cookies' not in args and '--cookies-from-browser' not in args
assert args[-1].startswith('https://www.instagram.com/')
scope=args[-1].removeprefix('https://www.instagram.com/').strip('/')
with (root/'selections').open('a') as out:
    out.write(scope+'\n')
if scope=='northline/followers':
    assert '--dump-json' in args and '--resolve-json' not in args
    print(json.dumps([[6, 'https://www.instagram.com/quartz_demo/', {'username':'quartz_demo','id':'8'}]]))
elif scope=='northline/following':
    time.sleep(120)
else:
    assert scope in ('northline/posts','silverstage/posts')
    owner=scope.split('/')[0]
    other='silverstage' if owner=='northline' else 'northline'
    code='Summer' if owner=='northline' else 'Winter'
    target=pathlib.Path(args[args.index('-D')+1])
    assert target.name=='instagram' and target.parent.name=='VidBeep Parties'
    for pos,source in enumerate(['${names.a}','${names.b}'],1):
        destination=target/(code+'_'+str(pos)+'.png')
        assert not destination.exists()
        shutil.copyfile(root/'main'/'media'/source,destination)
        metadata={'site':'instagram','post':code,'nativePost':None,'member':str(pos),'ordinal':pos,
          'page':'https://www.instagram.com/p/'+code+'/','expected':2,'commentCount':0,'publishedAt':None,
          'author':{'handle':owner,'native':None},'caption':'#show @'+other,'hashtags':['#show'],'coauthors':[],
          'postTags':[{'handle':other,'native':None}],'fileTags':[{'handle':other,'native':None}] if pos==2 else []}
        print('__VIDBEE_PARTY__\t'+json.dumps({'metadata':metadata,'path':str(destination)}),flush=True)
`

// This worker has already entered the attested, isolated mount, process,
// and network namespaces. Only address the Xvfb display it started.
export async function saveDialog(owned, until, target) {
  const display = (await fs.readFile(path.join(owned.run, 'display-number'), 'utf8')).trim()
  assert.match(display, /^\d+$/)
  const xdo = async (...args) => (await execute('/usr/bin/xdotool', args, {
    env: { DISPLAY: ':' + display, PATH: '/usr/bin:/bin', HOME: path.join(owned.run,'home') },
    timeout: 4000
  })).stdout.trim()
  const window = await until('native save dialog', async () => {
    const ids = await xdo('search', '--onlyvisible', '--name', 'Save').catch(() => '')
    return ids.split('\n').find(id => /^\d+$/.test(id))
  })
  await xdo('windowfocus','--sync',window)
  await delay(220)
  if (!target) {
    await xdo('key','Escape')
    return
  }
  // GTK opens the Save dialog with the suggested filename selected.
  await xdo('key','ctrl+a')
  assert.equal(path.dirname(target),path.join(owned.run,'home'))
  await xdo('type','--clearmodifiers','--delay','8',path.basename(target))
  await delay(400)
  await xdo('key','alt+s')
  await delay(600)
  if (await xdo('getwindowname',window).catch(()=>'')) {
    await execute('/usr/bin/import',['-window',window,path.join(owned.run,'native-dialog.png')],{
      env:{ DISPLAY:':'+display, PATH:'/usr/bin:/bin', HOME:path.join(owned.run,'home') },
      timeout:4000
    }).catch(()=>{})
  }
}

export async function socialJourney(u, observer, owned, {
  readDb, until, queue, createParty, link, party, refresh, galleryNames, dismiss, fill, back, locale
}) {
  const s=locale.partySocial
  const d='.party-social-dialog'
  const original = queue(owned)
  const root=path.dirname(owned.run)
  const selections=async()=>fs.readFile(path.join(root,'selections'),'utf8').catch(error=>{
    if (error.code==='ENOENT') return ''
    throw error
  })
  const sql=(text)=>readDb(owned,'parties.db',db=>db.prepare(text).all())
  const select=async (listings)=>{
    await u.expand('.party-tools-toggle')
    await u.click(s.open)
    await u.click(s.collect,{scope:d})
    const picker=d+' form select'
    await until('linked account option',()=>u.view(`document.querySelectorAll('${picker} option:not([value=""])').length===1`))
    await u.select(picker,await u.view(`document.querySelector('${picker} option:not([value=""])').value`))
    await until('explicit listings',()=>u.count(d,'input[type=checkbox]'))
    assert.equal(await u.count(d,'input:checked'),0)
    for(const listing of listings) await u.click(s.listing[listing],{scope:d,selector:'label'})
    assert.equal(await u.count(d,'input:checked'),listings.length)
    await u.click(s.start,{scope:d})
    await u.expectText(d,s.queued)
    await u.click(s.history,{scope:d})
  }
  await createParty(u,'Rei','person')
  await refresh(u)
  await link(u,{paste:'https://www.instagram.com/silverstage/'})
  await createParty(u,'Northline','collective')
  await link(u,{paste:'https://www.instagram.com/northline/'})
  await refresh(u)
  await u.expand('.party-tools-toggle')
  await u.click(s.open)
  await u.click(s.history,{scope:d})
  await u.expectText(d,s.emptyHistory)
  await u.click(s.evidence,{scope:d})
  await u.expectText(d,s.emptyEvidence)
  await dismiss(u)
  await until('collection trigger focus restored',()=>u.view("document.activeElement.matches('.party-social-trigger')"))
  assert.equal(await selections(),'')
  observer.check(await observer.read())
  await select(['posts','followers','following'])
  await until('controlled active reader',async()=> (await selections()).endsWith('northline/following\n'))
  await u.expectText(d,s.status.running)
  await u.click(fill(s.cancelListing,{listing:s.listing.following,account:'northline'}),{scope:d})
  await u.expectText(d,s.status.cancelled)
  await until('two observed listings',async()=>await u.count(d,'.party-social-run-status span',s.status.observed)===2)
  await u.screenshot('collection-history')
  await u.click(s.evidence,{scope:d})
  await u.expectText(d,'#show @silverstage')
  await u.click(s.section.followers,{scope:d})
  await u.expectText(d,'quartz_demo')
  await u.field(d+' input[type=search]','nobody')
  await u.expectText(d,s.emptyEvidence)
  await dismiss(u)
  await party(u,'Rei')
  await galleryNames(u,['Summer_2.png'])
  await select(['posts'])
  await u.expectText(d,s.status.observed)
  await dismiss(u)
  await galleryNames(u,['Summer_2.png','Winter_1.png','Winter_2.png'])
  await party(u,'Northline')
  await u.field('.party-library-search input','#show')
  await galleryNames(u,['Summer_1.png','Summer_2.png','Winter_2.png'])
  await u.click('Winter_2.png',{selector:'.party-gallery .party-tile',prefix:true})
  await u.click(s.itemEvidence,{selector:'summary'})
  await u.click(s.section.tags,{scope:'.party-inspector'})
  await u.expectText('.party-inspector',s.kind.file)
  assert(!(await u.text('.party-inspector')).includes(s.kind.post))
  await u.screenshot('member-tag')
  await back(u)
  await u.expand('.party-tools-toggle')
  await u.click(s.open)
  await u.click(s.export,{scope:d,selector:'summary'})
  await u.expectText(d,s.exportHelp)
  await u.click(s.saveGraph,{scope:d})
  await saveDialog(owned,until,null)
  await u.expectText(d,s.graphCancelled)
  const target=path.join(owned.run,'home','synthetic.jsonld')
  await u.click(s.saveGraph,{scope:d})
  await saveDialog(owned,until,target)
  await until('saved graph',async()=>fs.stat(target).then(stat=>stat.size>0,()=>false))
  const text=await fs.readFile(target,'utf8')
  const rows=JSON.parse(text)['@graph']
  await u.expectText(d,fill(s.graphSaved_other,{count:rows.length}))
  assert(rows.some(node=>node.handle==='quartz_demo'))
  assert(rows.some(node=>node.caption==='#show @silverstage'))
  assert(!text.includes(root))
  await dismiss(u)
  const files = sql('SELECT path,sha FROM occurrence JOIN content ON content.id=item_id WHERE path LIKE \'%/VidBeep Parties/instagram/%\'')
  assert.equal(files.length,4)
  for (const file of files) {
    assert.equal(createHash('sha256').update(await fs.readFile(file.path)).digest('hex'),file.sha)
    const source=path.basename(file.path).split('_')[0]
    const { stdout }=await execute('/usr/bin/vendor_perl/exiftool',['-s3','-EXIF:UserComment','-XMP-dc:Source',file.path])
    assert.deepEqual(stdout.trim().split('\n'),Array(2).fill(`https://www.instagram.com/p/${source}/`))
  }
  assert.equal(sql('SELECT count(*) n FROM party')[0].n,2)
  assert.equal(sql('SELECT count(*) n FROM appearance')[0].n,0)
  assert.equal(await selections(),'northline/posts\nnorthline/followers\nnorthline/following\nsilverstage/posts\n')
  assert.deepEqual(queue(owned),original)
  observer.check(await observer.read())
}

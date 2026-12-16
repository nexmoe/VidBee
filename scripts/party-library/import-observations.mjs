// Import completed collection streams into an isolated library. This script never
// looks up the desktop's application data, a browser profile or a downloader.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { makePartyStorage } from '../../apps/desktop/src/main/lib/legacy/PartyStorage.driver.ts'
import { permitsListing, SocialEvent } from '../../apps/desktop/src/main/lib/parties/PartyCollection.model.ts'
import { namedStamp } from '../../apps/desktop/src/main/lib/parties/PartyFilesNode.ts'
import { makePartyServices } from '../../apps/desktop/src/main/lib/parties/PartyServices.ts'
import { parsePartyProfile } from '../../apps/desktop/src/shared/PartySourceUrls.model.ts'

process.umask(0o077)
const root = process.argv[2]
const ensure = (valid, message) => { if (!valid) throw new Error(message) }
ensure(isAbsolute(root) && root === realpathSync(root) && basename(root).startsWith('collection-'), 'Select a dedicated collection directory')
ensure((lstatSync(root).mode & 0o077) === 0 && !existsSync(join(root, 'vidbee.db')), 'Private workspace required')
const read = (file) => {
  const path = join(root, file)
  ensure(realpathSync(path) === path && lstatSync(path).isFile(), 'Invalid local record')
  return JSON.parse(readFileSync(path, 'utf8'))
}
const config = read('selection.json')
ensure(config.version === 1 && Array.isArray(config.profiles) && config.profiles.length <= 100, 'Invalid selection')
const storage = makePartyStorage(root)
const run = (effect) => Effect.runPromise(effect)
const decode = S.decodeUnknownOption(SocialEvent)
const actor = S.Struct({ id:S.String })
const inspect = (path) => Effect.promise(() => namedStamp(path))
const digest = async (path) => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
const roots = new Map()
const parties = new Map()
const selections = config.profiles.map(({site,url,party,kind}) => {
  const source = parsePartyProfile(url)
  ensure(source?.site === site && party?.trim() && ['collective','organization','person'].includes(kind),'Invalid selected account')
  return {source,party,kind,url}
})
const seen = new Set()
const streams = join(root,'incoming')
ensure(realpathSync(streams) === streams,'Unexpected staging location')
// The producer flushes one newline-terminated summary after its final observation.
// A live listing may be long. Reading its entire history to check readiness would
// duplicate it in memory and race a partially written record.
async function completedSize(path) {
  const handle = await open(path,'r')
  try {
    const {size} = await handle.stat()
    if (!size) return 0
    const buffer=Buffer.alloc(Math.min(4096,size))
    const {bytesRead}=await handle.read(buffer,0,buffer.length,size-buffer.length)
    if(bytesRead!==buffer.length || buffer[bytesRead-1]!==10) return 0
    const last=buffer.subarray(buffer.lastIndexOf(10,bytesRead-2)+1).toString('utf8')
    return last.startsWith('{') && JSON.parse(last).type==='end' ? size : 0
  } finally {
    await handle.close()
  }
}
async function importStream(file,app) {
  const {db,collections}=app
  const path=join(streams,file)
  ensure(realpathSync(path)===path && lstatSync(path).isFile(),'Unexpected input')
  const size=await completedSize(path)
  if(!size)return
  const rows=createInterface({input:createReadStream(path,{encoding:'utf8',end:size-1}),crlfDelay:Infinity})
  let start
  let job
  let events=0
  let ended=false
  let resume=0
  for await (const line of rows) {
    ensure(line.length<1048576 && !ended,'Invalid stream framing')
    const raw=JSON.parse(line)
    if(!start){
      start=raw
      const selected=roots.get(start.profile)
      ensure(raw.type==='start' && selected && selected.site===start.site && permitsListing(start)
        && /^[a-zA-Z0-9-]{1,96}$/.test(start.id) && Number.isSafeInteger(start.observedAt),'Unselected collection')
      if(start.sample && start.listing!=='comments')break
      const requestId='proof-'+start.id
      const prior=await run(db.first(S.Struct({id:S.String,status:S.String}),"SELECT id,status FROM social_run WHERE request_id=?",requestId))
      if(prior && !['running','queued'].includes(prior.status))break
      if(!prior){
        await run(collections.enqueue({partyId:selected.partyId,accountId:selected.id,listings:[start.listing],requestId},
          start.tool,start.version))
      }
      const identity=await run(db.one(actor,"SELECT id FROM social_run WHERE request_id=?",requestId))
      await run(db.exec("UPDATE social_run SET started=?,status='queued' WHERE id=? AND status IN ('running','queued')",start.observedAt,identity.id))
      job=await run(collections.start(identity.id))
      if(prior) {
        resume=await run(db.number("SELECT count n FROM social_run WHERE id=?",identity.id))
      }
      continue
    }
    ensure(job && Number.isSafeInteger(raw.observedAt),'Missing run header')
    const parsed=decode(raw)
    ensure(parsed._tag==='Some','Invalid evidence event')
    const event=parsed.value
    if(event.type==='end')ended=true
    else if(event.type!=='comments' && ++events<=resume)continue
    if(event.type==='member'){
      const path=event.path
      ensure(dirname(path)===join(root,'media',job.site) && resolve(path)===realpathSync(path) &&
        event.metadata.site===job.site && event.metadata.embedding!=='failed','Unverified source')
      ensure(await namedStamp(path)===event.stamp,'File changed before indexing')
      const signature=event.stamp+':'+event.sha256
      if(!seen.has(signature)){
        ensure(await digest(path)===event.sha256 && await namedStamp(path)===event.stamp,'Final digest mismatch')
        seen.add(signature)
      }
    }
    await run(collections.receive(job,event,raw.observedAt))
  }
  if(job) {
    ensure(ended,'Truncated input')
    console.log(job.site,job.listing,events,'observations indexed')
  }
}
try {
  const db=await run(storage.open)
  const services=makePartyServices({storage,db,files:{inspect,verify:(p)=>Effect.promise(()=>digest(p))},liveTask:()=>false})
  for (const {source,party,kind,url} of selections){
    const requestId='party-'+createHash('sha256').update(party).digest('hex')
    const owner=await run(services.directory.create({name:party,kind,requestId}))
    parties.set(party,owner.id)
    const existing=await run(services.evidence.accounts(source))
    ensure(!existing.length || existing.length===1 && (!existing[0].owner||existing[0].owner===owner.id),'Account ownership conflict')
    if(!existing[0]?.owner) {
      const preview=await run(services.directory.preview(1,{action:'link',partyId:owner.id,urls:[url]}))
      ensure(preview.token,'No approved link')
      await run(services.directory.apply(1,preview.token))
    }
    const linked=await run(services.evidence.accounts(source))
    ensure(linked.length===1&&linked[0].owner===owner.id,'Link did not take effect')
    roots.set(url,{...source,id:linked[0].id,partyId:owner.id})
  }
  for(const statement of config.assertions??[]){
    const {subject,object,predicate,observedAt}=statement
    ensure(parties.has(subject)&&parties.has(object)&&['motherOf','friendOf'].includes(predicate)&&Number.isSafeInteger(observedAt),'Unexpected assertion')
    await run(db.write(Effect.gen(function*(){
      yield* db.exec('INSERT OR IGNORE INTO social_assertion VALUES(?,?,?,?,?)',crypto.randomUUID(),parties.get(subject),parties.get(object),predicate,observedAt)
      if((yield* db.number('SELECT changes() n'))!==0)yield* db.advance()
    })))
  }
  const files=readdirSync(streams).filter(file=>/^[a-zA-Z0-9_-]+\.jsonl$/.test(file))
  files.sort((a,b)=>Number(a.includes('-comments-'))-Number(b.includes('-comments-')) || a.localeCompare(b))
  for(const file of files)await importStream(file,services)
  await run(db.validate())
  const totals={}
  for(const table of ['party','claim','social_run','content','occurrence','social_post','social_member','social_tag','social_comment','social_follow','social_assertion','appearance'])
    totals[table]=await run(db.number('SELECT count(*) n FROM '+table))
  console.log(JSON.stringify(totals))
} catch (error) {
  // Do not echo malformed private input, paths or upstream exceptions.
  console.error('Collection import failed',error instanceof Error && /^[a-zA-Z .]{1,90}$/.test(error.message)?error.message:'validation or storage error')
  process.exitCode=1
} finally {
  storage.close()
}

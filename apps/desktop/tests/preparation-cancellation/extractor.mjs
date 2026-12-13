// External executable contract fixture: no network, credentials, extraction, or user files.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const url = args.findLast((arg) => arg.startsWith('https://'))
fs.appendFileSync(
  path.join(root, 'argv.jsonl'),
  `${JSON.stringify({ pid: process.pid, url, args })}\n`
)
if (url?.includes('hold-child')) {
  process.stderr.write('FIXTURE_READY:active-child\n')
  setInterval(() => {}, 1000)
} else {
  const filePath = path.join(root, 'Downloads', `${new URL(url).pathname.slice(1)}.mp4`)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, 'owned-process-fixture-media')
  process.stdout.write(
    `[info] Downloading 1 format(s): fixture\n__VIDBEE_OUTPUT_PATH__:${filePath}\n[download] 100.0% of 1.00KiB at 1.00MiB/s ETA 00:00\n`
  )
}

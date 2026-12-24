import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import { PartyFailure } from '../../../shared/Parties.model'
import type * as M from '../../../shared/PartyCuration.model'
import { PartyChosenPath } from '../parties/PartyChosenPath'
import type { TrainingExport } from '../parties/PartyCuration.service'
import { namedStamp } from '../parties/PartyFilesNode'
import { pathFailure } from './PartyPathFailure'
import { failure, original, render, sha } from './PartyRendition.driver'

const profiles = [
  ['h3-image', 'h3'],
  ['krea-raw', 'krea']
] as const
const exclusive = { flag: 'wx', mode: 0o600 }
const invalid = () => PartyFailure.make({ code: 'invalid' })
type Manifest = M.Manifest

function recipes(target: string, trigger: string) {
  const model = {
    arch: 'minimax_h3_image',
    name_or_path: 'Comfy-Org/MiniMax-H3-Image',
    assistant_lora_path:
      'ostris/minimax_h3_training_adapter/minimax_h3_image_training_adapter_v1.safetensors'
  }
  const datasets = [
    { folder_path: join(target, 'h3-image', 'train'), caption_ext: 'txt', resolution: 1024 }
  ]
  const process = [
    { model, datasets, sample: { width: 2048, height: 2048, sample_steps: 6, guidance_scale: 1 } }
  ]
  return [
    [
      'h3-image/process-fragment.yaml',
      JSON.stringify({ job: 'extension', config: { name: 'character', process } }, null, 2)
    ],
    [
      'krea-raw/dataset.toml',
      `[general]
resolution = [1024, 1024]
batch_size = 1
caption_extension = ".txt"
enable_bucket = true
bucket_no_upscale = true

[[datasets]]
image_directory = ${JSON.stringify(join(target, 'krea-raw', 'train'))}
cache_directory = ${JSON.stringify(join(target, 'krea-raw', 'cache'))}
`
    ],
    ['krea-raw/prompts.txt', `${trigger}, portrait in daylight --l 1 --s 8\n`],
    [
      'krea-raw/profile.json',
      JSON.stringify({
        training: 'Krea 2 Raw',
        network_module: 'networks.lora_krea2',
        preview: 'Krea 2 Turbo',
        sample_prompts: join(target, 'krea-raw', 'prompts.txt')
      })
    ]
  ] as const
}

async function directories(root: string) {
  for (const [profile] of profiles) {
    await mkdir(join(root, profile), { mode: 0o700 })
    await mkdir(join(root, profile, 'train'), { mode: 0o700 })
  }
  await mkdir(join(root, 'krea-raw', 'cache'), { mode: 0o700 })
}

export async function validatePair(root: string, target: string, manifest: Manifest) {
  const stems = HashSet.fromIterable(manifest.samples.map((sample) => sample.id))
  if (!manifest.samples.length || HashSet.size(stems) !== manifest.samples.length) {
    throw invalid()
  }
  for (const [relative, expected] of recipes(target, manifest.trigger)) {
    if ((await readFile(join(root, relative), 'utf8')) !== expected) {
      throw invalid()
    }
  }
  if ((await readdir(join(root, 'krea-raw', 'cache'))).length) {
    throw invalid()
  }
  for (const [profile, key] of profiles) {
    const train = join(root, profile, 'train')
    const files = await readdir(train, { withFileTypes: true })
    if (files.length !== manifest.samples.length * 2 || files.some((file) => !file.isFile())) {
      throw invalid()
    }
    for (const sample of manifest.samples) {
      const stem = join(train, sample.id)
      if (
        sha(await readFile(`${stem}.png`)) !== sample.sha256 ||
        (await readFile(`${stem}.txt`, 'utf8')) !== sample[key]
      ) {
        throw invalid()
      }
    }
  }
}

const attempt = <T>(run: (signal: AbortSignal) => Promise<T>) =>
  Effect.tryPromise({ try: run, catch: failure })
export function makePublisher(
  binary: () => Promise<string>,
  destination: () => Promise<string | undefined>
): TrainingExport['Service'] {
  return {
    publish: Effect.fnUntraced(function* (snapshot, selection, confirmation, recheck) {
      const { selected, reserved, dashboard } = selection
      if (confirmation.digest !== dashboard.digest || dashboard.issues.length) {
        return yield* Effect.fail(invalid())
      }
      // A caller-supplied path (MCP) replaces the save dialog.
      const preset = yield* PartyChosenPath
      const target = Option.isSome(preset) ? preset.value : yield* attempt(destination)
      if (!(target && isAbsolute(target))) {
        return yield* Effect.fail(PartyFailure.make({ code: 'cancelled' }))
      }
      const program = yield* attempt(binary)
      const configs = recipes(target, dashboard.trigger)
      const { partyId, revision, generation } = snapshot
      return yield* Effect.acquireUseRelease(
        Effect.tryPromise({
          try: () => mkdtemp(join(dirname(target), '.vidbee-stills-')),
          catch: (error) => pathFailure(error)
        }),
        Effect.fnUntraced(function* (stage) {
          const manifest = yield* attempt(async (signal) => {
            await directories(stage)
            for (const [file, text] of configs) {
              await writeFile(join(stage, file), text, exclusive)
            }
            const samples: M.Sample[] = []
            for (const { edit, rendered } of selected) {
              signal.throwIfAborted()
              const source = snapshot.sources.find((s) => s.itemId === edit.itemId)
              if (!(source && rendered && /^[a-zA-Z0-9_-]+$/.test(edit.itemId))) {
                throw invalid()
              }
              const { png } = await render(program, source, edit.crop, signal)
              if (sha(png) !== rendered.sha256) {
                throw PartyFailure.make({ code: 'changed' })
              }
              samples.push({
                id: edit.itemId,
                sha256: rendered.sha256,
                h3: edit.h3,
                krea: edit.krea
              })
              for (const [profile, key] of profiles) {
                const stem = join(stage, profile, 'train', edit.itemId)
                await writeFile(`${stem}.png`, png, exclusive)
                await writeFile(`${stem}.txt`, edit[key], exclusive)
              }
            }
            const plan: Manifest = {
              samples,
              trigger: dashboard.trigger,
              h3Reader: '012d09f68c13',
              kreaReader: 'f8a1b03794a4',
              warning: dashboard.warning ? 'no independent evaluation set' : null
            }
            await validatePair(stage, target, plan)
            return plan
          })
          yield* recheck
          // Reserve the destination atomically. Never replace an existing directory,
          // even when empty. A manifest is the final commit marker for both profiles.
          const reserve = attempt(async () => {
            try {
              await mkdir(target, { mode: 0o700 })
            } catch (error) {
              if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
                throw PartyFailure.make({ code: 'conflict' })
              }
              throw error
            }
            return lstat(target)
          })
          return yield* Effect.acquireUseRelease(
            reserve,
            Effect.fnUntraced(function* () {
              yield* attempt(async (signal) => {
                await directories(target)
                const copy = (file: string) =>
                  copyFile(join(stage, file), join(target, file), constants.COPYFILE_EXCL)
                for (const [file] of configs) {
                  await copy(file)
                }
                for (const [profile] of profiles) {
                  for (const sample of manifest.samples) {
                    signal.throwIfAborted()
                    await copy(`${profile}/train/${sample.id}.png`)
                    await copy(`${profile}/train/${sample.id}.txt`)
                  }
                }
                await validatePair(target, target, manifest)
                for (const row of dashboard.rows) {
                  if (row.reserved || row.assessment?.edit.decision === 'train') {
                    signal.throwIfAborted()
                    await original(row.source)
                    for (const copy of row.source.copies) {
                      if (
                        copy.available &&
                        (await namedStamp(copy.path).catch(() => null)) !== copy.stamp
                      ) {
                        throw PartyFailure.make({ code: 'changed' })
                      }
                    }
                  }
                }
              })
              yield* recheck
              yield* attempt(() =>
                writeFile(
                  join(target, 'manifest.json'),
                  JSON.stringify(manifest, null, 2),
                  exclusive
                )
              )
              return {
                partyId,
                generation,
                revision,
                recipes: configs.map(([path, text]) => ({ path, sha256: sha(text) })),
                sources: dashboard.rows
                  .filter((row) => row.reserved || row.assessment?.edit.decision === 'train')
                  .map((row) => row.source),
                selected,
                reserved,
                manifest,
                confirmation,
                location: target,
                at: Date.now()
              }
            }),
            (created, exit) =>
              exit._tag === 'Success'
                ? Effect.void
                : attempt(async () => {
                    const now = await lstat(target)
                    if (now.dev === created.dev && now.ino === created.ino) {
                      await rm(target, { recursive: true, force: true })
                    }
                  }).pipe(Effect.ignore)
          )
        }),
        (stage) => attempt(() => rm(stage, { recursive: true, force: true })).pipe(Effect.ignore)
      )
    })
  }
}

import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { transform } from 'esbuild'

// A fresh clone has no cache folder, and other tests may create it only later.
mkdirSync(new URL('../../../.cache/', import.meta.url), { recursive: true })

const load = async (base) => {
  const path = 'apps/desktop/src/main/lib/command-utils.ts'
  let source = base
    ? execFileSync('git', ['show', `f28d553c:${path}`], { encoding: 'utf8' })
    : readFileSync(path, 'utf8')
  source = source.replace(
    "import { ytdlpManager } from './ytdlp-manager'",
    "const ytdlpManager = { getJsRuntimeArgs: () => ['--js-runtimes', 'node:/fixture/node'] }"
  )
  if (base) {
    const argsPath = 'apps/desktop/src/main/download-engine/args-builder.ts'
    const argsSource = execFileSync('git', ['show', `f28d553c:${argsPath}`], { encoding: 'utf8' })
    const argsTarget = new URL('../../../.cache/d1x-command-base-args.mjs', import.meta.url)
    writeFileSync(
      argsTarget,
      (
        await transform(
          argsSource.replace(
            "'./args-builder.entry.js'",
            JSON.stringify(
              new URL('../src/main/download-engine/args-builder.entry.ts', import.meta.url).href
            )
          ),
          { loader: 'ts', format: 'esm' }
        )
      ).code
    )
    source = source.replace("'../download-engine/args-builder'", JSON.stringify(argsTarget.href))
  } else {
    source = source.replace(
      "'./legacy/CommandUtils.entry'",
      JSON.stringify(new URL('../src/main/lib/legacy/CommandUtils.entry.ts', import.meta.url).href)
    )
  }
  const target = new URL(
    `../../../.cache/d1x-command-${base ? 'base' : 'current'}.mjs`,
    import.meta.url
  )
  writeFileSync(target, (await transform(source, { loader: 'ts', format: 'esm' })).code)
  return import(target.href)
}

test('command-utils executes every export against live f28d553c', async () => {
  const base = await load(true)
  const current = await load(false)
  for (const settings of [
    {},
    {
      browserForCookies: 'chrome',
      cookiesPath: '/cookies',
      proxy: 'http://proxy',
      subtitleLanguages: ['en'],
      configPath: '/config'
    }
  ]) {
    for (const url of ['https://youtube.com/watch?v=x', 'https://example.test/video']) {
      assert.deepEqual(current.toSharedSettings(settings), base.toSharedSettings(settings))
      for (const helper of ['buildVideoInfoArgs', 'buildPlaylistInfoArgs']) {
        assert.deepEqual(current[helper](url, settings), base[helper](url, settings), helper)
      }
      for (const languages of [undefined, [], ['en', 'de']]) {
        assert.deepEqual(
          current.buildCaptionExtractArgs(url, '/output/%(id)s', settings, languages),
          base.buildCaptionExtractArgs(url, '/output/%(id)s', settings, languages)
        )
      }
      const expected = ['yt-dlp']
      const actual = ['yt-dlp']
      base.appendJsRuntimeArgs(expected)
      current.appendJsRuntimeArgs(actual)
      base.appendYouTubeSafeExtractorArgs(expected, url)
      current.appendYouTubeSafeExtractorArgs(actual, url)
      assert.deepEqual(actual, expected)
      assert.equal(current.formatYtDlpCommand(actual), base.formatYtDlpCommand(expected))
    }
  }
  for (const path of ['', '/bin/ffmpeg', '/path with spaces/ffmpeg']) {
    assert.equal(current.resolveFfmpegLocation(path), base.resolveFfmpegLocation(path))
  }
})

import assert from 'node:assert/strict'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { browserCaptureCdp } from './browser-capture-cdp.mjs'
import { toolValue, until } from './downloads-case-support.mjs'
import { pngFacts } from './downloads-export-cases.mjs'
import { replyFixture } from './downloads-fixture.mjs'

export async function runDownloadsRenderer({
  mcp,
  runDir,
  record,
  server,
  alias,
  wait: waitTask,
  probe
}) {
  const cdp = await browserCaptureCdp()
  const view = async (expression) => {
    const reply = await cdp.evaluate(expression)
    assert.ok(!reply.exceptionDetails, reply.exceptionDetails?.exception?.description)
    return reply.result.value
  }
  const wait = (expression, label) => until(() => view(expression), Boolean, label)
  const click = (label) =>
    wait(
      `(()=>{ const button = [...document.querySelectorAll('button,[role=tab]')].find(node => !node.disabled && node.getClientRects().length && (node.getAttribute('aria-label')===${JSON.stringify(label)} || node.innerText.trim()===${JSON.stringify(label)})); if (!button) return false; button.click(); return true })()`,
      `control ${label}`
    )
  const type = (selector, value, element) =>
    wait(
      `(()=>{ const input = document.querySelector(${JSON.stringify(selector)}); if (!input) return false; Object.getOwnPropertyDescriptor(${element}.prototype,'value').set.call(input,${JSON.stringify(value)}); input.dispatchEvent(new Event('input',{bubbles:true})); input.blur(); return true })()`,
      `field ${selector}`
    )
  const captureTarget = async () => {
    const targets = await (
      await fetch('http://127.0.0.1:9230/json', {
        signal: AbortSignal.timeout(5000)
      })
    ).json()
    return targets.find((target) => target.url.endsWith('#/share-capture'))
  }
  const mermaid = {
    threadId: replyFixture.threadId,
    messageId: replyFixture.mermaidMessageId,
    diagramIndex: 1,
    format: 'png',
    theme: 'light'
  }
  const payload = {
    sourceTitle: 'Synthetic field notes',
    sourceByline: 'Fixture narrator',
    tagline: 'Synthetic golden fixture'
  }
  const cases = [
    [
      'caption',
      {
        ...payload,
        kind: 'caption',
        quote: {
          quote: 'The river is clear.',
          before: 'Morning.',
          after: 'Sunset.',
          startMs: 0,
          endMs: 950
        }
      }
    ],
    [
      'prompt',
      {
        ...payload,
        kind: 'prompt',
        markdown: 'The river is clear.',
        promptTitle: 'Overview',
        userText: null
      }
    ],
    [
      'agent',
      {
        ...payload,
        kind: 'prompt',
        markdown: 'The notes mention a clear river.',
        promptTitle: 'Chat',
        userText: 'Summarize the recording.',
        thinkingLabel: 'Thought for 1 second'
      }
    ]
  ]
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    })
    for (const [label, input] of cases) {
      const bytes = Buffer.from(
        await view(
          `(async () => Array.from(new Uint8Array(await window.electron.ipcRenderer.invoke('window.captureShareCard', ${JSON.stringify(input)}))))()`
        )
      )
      await writeFile(path.join(runDir, `renderer-${label}.png`), bytes)
      await record(`renderer/share-capture/${label}`, pngFacts(bytes))
    }
    const diagram = toolValue(await mcp('export_mermaid_diagram', mermaid))
    const physicalDiagram = await realpath(diagram.path)
    assert.ok(physicalDiagram.startsWith(`${runDir}/`))
    const diagramBytes = await readFile(physicalDiagram)
    assert.equal(await captureTarget(), undefined)
    await record('renderer/share-capture/mermaid', {
      diagram: pngFacts(diagramBytes),
      hiddenWindowClosed: true
    })
    const interrupted = mcp('export_mermaid_diagram', mermaid)
    const hiddenTarget = await until(captureTarget, Boolean, 'hidden Mermaid target')
    const closed = await cdp.send('Target.closeTarget', { targetId: hiddenTarget.id })
    assert.equal(closed.success, true)
    const aborted = await interrupted
    assert.equal(aborted.result?.isError, true)
    assert.equal(await captureTarget(), undefined)
    await record('renderer/share-capture/abort', { ...aborted, hiddenWindowClosed: true })

    await view("location.hash = '#/'")
    await view(
      "[...document.querySelectorAll('[role=dialog] button')].find(button => button.textContent.trim() === 'Close')?.click()"
    )
    const row = (id) => `[data-download-id="${id}"]`
    const count = (id) => `document.querySelectorAll(${JSON.stringify(row(id))}).length`
    const title = 'Renderer remount fixture'
    const source = await mcp('download_media', {
      url: `${server.url}/renderer-remount.mp4`,
      title,
      customDownloadPath: alias,
      customFilenameTemplate: 'renderer-remount.%(ext)s'
    })
    const sourceId = toolValue(source).task.id
    const completed = await waitTask(sourceId, 'completed')
    await wait(`${count(sourceId)} === 1`, 'fixture history row before remount')
    await view("location.hash = '#/settings'")
    await wait(`${count(sourceId)} === 0`, 'downloads unmount')
    await view("location.hash = '#/'")
    await wait(`${count(sourceId)} === 1`, 'one terminal row after remount')
    await record('renderer/downloads/terminal-remount', {
      copiesAfterRemount: await view(count(sourceId)),
      title: await view(
        `document.querySelector(${JSON.stringify(row(sourceId))}).innerText.includes('Renderer remount fixture')`
      )
    })

    const id = sourceId
    await wait(`${count(id)} === 1`, 'selectable completed audio row')
    const file = await realpath(completed.output.filePath)
    assert.ok(file.startsWith(`${runDir}/`))
    const bytes = await readFile(file)
    assert.ok(bytes.length > 0)
    const check = `document.querySelector(${JSON.stringify(`${row(id)} [role="checkbox"]`)})`
    assert.equal(await view(`Boolean(${check})`), true)
    await view(`${check}.click()`)
    const selected = await wait(
      "document.querySelector('[data-testid=download-selection-toolbar]')?.getAttribute('aria-label')",
      'selected row tool bar'
    )
    await view("document.querySelector('[data-testid=download-selection-delete]').click()")
    const dialog = await wait(
      "document.querySelector('[role=dialog]')?.innerText",
      'bulk confirmation'
    )
    await view("document.querySelector('[role=dialog] [role=checkbox]').click()")
    assert.equal(
      await view(
        "document.querySelector('[role=dialog] [role=checkbox]').getAttribute('aria-checked')"
      ),
      'true'
    )
    await view(
      "[...document.querySelectorAll('[role=dialog] button')].find(button => button.textContent.trim() === 'Remove').click()"
    )
    await wait(`${count(id)} === 0`, 'removed renderer row')
    // The row leaves the list before its file is gone.
    const failure = await until(
      () =>
        readFile(file).then(
          () => null,
          ({ code }) => code
        ),
      (code) => code !== null,
      'deleted file'
    )
    assert.equal(failure, 'ENOENT')
    await record('renderer/downloads/selection-file-actions', {
      selected,
      dialog,
      rowRemoved: true,
      fileDeleted: true
    })

    const clipUrl = `${server.url}/renderer-clip.m3u8`
    const originalClipboard = 'globalThis.__goldenClipboardRead'
    await view(
      `${originalClipboard} = navigator.clipboard.readText; navigator.clipboard.readText = async () => ${JSON.stringify(clipUrl)}; true`
    )
    try {
      await click('Add URL')
      await wait(
        `document.querySelector('textarea')?.value === ${JSON.stringify(clipUrl)}`,
        'controlled video URL'
      )
    } finally {
      await view(
        `navigator.clipboard.readText = ${originalClipboard}; delete ${originalClipboard}; true`
      )
    }
    await click('Fetch')
    await click('Audio')
    await wait(
      "[...document.querySelectorAll('[role=tab]')].some(node => node.innerText.trim() === 'Audio' && node.getAttribute('aria-selected') === 'true')",
      'selected audio tab'
    )
    await click('Advanced Options')
    const startTime = '00:00:00.250'
    const endTime = '00:00:01.250'
    await type('input[placeholder="00:00"]', startTime, 'HTMLInputElement')
    await type('input[placeholder="10:00"]', endTime, 'HTMLInputElement')
    const clipControls = await view(
      'Array.from(document.querySelectorAll(\'input[placeholder="00:00"], input[placeholder="10:00"]\'), input => input.value)'
    )
    await click('Download Audio')
    const admitted = await until(
      async () => {
        const reply = await mcp('list_tasks', { query: 'renderer-clip', limit: 5 })
        return toolValue(reply)?.tasks.find((task) => task.url === clipUrl)
      },
      Boolean,
      'renderer audio clip admission'
    )
    const clip = await waitTask(admitted.id, 'completed')
    const media = await probe(clip.output.filePath)
    assert.equal(clip.kind, 'audio')
    assert.deepEqual(clipControls, [startTime, endTime])
    assert.deepEqual(
      media.streams.map((stream) => stream.codec_type),
      ['audio']
    )
    assert.ok(Number(media.format.duration) < 1.5, 'duration must reflect the requested clip')
    await record('renderer/downloads/metadata-audio-clip', {
      kind: clip.kind,
      controls: clipControls,
      probe: media
    })
  } catch (error) {
    const state = await view(
      "({ url: location.href, width: innerWidth, height: innerHeight, text: document.body.innerText, rows: [...document.querySelectorAll('[data-download-id]')].map(node => node.dataset.downloadId), fields: [...document.querySelectorAll('textarea,[role=dialog] input')].map(node => ({ placeholder: node.placeholder, value: node.value })), lists: [...document.querySelectorAll('[data-download-scroll-margin]')].map(node => ({ rect: node.getBoundingClientRect().toJSON(), scroll: node.parentElement?.getBoundingClientRect().toJSON() })) })"
    )
    await writeFile(
      path.join(runDir, 'renderer-failure.json'),
      JSON.stringify({ error: String(error), ...state }, null, 2)
    )
    throw error
  } finally {
    cdp.close()
  }
}

import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { it } from '@effect/vitest'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { createMcpFileTools } from '../src/main/mcp/file-tools'

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, rename: vi.fn(fs.rename) }
})
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: {} }))

const files = vi.hoisted(() => ({
  defaultPath: vi.fn(),
  exists: vi.fn(),
  validate: vi.fn(),
  open: vi.fn(),
  saveCopy: vi.fn(),
  remove: vi.fn()
}))
const history = vi.hoisted(() => ({
  getHistory: vi.fn(),
  getHistoryById: vi.fn(),
  removeHistoryItem: vi.fn()
}))
const engine = vi.hoisted(() => ({ getActiveDownloads: vi.fn() }))
const queue = vi.hoisted(() => ({ get: vi.fn() }))
const exportPath = vi.hoisted(() => vi.fn())
const decode = vi.hoisted(() => vi.fn())
vi.mock('../src/main/lib/legacy/McpFiles.entry', () => ({ mcpFiles: files }))
vi.mock('../src/main/lib/history-manager', () => ({ historyManager: history }))
vi.mock('../src/main/lib/download-facade', () => ({ downloadEngine: engine }))
vi.mock('../src/main/lib/task-queue-host', () => ({ getDesktopTaskQueue: () => queue }))
vi.mock('../src/main/lib/library-export', () => ({ libraryExportPath: exportPath }))
vi.mock('../src/main/lib/ai-store', () => ({ aiStore: { exportSkillDocument: () => '# Example' } }))
vi.mock('electron', () => ({ nativeImage: { createFromPath: decode } }))

const tools = createMcpFileTools()
function invoke(name: string, input: unknown, signal = new AbortController().signal) {
  const tool = tools.find((candidate) => candidate.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, signal)
}
const downloadId = 'example'
let directory: string
let filePath: string
const select = (file: string) =>
  history.getHistoryById.mockResolvedValue({
    id: downloadId,
    status: 'completed',
    filePath: file,
    ytDlpLog: 'private'
  })
async function deletion() {
  const preview = await invoke('preview_delete_download_file', { downloadId })
  expect(preview).toMatchObject({ downloadId, filePath, bytes: 5 })
  expect(preview).not.toHaveProperty('ytDlpLog')
  if (!preview || typeof preview !== 'object' || !('revision' in preview)) {
    throw new Error('No revision')
  }
  return { downloadId, expectedPath: filePath, revision: preview.revision, confirm: true }
}

describe('Desktop file tools', () => {
  beforeEach(async () => {
    vi.resetAllMocks()
    directory = await mkdtemp(path.join(tmpdir(), 'vidbee-file-tools-'))
    filePath = path.join(directory, 'item.png')
    await writeFile(filePath, 'image')
    select(filePath)
    history.getHistory.mockReturnValue([])
    engine.getActiveDownloads.mockReturnValue([])
  })
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('uses the Desktop default and validation operations without returning cookie contents', async () => {
    files.defaultPath.mockReturnValue(directory)
    files.exists.mockReturnValue(true)
    files.validate.mockReturnValue({ valid: false, reason: 'not-netscape' })
    expect(await invoke('get_default_download_path', {})).toBe(directory)
    expect(await invoke('file_exists', { filePath })).toBe(true)
    expect(await invoke('validate_cookies_file', { filePath })).toEqual({
      valid: false,
      reason: 'not-netscape'
    })
    for (const bad of ['relative', `${directory}\0bad`, `${filePath}"`]) {
      await expect(invoke('file_exists', { filePath: bad })).rejects.toThrow()
    }
    await expect(
      invoke('validate_cookies_file', { filePath, cookies: 'private' })
    ).rejects.toThrow()
    expect(files.validate).toHaveBeenCalledTimes(1)
  })

  it('rejects links, directories, executables and non-library targets before opening or deleting', async () => {
    const link = path.join(directory, 'link.png')
    await symlink(filePath, link)
    const executable = path.join(directory, 'x.exe')
    await writeFile(executable, 'test')
    for (const file of [link, directory, executable, 'relative.mp4']) {
      select(file)
      await expect(invoke('open_download_file', { downloadId })).rejects.toThrow()
      await expect(invoke('preview_delete_download_file', { downloadId })).rejects.toThrow()
    }
    history.getHistoryById.mockResolvedValue(undefined)
    await expect(invoke('open_download_file', { downloadId })).rejects.toThrow()
    expect(files.open).not.toHaveBeenCalled()
    expect(files.remove).not.toHaveBeenCalled()
  })

  it('requires explicit confirmation, the previewed path and an unchanged file', async () => {
    const input = await deletion()
    await expect(invoke('delete_download_file', { ...input, confirm: false })).rejects.toThrow()
    await expect(
      invoke('delete_download_file', { ...input, expectedPath: directory })
    ).rejects.toThrow()
    await expect(invoke('delete_download_file', input, AbortSignal.abort())).rejects.toThrow()
    await writeFile(filePath, 'changed')
    await expect(invoke('delete_download_file', input)).rejects.toThrow('File changed')
    expect(files.remove).not.toHaveBeenCalled()
    expect(history.removeHistoryItem).not.toHaveBeenCalled()
  })

  it('keeps history if removal fails and reports partial cleanup after successful deletion', async () => {
    const input = await deletion()
    files.remove.mockResolvedValueOnce(false).mockImplementationOnce(async (claimed) => {
      await writeFile(filePath, 'replacement')
      await unlink(claimed)
      return true
    })
    await expect(invoke('delete_download_file', input)).rejects.toThrow('History retained')
    expect(history.removeHistoryItem).not.toHaveBeenCalled()
    expect(await readFile(filePath, 'utf8')).toBe('image')
    const retried = await deletion()
    history.removeHistoryItem.mockRejectedValue(new Error('busy'))
    expect(await invoke('delete_download_file', retried)).toEqual({
      fileDeleted: true,
      deletedCount: 1,
      keptFiles: [],
      missingFiles: [],
      unlistedCount: 0,
      historyRemoved: false
    })
    expect(files.remove).not.toHaveBeenCalledWith(filePath)
    expect(await readFile(filePath, 'utf8')).toBe('replacement')
    expect(history.removeHistoryItem).toHaveBeenCalledExactlyOnceWith(downloadId)
  })

  it('restores a replacement swapped in after validation without deleting it or history', async () => {
    const input = await deletion()
    const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await fs.rename(from, path.join(directory, 'original.png'))
      await writeFile(from, 'other')
      await fs.rename(from, to)
    })
    await expect(invoke('delete_download_file', input)).rejects.toThrow('File changed')
    expect(await readFile(filePath, 'utf8')).toBe('other')
    expect(files.remove).not.toHaveBeenCalled()
    expect(history.removeHistoryItem).not.toHaveBeenCalled()
  })

  it('keeps both files and reports the recovery path when restoration would overwrite a new file', async () => {
    const input = await deletion()
    let recovery = ''
    files.remove.mockImplementationOnce(async (claimed: string) => {
      recovery = claimed
      await writeFile(filePath, 'replacement')
      return false
    })
    await expect(invoke('delete_download_file', input)).rejects.toThrow('Could not restore')
    expect(await readFile(recovery, 'utf8')).toBe('image')
    expect(await readFile(filePath, 'utf8')).toBe('replacement')
    expect(history.removeHistoryItem).not.toHaveBeenCalled()
  })

  it('allocates under the physical parent of a directory symlink', async () => {
    const child = path.join(directory, 'elsewhere', 'child')
    await mkdir(child, { recursive: true })
    const link = path.join(directory, 'link')
    await symlink(child, link, 'junction')
    const { libraryExportPath } = await import('../src/main/lib/legacy/library-export')
    const output = await libraryExportPath('test', 'txt', `${link}${path.sep}..${path.sep}out`)
    expect(path.dirname(output)).toBe(await realpath(path.join(directory, 'elsewhere', 'out')))
    await writeFile(output, 'ok', { flag: 'wx' })
  })

  it('opens the recorded media and sends decoded image bytes to exclusive copy creation', async () => {
    files.open.mockResolvedValue(true)
    expect(await invoke('open_download_file', { downloadId })).toBe(true)
    expect(files.open).toHaveBeenCalledWith(filePath, expect.anything())
    const data = Buffer.from('decoded')
    decode.mockReturnValue({ isEmpty: () => false, toPNG: () => data })
    await invoke('save_edited_image_copy', { downloadId, editedPath: filePath, format: 'png' })
    expect(files.saveCopy).toHaveBeenCalledWith(filePath, 'png', data, expect.anything())
  })

  it('exports a saved skill without overwriting a previous export', async () => {
    const target = path.join(directory, 'example.SKILL.md')
    exportPath.mockResolvedValue(target)
    const input = { name: 'example', directory }
    expect(await invoke('export_skill_document', input)).toEqual({ path: target })
    expect(await readFile(target, 'utf8')).toBe('# Example')
    await expect(invoke('export_skill_document', input)).rejects.toThrow()
  })
})

describe('deleting a download with several files', () => {
  const url = 'https://example.com/post/1'
  let members: string[]
  const previewed = async () => {
    const preview = (await invoke('preview_delete_download_file', { downloadId })) as {
      filePath: string
      revision: string
    }
    return { downloadId, expectedPath: preview.filePath, revision: preview.revision, confirm: true }
  }
  const exists = async (file: string) =>
    readFile(file).then(
      () => true,
      () => false
    )
  const gallery = (extra: object = {}) =>
    history.getHistoryById.mockResolvedValue({
      id: downloadId,
      url,
      status: 'completed',
      filePath: members[0],
      memberPaths: members,
      outputDirectory: directory,
      ...extra
    })

  beforeEach(async () => {
    vi.resetAllMocks()
    directory = await mkdtemp(path.join(tmpdir(), 'vidbee-file-tools-'))
    members = ['one.jpg', 'two.jpg', 'three.zip'].map((name) => path.join(directory, name))
    for (const [index, file] of members.entries()) {
      await writeFile(file, 'x'.repeat(index + 1))
    }
    gallery()
    history.getHistory.mockReturnValue([{ id: downloadId, url, filePath: members[0] }])
    history.removeHistoryItem.mockResolvedValue(true)
    engine.getActiveDownloads.mockReturnValue([])
    files.remove.mockImplementation(async (claimed: string) => {
      await unlink(claimed)
      return true
    })
  })
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('previews and deletes every recorded file before the record goes', async () => {
    const [one, two, three] = members
    expect(await invoke('preview_delete_download_file', { downloadId })).toMatchObject({
      filePath: one,
      bytes: 1,
      files: [
        { filePath: one, bytes: 1 },
        { filePath: two, bytes: 2 },
        { filePath: three, bytes: 3 }
      ],
      totalBytes: 6,
      keptFiles: [],
      missingFiles: [],
      unlistedCount: 0
    })
    history.removeHistoryItem.mockImplementation(async () => {
      expect(await Promise.all(members.map(exists))).toEqual([false, false, false])
      return true
    })
    expect(await invoke('delete_download_file', await previewed())).toMatchObject({
      fileDeleted: true,
      deletedCount: 3,
      historyRemoved: true
    })
    expect(await readdir(directory)).toEqual([])
  })

  it('keeps the files that another item or a running download still uses', async () => {
    const [one, two, three] = members
    // One item names the file itself. The other lists it without a count, as a single post does.
    history.getHistory.mockReturnValue([
      { id: downloadId, url, filePath: one },
      { id: 'copy', url: `${url}#copy`, filePath: one },
      { id: 'album', url: `${url}#album`, filePath: `${directory}/other.jpg` }
    ])
    queue.get.mockImplementation((id: string) =>
      id === 'album' ? { output: { memberPaths: [`${directory}/other.jpg`, two] } } : undefined
    )
    const input = await previewed()
    expect(input.expectedPath).toBe(three)
    expect(await invoke('delete_download_file', input)).toMatchObject({
      fileDeleted: true,
      deletedCount: 1,
      keptFiles: [one, two],
      historyRemoved: true
    })
    expect(await Promise.all(members.map(exists))).toEqual([true, true, false])
    // The same link is downloading again and will save the same files.
    history.getHistory.mockReturnValue([])
    engine.getActiveDownloads.mockReturnValue([{ id: 'running', url }])
    await expect(previewed()).rejects.toThrow('remove_download_history_item')
  })

  it('keeps a single file that another item records', async () => {
    select(members[0] ?? '')
    history.getHistory.mockReturnValue([{ id: 'copy', url, filePath: members[0] }])
    await expect(previewed()).rejects.toThrow('remove_download_history_item')
    history.getHistory.mockReturnValue([])
    const input = await previewed()
    history.getHistory.mockReturnValue([{ id: 'copy', url, filePath: members[0] }])
    await expect(invoke('delete_download_file', input)).rejects.toThrow()
    expect(files.remove).not.toHaveBeenCalled()
    expect(history.removeHistoryItem).not.toHaveBeenCalled()
  })

  it('keeps a file that another item may have saved without recording it', async () => {
    select(members[0] ?? '')
    const collection = { id: 'collection', fileCount: 300, outputDirectory: directory }
    history.getHistory.mockReturnValue([collection])
    await expect(previewed()).rejects.toThrow(
      'may use them because its list of files is incomplete'
    )
    history.getHistory.mockReturnValue([{ ...collection, outputDirectory: `${directory}-other` }])
    expect(await previewed()).toMatchObject({ expectedPath: members[0] })
  })

  it('refuses when any file changed after the preview', async () => {
    const input = await previewed()
    await writeFile(members[2] ?? '', 'changed')
    await expect(invoke('delete_download_file', input)).rejects.toThrow('File changed')
    expect(files.remove).not.toHaveBeenCalled()
    expect(history.removeHistoryItem).not.toHaveBeenCalled()
  })

  it('does not orphan the rest when a file vanishes', async () => {
    const [one, two, three] = members
    const input = await previewed()
    const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await fs.unlink(from)
      await fs.rename(from, to)
    })
    expect(await invoke('delete_download_file', input)).toMatchObject({
      deletedCount: 2,
      missingFiles: [one],
      historyRemoved: true
    })
    expect(await Promise.all([two, three].map((file) => exists(file ?? '')))).toEqual([
      false,
      false
    ])
    await writeFile(two ?? '', 'again')
    expect(await invoke('preview_delete_download_file', { downloadId })).toMatchObject({
      filePath: two,
      files: [{ filePath: two, bytes: 5 }],
      missingFiles: [one, three]
    })
    await unlink(two ?? '')
    await expect(previewed()).rejects.toThrow('remove_download_history_item')
  })

  it('keeps the record while a file is left and lets a second call finish', async () => {
    const input = await previewed()
    files.remove.mockResolvedValueOnce(false)
    await expect(invoke('delete_download_file', input)).rejects.toThrow(
      /2 of 3 files.*History retained.*one\.jpg/s
    )
    expect(await Promise.all(members.map(exists))).toEqual([true, false, false])
    expect(history.removeHistoryItem).not.toHaveBeenCalled()
    expect(await invoke('delete_download_file', await previewed())).toMatchObject({
      deletedCount: 1,
      historyRemoved: true
    })
  })

  it('names files without a recorded path and refuses an item without any list', async () => {
    gallery({ fileCount: 300, collectionSummary: {} })
    expect(await invoke('preview_delete_download_file', { downloadId })).toMatchObject({
      unlistedCount: 297,
      outputDirectory: directory
    })
    gallery({ fileCount: 3, memberPaths: undefined })
    await expect(previewed()).rejects.toThrow(directory)
    const link = path.join(directory, 'link.jpg')
    await symlink(members[0] ?? '', link)
    gallery({ memberPaths: [...members, link] })
    await expect(previewed()).rejects.toThrow('link.jpg')
    gallery({ memberPaths: [...members, 'relative.jpg'] })
    await expect(previewed()).rejects.toThrow('relative.jpg')
    expect(files.remove).not.toHaveBeenCalled()
  })
})

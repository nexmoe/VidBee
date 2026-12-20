import {
  mkdir,
  mkdtemp,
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
const history = vi.hoisted(() => ({ getHistoryById: vi.fn(), removeHistoryItem: vi.fn() }))
const exportPath = vi.hoisted(() => vi.fn())
const decode = vi.hoisted(() => vi.fn())
vi.mock('../src/main/lib/legacy/McpFiles.entry', () => ({ mcpFiles: files }))
vi.mock('../src/main/lib/history-manager', () => ({ historyManager: history }))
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

import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import path from 'node:path'
import { validateScenarioSource } from '../subtitle-fallback/check-tests.mjs'

const dir = import.meta.dirname
const root = path.resolve(dir, '../../../..')
const scenarioSource = await fs.readFile(path.join(dir, 'runtime.mjs'), 'utf8')
const violations = validateScenarioSource('runtime.mjs', scenarioSource)
if (!scenarioSource.includes('@surface desktop-cancellation-history-ipc')) {
  violations.push('Missing surface tag')
}
if (violations.length) {
  throw new Error(violations.join('; '))
}
const output = path.join(root, '.cache/issue-545/regression')
const mode = 'regression'
await fs.mkdir(output, { recursive: true })
await fs.mkdir(path.join(output, '../receipts'), { recursive: true })
const desktopRequire = createRequire(path.join(root, 'apps/desktop/package.json'))
const { build } = createRequire(desktopRequire.resolve('electron-vite'))('esbuild')
const { default: Icons } = await import(desktopRequire.resolve('unplugin-icons/esbuild'))
const { FileSystemIconLoader } = await import(desktopRequire.resolve('unplugin-icons/loaders'))
const icons = Icons({
  compiler: 'jsx',
  jsx: 'react',
  customCollections: {
    lobehub: FileSystemIconLoader(
      path.join(
        path.dirname(desktopRequire.resolve('@lobehub/icons-static-svg/package.json')),
        'icons'
      )
    )
  }
})
const reactResolution = {
  name: 'renderer-react-resolution',
  setup(b) {
    b.onResolve({ filter: /^(react|react-dom)(\/|$)/ }, (args) => ({
      path: desktopRequire.resolve(args.path)
    }))
  }
}
const workspace = {
  name: 'production-workspace-resolution',
  setup(b) {
    b.onResolve({ filter: /^@vidbee\// }, async (args) => {
      const [, name, ...subpath] = args.path.split('/')
      const base = path.join(root, 'packages', name)
      const pkg = JSON.parse(await fs.readFile(path.join(base, 'package.json'), 'utf8'))
      const key = subpath.length ? `./${subpath.join('/')}` : '.'
      let target = pkg.exports[key]
      if (!target) {
        const wildcard = Object.keys(pkg.exports).find(
          (k) => k.includes('*') && key.startsWith(k.split('*')[0])
        )
        if (wildcard) {
          const [prefix, suffix = ''] = wildcard.split('*')
          const matched = key.slice(prefix.length, suffix ? -suffix.length : undefined)
          target = pkg.exports[wildcard].replaceAll('*', matched)
        }
      }
      if (typeof target !== 'string') {
        throw new Error(`Unresolved workspace export ${args.path}`)
      }
      return { path: path.join(base, target) }
    })
    b.onLoad({ filter: /\/shared\/builtin-skills\.ts$/ }, async (args) => {
      const documents = {}
      for (const name of await fs.readdir(path.join(root, 'skills'))) {
        documents[`../../../../skills/${name}/SKILL.md`] = await fs.readFile(
          path.join(root, 'skills', name, 'SKILL.md'),
          'utf8'
        )
      }
      const source = await fs.readFile(args.path, 'utf8')
      return {
        contents: source.replace(
          /import\.meta\.glob<string>\([\s\S]*?\n {2}\}\)/,
          JSON.stringify(documents)
        ),
        loader: 'ts'
      }
    })
  }
}
const external = {
  name: 'main-externals',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, async (args) => {
      if (args.pluginData?.resolving || args.path.startsWith('@vidbee/')) {
        return
      }
      if (args.path.startsWith('@shared/')) {
        return { path: path.join(root, 'apps/desktop/src/shared', `${args.path.slice(8)}.ts`) }
      }
      if (
        args.path === 'electron' ||
        args.path.startsWith('node:') ||
        builtinModules.includes(args.path)
      ) {
        return { path: args.path, external: true }
      }
      const result = await b.resolve(args.path, {
        resolveDir: args.resolveDir,
        kind: args.kind,
        pluginData: { resolving: true }
      })
      return { path: result.path, external: true }
    })
    b.onResolve({ filter: /^\.\.?\// }, (args) =>
      path.resolve(path.dirname(args.importer), args.path) ===
      path.join(root, 'apps/desktop/src/main/index')
        ? { path: path.join(root, 'apps/desktop/src/main/index.ts'), external: true }
        : undefined
    )
  }
}
await build({
  entryPoints: [path.join(dir, 'production.ts')],
  outfile: path.join(output, 'main.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  sourcemap: true,
  nodePaths: [path.join(root, 'apps/desktop/node_modules')],
  banner: {
    js: `import { createRequire as __fixtureRequire } from 'node:module'; const require = __fixtureRequire(${JSON.stringify(path.join(root, 'apps/desktop/package.json'))});`
  },
  plugins: [workspace, external],
  tsconfig: path.join(root, 'apps/desktop/tsconfig.node.json'),
  logLevel: 'warning'
})
await build({
  entryPoints: [path.join(dir, 'renderer.tsx')],
  outfile: path.join(output, 'renderer.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  sourcemap: true,
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env.DEV': 'true' },
  nodePaths: [path.join(root, 'apps/desktop/node_modules')],
  plugins: [workspace, reactResolution, icons],
  tsconfig: path.join(root, 'apps/desktop/tsconfig.web.json'),
  logLevel: 'warning'
})
await fs.writeFile(
  path.join(output, 'index.html'),
  '<!doctype html><html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0} [data-radix-scroll-area-viewport]{height:650px!important} svg{width:16px;height:16px} button{padding:5px} [role=dialog]{position:fixed;inset:10%;background:white;border:1px solid black;z-index:100}</style><div id="root"></div><script src="renderer.js"></script></html>'
)
await fs.writeFile(
  path.join(output, 'transcription-worker.js'),
  'throw new Error("Diagnostic must never launch a transcription worker")'
)
for (const name of ['runtime.mjs', 'preload.cjs', 'extractor.mjs']) {
  await fs.copyFile(path.join(dir, name), path.join(output, name))
}
const hashes = {}
for (const file of [
  'packages/downloader-core/src/yt-dlp-executor.ts',
  'packages/task-queue/src/api/index.ts',
  'apps/desktop/src/main/lib/task-queue-host.ts',
  'apps/desktop/src/main/lib/history-manager.ts',
  'apps/desktop/src/main/ipc/services/history-service.ts',
  'apps/desktop/src/main/lib/extension-cookies.ts',
  'apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx',
  ...[
    'build.mjs',
    'run.mjs',
    'runtime.mjs',
    'preload.cjs',
    'extractor.mjs',
    'production.ts',
    'renderer.tsx'
  ].map((name) => path.relative(root, path.join(dir, name)))
]) {
  hashes[file] = crypto
    .createHash('sha256')
    .update(await fs.readFile(path.join(root, file)))
    .digest('hex')
}
await fs.writeFile(
  path.join(output, '../receipts', `${mode}-source-hashes.json`),
  JSON.stringify(hashes, null, 2)
)
console.info('Built preparation-cancellation regression from current production source')

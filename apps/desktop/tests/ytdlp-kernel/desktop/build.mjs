import fs from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../../../../..')
const here = process.env.VIDBEE_KERNEL_FIXTURES || path.join(root, '.cache/issue-542')
const output = path.join(here, 'desktop-e2e')
await fs.mkdir(output, { recursive: true })
const require = createRequire(path.join(root, 'apps/desktop/package.json'))
const { build } = createRequire(require.resolve('electron-vite'))('esbuild')
const aliases = {
  name: 'workspace-aliases',
  setup(b) {
    b.onResolve({ filter: /check-packaged-ytdlp\.cjs$/ }, () => ({
      path: path.join(root, 'apps/desktop/scripts/check-packaged-ytdlp.cjs'),
      external: true
    }))
    b.onLoad({ filter: /\/shared\/builtin-skills\.ts$/ }, async (args) => {
      const documents = {}
      for (const name of await fs.readdir(path.join(root, 'skills'))) {
        documents[`../../../../skills/${name}/SKILL.md`] = await fs.readFile(
          path.join(root, 'skills', name, 'SKILL.md'),
          'utf8'
        )
      }
      return {
        contents: (await fs.readFile(args.path, 'utf8')).replace(
          /import\.meta\.glob<string>\([\s\S]*?\n {2}\}\)/,
          JSON.stringify(documents)
        ),
        loader: 'ts'
      }
    })
    b.onResolve({ filter: /^@vidbee\// }, (args) => ({ path: require.resolve(args.path) }))
    b.onResolve({ filter: /^@shared\// }, (args) => ({
      path: path.join(root, 'apps/desktop/src/shared', `${args.path.slice(8)}.ts`)
    }))
    b.onResolve({ filter: /^[^./]/ }, async (args) => {
      if (args.pluginData?.resolving) {
        return
      }
      if (
        args.path === 'electron' ||
        args.path.startsWith('node:') ||
        builtinModules.includes(args.path)
      ) {
        return { path: args.path, external: true }
      }
      const resolved = await b.resolve(args.path, {
        resolveDir: args.resolveDir,
        kind: args.kind,
        pluginData: { resolving: true }
      })
      return { path: resolved.path, external: true }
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
  entryPoints: [path.join(import.meta.dirname, 'exports.ts')],
  outfile: path.join(output, 'main.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  sourcemap: true,
  nodePaths: [path.join(root, 'apps/desktop/node_modules')],
  tsconfig: path.join(root, 'apps/desktop/tsconfig.node.json'),
  plugins: [aliases],
  banner: {
    js: `import { createRequire as __fixtureRequire } from 'node:module'; const require = __fixtureRequire(${JSON.stringify(path.join(root, 'apps/desktop/package.json'))});`
  }
})
await build({
  entryPoints: [path.join(import.meta.dirname, 'renderer.ts')],
  outfile: path.join(output, 'renderer.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  sourcemap: true,
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env.DEV': 'true' },
  nodePaths: [path.join(root, 'apps/desktop/node_modules')],
  tsconfig: path.join(root, 'apps/desktop/tsconfig.web.json')
})
await fs.writeFile(
  path.join(output, 'index.html'),
  '<!doctype html><meta charset="utf-8"><script defer src="renderer.js"></script>'
)
await fs.copyFile(
  path.join(root, 'apps/desktop/tests/thumbnail-proxy/preload.cjs'),
  path.join(output, 'preload.cjs')
)
console.info(
  'Built production settings IPC, download IPC, metadata admission, managed kernel host and SQLite queue/executor'
)

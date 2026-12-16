import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { build as bundle } from 'esbuild'
import { FileSystemIconLoader } from 'unplugin-icons/loaders'
import Icons from 'unplugin-icons/vite'
import { createRendererResolve } from './renderer-react-resolve'

const require = createRequire(import.meta.url)
const lobeIconsDir = join(
  dirname(require.resolve('@lobehub/icons-static-svg/package.json')),
  'icons'
)

const bundledWorkspacePackages = [
  '@modelcontextprotocol/sdk',
  '@vidbee/db',
  '@vidbee/downloader-core',
  '@vidbee/downloader-core-legacy',
  '@vidbee/browser-capture',
  '@vidbee/browser-capture-legacy',
  '@vidbee/i18n',
  '@vidbee/identity',
  '@vidbee/schema',
  '@vidbee/ui',
  '@vidbee/logger',
  '@vidbee/schema',
  '@vidbee/identity',
  '@vidbee/task-queue',
  '@vidbee/task-queue-legacy',
  '@vidbee/subscriptions-core',
  '@vidbee/subscriptions-core-legacy',
  '@vidbee/transcription',
  '@vidbee/transcription-legacy',
  '@earendil-works/pi-ai',
  '@earendil-works/pi-durable',
  '@earendil-works/chord',
  '@earendil-works/pi-agent-core',
  '@earendil-works/pi-telemetry',
  'zod',
  'effect'
]
const nativeRuntimeExternals = [
  'electron',
  'better-sqlite3',
  'sherpa-onnx-node',
  'playwright-core'
] as const
const nativeRuntimeExternalMatchers: Array<string | RegExp> = [
  ...nativeRuntimeExternals,
  /^electron\//,
  /^@gotgenes\/pi-permission-system(?:\/|$)/,
  /^@mzwing\/pi-permission-auto-review(?:\/|$)/,
  /^jiti(?:\/|$)/,
  /^sherpa-onnx-/
]

/**
 * Keep Electron, better-sqlite3, and sherpa native addons unbundled.
 * Bundling them rewrites `__dirname` so `.node` files resolve under `out/`.
 * @param {string} id
 * @returns {boolean}
 */
const shouldExternalizeNativeRuntime = (id: string): boolean =>
  nativeRuntimeExternals.some((name) => id === name || id.startsWith(`${name}/`)) ||
  id.startsWith('electron/') ||
  id.startsWith('sherpa-onnx-')

export default defineConfig(({ mode }) => {
  const define: Record<string, string> = {}
  const portlessUrl = mode === 'development' ? process.env.PORTLESS_URL : undefined
  if (portlessUrl) {
    define['import.meta.env.VITE_VIDBEE_HOME_URL'] = JSON.stringify(
      portlessUrl.replace('desktop.vidbee.', 'home.vidbee.')
    )
  }
  const rendererResolve = createRendererResolve(import.meta.dirname)

  return {
    main: {
      define,
      ssr: {
        external: [...nativeRuntimeExternals]
      },
      build: {
        sourcemap: true,
        rollupOptions: {
          input: {
            index: resolve(import.meta.dirname, 'src/main/index.ts'),
            'transcription-worker': resolve(
              import.meta.dirname,
              '../../packages/transcription-legacy/src/worker/native-entry.ts'
            ),
            'browser-capture-sidecar': resolve(
              import.meta.dirname,
              '../../packages/browser-capture-legacy/src/sidecar.ts'
            ),
            'speech-worker': resolve(import.meta.dirname, 'src/main/lib/local-speech-worker.ts')
          },
          output: {
            format: 'cjs',
            entryFileNames: '[name].js',
            // Runtime helpers resolve preload and worker paths relative to the main output directory.
            chunkFileNames: '[name]-[hash].js'
          },
          external: nativeRuntimeExternalMatchers
        },
        externalizeDeps: {
          exclude: bundledWorkspacePackages
        }
      },
      plugins: [
        {
          // Node workers resolve their dependencies outside app.asar. Bundle each
          // entry on its own so neither imports Electron or shared main chunks.
          name: 'bundle-party-workers',
          async generateBundle() {
            for (const [name, entry] of Object.entries({
              'party-files-worker': 'src/main/lib/parties/PartyFilesWorker.entry.ts',
              'party-change-worker': 'src/main/lib/legacy/PartyChangeWorker.entry.ts'
            })) {
              const result = await bundle({
                absWorkingDir: import.meta.dirname,
                entryPoints: [entry],
                bundle: true,
                platform: 'node',
                format: 'cjs',
                external: [...nativeRuntimeExternals],
                metafile: true,
                write: false
              })
              for (const file of Object.keys(result.metafile.inputs)) {
                this.addWatchFile(resolve(import.meta.dirname, file))
              }
              for (const output of Object.values(result.metafile.outputs)) {
                if (
                  output.imports.some(
                    ({ path }) =>
                      !(
                        path.startsWith('node:') ||
                        (name === 'party-change-worker' && path === 'better-sqlite3')
                      )
                  )
                ) {
                  throw new Error(`Unexpected runtime dependency in ${name}`)
                }
              }
              this.emitFile({
                type: 'asset',
                fileName: `${name}.js`,
                source: result.outputFiles[0].contents
              })
            }
          }
        },
        {
          name: 'externalize-native-runtime',
          enforce: 'pre',
          resolveId(id) {
            if (shouldExternalizeNativeRuntime(id)) {
              return { external: true, id }
            }
            return null
          }
        },
        {
          name: 'assert-native-worker-isolation',
          generateBundle(_options, bundle) {
            const main = Object.values(bundle).find(
              (item) => item.type === 'chunk' && item.fileName === 'index.js'
            )
            if (!main) {
              throw new Error('main process bundle must emit index.js')
            }
            const mainCode = 'code' in main ? main.code : ''
            if (
              mainCode.includes('getElectronPath') ||
              mainCode.includes('npx install-electron') ||
              mainCode.includes('better_sqlite3.node')
            ) {
              throw new Error(
                'main process must not bundle electron or better-sqlite3; keep them on rollupOptions.external'
              )
            }
            for (const name of ['transcription-worker', 'speech-worker']) {
              const worker = Object.values(bundle).find(
                (item) =>
                  item.type === 'chunk' &&
                  (item.fileName === `${name}.js` || item.fileName === `${name}.mjs`)
              )
              const code = worker && 'code' in worker ? worker.code : ''
              if (!code) {
                throw new Error(`${name} bundle is missing`)
              }
              if (
                code.includes('require("./index.js")') ||
                code.includes('@electron-toolkit/utils')
              ) {
                throw new Error(
                  `${name} must not load Electron main; keep it on rollupOptions.input, not lib.entry`
                )
              }
            }
          }
        }
      ],
      resolve: {
        alias: {
          '@main': resolve(import.meta.dirname, 'src/main'),
          '@shared': resolve(import.meta.dirname, 'src/shared')
        }
      },
      assetsInclude: ['**/*.png', '**/*.ico', '**/*.icns'],
      publicDir: false
    },
    preload: {
      define,
      build: {
        sourcemap: true,
        externalizeDeps: {
          exclude: bundledWorkspacePackages
        }
      }
    },
    renderer: {
      server: portlessUrl
        ? { host: '127.0.0.1', port: Number(process.env.PORT), strictPort: true }
        : undefined,
      base: './',
      define,
      build: {
        sourcemap: true
      },
      legacy: {
        inconsistentCjsInterop: true
      },
      optimizeDeps: {
        exclude: [
          '@vidbee/downloader-core',
          '@vidbee/downloader-core-legacy',
          '@vidbee/downloader-core-legacy/fansly-profile',
          '@vidbee/downloader-core-legacy/onlyfans-profile',
          '@vidbee/downloader-core-legacy/social-media',
          '@vidbee/downloader-core/browser-cookies-setting',
          '@vidbee/downloader-core/cookie-setup',
          '@vidbee/downloader-core/filename-style',
          '@vidbee/downloader-core/format-preferences',
          'katex'
        ],
        include: [
          'react',
          'react-dom',
          'react/jsx-runtime',
          '@videojs/react',
          'streamdown',
          '@streamdown/code',
          '@streamdown/math',
          '@streamdown/cjk',
          '@shadcn/react/message-scroller'
        ]
      },
      resolve: rendererResolve,
      plugins: [
        {
          name: 'verify-transcript-renderer-imports',
          apply: 'build',
          generateBundle(_options, bundle) {
            const report = process.env.VIDBEE_TRANSCRIPT_BUNDLE_REPORT
            if (!report) {
              return
            }
            const root = resolve(import.meta.dirname, '../..')
            const inventory: {
              files: Array<{ file: string; capability: string; partition: string }>
            } = JSON.parse(readFileSync(join(import.meta.dirname, 'port-units.json'), 'utf8'))
            const owners = new Map(inventory.files.map((row) => [row.file, row]))
            const included = new Set(
              Object.values(bundle).flatMap((chunk) =>
                chunk.type === 'chunk' ? Object.keys(chunk.modules) : []
              )
            )
            const required = [
              'pages/Transcript.tsx',
              'components/settings/AsrModelPicker.tsx',
              'components/settings/CloudTranscriptionSettings.tsx',
              'components/transcript/TranscriptSidePanel.tsx',
              'components/transcript/TranscriptCaptionsPane.tsx',
              'runtime/TranscriptBinding.entry.ts',
              'runtime/TranscriptClient.service.ts',
              'store/Transcript.atoms.ts',
              'store/TranscriptModels.atoms.ts'
            ]
            const roots = [...included].filter((id) => {
              const file = relative(root, id)
              const owner = owners.get(file)
              return (
                file.startsWith('apps/desktop/src/renderer/') &&
                owner?.partition === 'strict' &&
                (owner.capability === '9.3-transcription' ||
                  required.includes(relative(resolve(import.meta.dirname, 'src/renderer/src'), id)))
              )
            })
            for (const file of required) {
              const id = resolve(import.meta.dirname, 'src/renderer/src', file)
              if (!roots.includes(id)) {
                this.error(`The packaged renderer omitted the strict transcript root ${file}`)
              }
            }
            const checked = new Set<string>()
            const pending = [...roots]
            while (pending.length) {
              const id = pending.pop()
              if (!id || checked.has(id)) {
                continue
              }
              checked.add(id)
              const file = relative(root, id)
              if (
                file.startsWith('apps/desktop/src/main/') ||
                owners.get(file)?.partition === 'legacy' ||
                /(?:^|\/)(?:legacy|[^/]+-legacy)(?:\/|$)/.test(file) ||
                /^packages\/(?!transcription\/|task-queue\/|identity\/|schema\/|i18n\/|downloader-core\/|logger\/|ui\/|subscriptions-core\/|browser-capture\/)/.test(
                  file
                )
              ) {
                this.error(`Strict transcript renderer imports ${file}`)
              }
              const info = this.getModuleInfo(id)
              if (info) {
                pending.push(
                  ...[...info.importedIds, ...info.dynamicallyImportedIds].filter((next) =>
                    included.has(next)
                  )
                )
              }
            }
            writeFileSync(
              report,
              JSON.stringify(
                {
                  roots: roots.map((id) => relative(root, id)).sort(),
                  workspaceModules: [...checked]
                    .map((id) => relative(root, id))
                    .filter((file) => file.startsWith('apps/') || file.startsWith('packages/'))
                    .sort()
                },
                null,
                2
              ),
              { flag: 'wx' }
            )
          }
        },
        {
          name: 'dev-csp-inline-scripts',
          transformIndexHtml(html) {
            if (mode !== 'development') {
              return html
            }
            return html.replace(
              "script-src 'self' 'unsafe-eval'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline'"
            )
          }
        },
        react(),
        Icons({
          compiler: 'jsx',
          customCollections: {
            lobehub: FileSystemIconLoader(lobeIconsDir)
          },
          jsx: 'react'
        }),
        tailwindcss()
      ]
    }
  }
})

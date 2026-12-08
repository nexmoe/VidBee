import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { FileSystemIconLoader } from 'unplugin-icons/loaders'
import Icons from 'unplugin-icons/vite'
import { loadEnv } from 'vite'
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
  '@vidbee/i18n',
  '@vidbee/ui',
  '@vidbee/logger',
  '@vidbee/task-queue',
  '@vidbee/subscriptions-core',
  '@vidbee/transcription',
  '@earendil-works/pi-ai',
  '@earendil-works/pi-durable',
  '@earendil-works/chord',
  '@earendil-works/pi-agent-core',
  '@earendil-works/pi-telemetry',
  'zod'
]
const nativeRuntimeExternals = ['electron', 'better-sqlite3', 'sherpa-onnx-node'] as const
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
const packageJson = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')
) as {
  version: string
}

const createTelemetryDefines = (mode: string): Record<string, string> => {
  const env = loadEnv(mode, process.cwd(), '')
  const release = env.VITE_GLITCHTIP_RELEASE || `vidbee-desktop@${packageJson.version}`
  const environment =
    env.VITE_GLITCHTIP_ENVIRONMENT || (mode === 'production' ? 'production' : mode)

  return {
    __GLITCHTIP_DSN__: JSON.stringify(env.VITE_GLITCHTIP_DSN || ''),
    __GLITCHTIP_ENVIRONMENT__: JSON.stringify(environment),
    __GLITCHTIP_RELEASE__: JSON.stringify(release)
  }
}

export default defineConfig(({ mode }) => {
  const define = createTelemetryDefines(mode)
  const portlessUrl = mode === 'development' ? process.env.PORTLESS_URL : undefined
  if (portlessUrl) {
    define['import.meta.env.VITE_VIDBEE_HOME_URL'] = JSON.stringify(
      portlessUrl.replace('desktop.vidbee.', 'home.vidbee.')
    )
  }
  const { alias, dedupe, shikiAlias } = createRendererResolve(import.meta.dirname)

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
              '../../packages/transcription/src/worker/entry.ts'
            ),
            'speech-worker': resolve(import.meta.dirname, 'src/main/lib/local-speech-worker.ts')
          },
          output: {
            format: 'cjs',
            entryFileNames: '[name].js',
            // Runtime helpers resolve preload and worker paths relative to the main output directory.
            chunkFileNames: '[name]-[hash].js'
          },
          // The GA4 transport reads renderer-bootstrap.js beside its installed module.
          external: [...nativeRuntimeExternalMatchers, /^electron-ga4-telemetry(?:\/|$)/]
        },
        externalizeDeps: {
          exclude: bundledWorkspacePackages
        }
      },
      plugins: [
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
          exclude: [...bundledWorkspacePackages, 'electron-ga4-telemetry']
        }
      }
    },
    renderer: {
      server: portlessUrl
        ? {
            host: '127.0.0.1',
            port: Number(process.env.PORT),
            strictPort: true,
            allowedHosts: process.env.PORTLESS_TAILSCALE_URL
              ? [new URL(process.env.PORTLESS_TAILSCALE_URL).hostname]
              : []
          }
        : undefined,
      base: './',
      define,
      build: {
        sourcemap: true,
        rollupOptions: {
          input: resolve(import.meta.dirname, 'src/renderer/index.html'),
          output: {
            codeSplitting: {
              groups: [
                {
                  name: 'shiki-languages',
                  test: /\/node_modules\/(?:shiki\/dist\/langs|@shikijs\/langs\/dist)\//
                }
              ]
            }
          }
        }
      },
      css: {
        postcss: {
          plugins: [
            {
              postcssPlugin: 'katex-chromium-fonts',
              Declaration: {
                /** Keep one font source per KaTeX face for Electron's Chromium renderer. */
                src(declaration) {
                  declaration.value = declaration.value.replace(
                    /^(url\([^)]*KaTeX_[^)]*\.(?:woff2|woff)["']?\)\s*format\(["']woff2?["']\))(?:,\s*url\([^)]*\)\s*format\(["'][^"']+["']\))+$/,
                    '$1'
                  )
                }
              }
            }
          ]
        }
      },
      legacy: {
        inconsistentCjsInterop: true
      },
      optimizeDeps: {
        exclude: [
          '@vidbee/downloader-core',
          '@vidbee/downloader-core/browser-cookies-setting',
          '@vidbee/downloader-core/cookie-setup',
          '@vidbee/downloader-core/filename-style',
          '@vidbee/downloader-core/format-preferences',
          'katex',
          // Let Vite resolve the plugin's Shiki import through the renderer alias.
          '@streamdown/code'
        ],
        include: [
          'react',
          'react-dom',
          'react/jsx-runtime',
          '@videojs/react',
          'streamdown',
          '@streamdown/math',
          '@streamdown/cjk',
          '@shadcn/react/message-scroller'
        ]
      },
      resolve: {
        alias: [
          shikiAlias,
          {
            find: 'tailwind-merge',
            replacement: resolve(import.meta.dirname, 'node_modules/tailwind-merge')
          },
          ...Object.entries(alias).map(
            /** Preserve each renderer module alias in Vite's ordered alias list. */
            ([find, replacement]) => ({ find, replacement })
          )
        ],
        dedupe: [...dedupe, 'tailwind-merge']
      },
      plugins: [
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

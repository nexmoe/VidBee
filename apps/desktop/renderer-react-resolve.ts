import { resolve } from 'node:path'

/**
 * Pin the renderer to one React dispatcher and limit Streamdown's Shiki registry.
 */
export const createRendererResolve = (
  desktopRoot: string
): {
  alias: Record<string, string>
  dedupe: string[]
  shikiAlias: { find: RegExp; replacement: string }
} => {
  const react = resolve(desktopRoot, 'node_modules/react')
  const reactDom = resolve(desktopRoot, 'node_modules/react-dom')

  return {
    alias: {
      '@main': resolve(desktopRoot, 'src/main'),
      '@renderer': resolve(desktopRoot, 'src/renderer/src'),
      '@shared': resolve(desktopRoot, 'src/shared'),
      react,
      'react-dom': reactDom,
      'react/jsx-runtime': resolve(desktopRoot, 'node_modules/react/jsx-runtime.js'),
      'react/jsx-dev-runtime': resolve(desktopRoot, 'node_modules/react/jsx-dev-runtime.js')
    },
    dedupe: ['react', 'react-dom'],
    shikiAlias: {
      find: /^shiki$/,
      replacement: resolve(desktopRoot, '../../packages/ui/src/lib/shiki.ts')
    }
  }
}

import { createBundledHighlighter } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

/** Keep common languages local without importing Shiki's complete registry. */
export const bundledLanguagesInfo = [
  {
    id: 'bash',
    aliases: ['sh', 'shell', 'shellscript', 'zsh'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/bash.mjs')
  },
  {
    id: 'c',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/c.mjs')
  },
  {
    id: 'cpp',
    aliases: ['c++'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/cpp.mjs')
  },
  {
    id: 'csharp',
    aliases: ['cs', 'c#'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/csharp.mjs')
  },
  {
    id: 'css',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/css.mjs')
  },
  {
    id: 'diff',
    aliases: ['patch'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/diff.mjs')
  },
  {
    id: 'docker',
    aliases: ['dockerfile'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/docker.mjs')
  },
  {
    id: 'go',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/go.mjs')
  },
  {
    id: 'html',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/html.mjs')
  },
  {
    id: 'java',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/java.mjs')
  },
  {
    id: 'javascript',
    aliases: ['js', 'cjs', 'mjs'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/javascript.mjs')
  },
  {
    id: 'json',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/json.mjs')
  },
  {
    id: 'jsx',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/jsx.mjs')
  },
  {
    id: 'markdown',
    aliases: ['md'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/markdown.mjs')
  },
  {
    id: 'php',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/php.mjs')
  },
  {
    id: 'python',
    aliases: ['py'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/python.mjs')
  },
  {
    id: 'ruby',
    aliases: ['rb'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/ruby.mjs')
  },
  {
    id: 'rust',
    aliases: ['rs'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/rust.mjs')
  },
  {
    id: 'sql',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/sql.mjs')
  },
  {
    id: 'swift',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/swift.mjs')
  },
  {
    id: 'toml',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/toml.mjs')
  },
  {
    id: 'tsx',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/tsx.mjs')
  },
  {
    id: 'typescript',
    aliases: ['ts', 'cts', 'mts'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/typescript.mjs')
  },
  {
    id: 'xml',
    aliases: [],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/xml.mjs')
  },
  {
    id: 'yaml',
    aliases: ['yml'],
    import: /** Load the grammar on demand. */ () => import('shiki/langs/yaml.mjs')
  }
]

export const bundledLanguages = Object.fromEntries(
  bundledLanguagesInfo.map(
    /** Index each lazy grammar by its canonical identifier. */
    (language) => [language.id, language.import]
  )
)

/** Preserve Streamdown's highlighter API with two themes and no WebAssembly runtime. */
export const createHighlighter = createBundledHighlighter({
  langs: bundledLanguages,
  themes: {
    'github-light': /** Load the light theme on demand. */ () =>
      import('shiki/themes/github-light.mjs'),
    'github-dark': /** Load the dark theme on demand. */ () =>
      import('shiki/themes/github-dark.mjs')
  },
  engine: /** Create the JavaScript regex engine. */ () =>
    createJavaScriptRegexEngine({ forgiving: true })
})

/**
 * Parse a simple key/value scalar YAML frontmatter value without bundling the full `yaml` library.
 */
const parseFrontmatterScalar = (raw: string): string => {
  const trimmed = raw.trim()
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replaceAll("''", "'")
  }
  return trimmed
}

/**
 * Extract `name` and `description` from built-in SKILL.md YAML frontmatter.
 */
const parseSkillFrontmatter = (frontmatter: string): { name: string; description: string } => {
  const fields: Record<string, string> = {}
  for (const line of frontmatter.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (match?.[1]) {
      fields[match[1]] = parseFrontmatterScalar(match[2] ?? '')
    }
  }
  return {
    name: fields.name ?? '',
    description: fields.description ?? ''
  }
}

/** Repository skill files are the only authored source for built-in names, descriptions and instructions. */
export const BUILTIN_SKILLS = Object.values(
  import.meta.glob<string>('../../../../skills/*/SKILL.md', {
    eager: true,
    query: '?raw',
    import: 'default'
  })
).map((document) => {
  const match = document.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (!match?.[1]) {
    throw new Error('Built-in SKILL.md requires YAML frontmatter')
  }
  const metadata = parseSkillFrontmatter(match[1])
  return {
    name: metadata.name,
    description: metadata.description,
    content: document.slice(match[0].length).trim(),
    document
  }
})

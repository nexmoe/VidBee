export const TRANSCRIPT_WORKFLOW_SKILLS = ['overview', 'create-mindmap'] as const

export type TranscriptWorkflowSkill = (typeof TRANSCRIPT_WORKFLOW_SKILLS)[number]

/** Limit homepage presets to the two supported built-in transcript skills. */
export function isTranscriptWorkflowSkill(value: unknown): value is TranscriptWorkflowSkill {
  return TRANSCRIPT_WORKFLOW_SKILLS.some((skill) => skill === value)
}

/** Read valid requested skills from a durable download task. */
export function readTranscriptWorkflowSkills(value: unknown): TranscriptWorkflowSkill[] {
  return Array.isArray(value) ? value.filter(isTranscriptWorkflowSkill) : []
}

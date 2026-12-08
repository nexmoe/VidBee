import { shell } from 'electron'
import { type IpcContext, IpcMethod, IpcService } from 'electron-ipc-decorator'
import type {
  AgentChatInput,
  AgentImageUpload,
  AgentThinkingLevel,
  AgentThread,
  AgentThreadSummary
} from '../../../shared/agent-chat'
import { AI_PROVIDER_PRESETS } from '../../../shared/ai-presets'
import type {
  AiPrompt,
  AiPromptRunInput,
  AiPromptRunSnapshot,
  AiPromptWriteInput,
  AiProviderPreset,
  AiProviderPresetId,
  AiProviderTestResult,
  AiProviderWriteInput,
  AiSettingsSnapshot
} from '../../../shared/ai-types'
import type { GitHubSkillInstallInput, GitHubSkillSource } from '../../../shared/skill-install'
import { saveAgentArtifact } from '../../lib/agent-artifacts'
import { getAgentComposerOptions, selectAgentComposerModel } from '../../lib/agent-composer'
import { listAgentConversations } from '../../lib/agent-conversations'
import { takeAgentNotificationTarget } from '../../lib/agent-notifications'
import { parseAgentSkill } from '../../lib/agent-skill-document'
import { readAgentUiTasks } from '../../lib/agent-ui-tasks'
import type { CatalogModelCapabilities, CatalogModelOption } from '../../lib/ai-model'
import type { AiRemoteModelsInput } from '../../lib/ai-remote-models'
import { aiStore } from '../../lib/ai-store'
import { dislikeCloudResult } from '../../lib/cloud-device'
import { loadCloudModels } from '../../lib/cloud-models'
import { peekDesktopTaskQueueRef } from '../../lib/queue-ref'
import { settingsManager } from '../../settings'

/** Lazily load the Agent chat runner only when an Agent IPC call is invoked. */
const loadAgentChatRunner = () => import('../../lib/agent-chat-runner')

/** Lazily load the legacy prompt runner only when a legacy prompt IPC call is invoked. */
const loadAiPromptRunner = () => import('../../lib/ai-prompt-runner')

/** Conversations with messages, newest first. */
function listHistorySummaries(): AgentThreadSummary[] {
  return listAgentConversations()
}

class AiService extends IpcService {
  static readonly groupName = 'ai'

  /** Read live public task facts for a bounded set of Agent card IDs. */
  @IpcMethod()
  getAgentUiTasks(_context: IpcContext, ids: string[]) {
    return readAgentUiTasks(ids)
  }

  /** Consume the pending system notification click after the renderer mounts. */
  @IpcMethod()
  takeAgentNotificationTarget() {
    return takeAgentNotificationTarget()
  }

  /** Read credential-free model menu options shared with the extension. */
  @IpcMethod()
  async getAgentComposerOptions() {
    return await getAgentComposerOptions()
  }

  /** Apply a Composer model selection through the common Desktop settings service. */
  @IpcMethod()
  async selectAgentComposerModel(_context: IpcContext, value: string) {
    await selectAgentComposerModel(value)
  }

  /** Synchronize the next-message effort without altering a reply already running. */
  @IpcMethod()
  async setAgentThinkingLevel(
    _context: IpcContext,
    input: { threadId: string; level: AgentThinkingLevel }
  ): Promise<AgentThread> {
    return (await loadAgentChatRunner()).setAgentThinkingLevel(input.threadId, input.level)
  }

  /** Load supported thinking levels without exposing provider credentials. */
  @IpcMethod()
  async getAgentThinkingOptions() {
    return await (await loadAgentChatRunner()).getAgentThinkingOptions()
  }

  /** Load the persistent conversation for one video and agent. */
  @IpcMethod()
  async getAgentThread(
    _context: IpcContext,
    input: { downloadId: string; promptId: string; threadId?: string }
  ): Promise<AgentThread> {
    return (await loadAgentChatRunner()).openAgentThread(
      input.downloadId,
      input.promptId,
      input.threadId
    )
  }

  /** Start a blank Agent conversation in the workspace or on a library video. */
  @IpcMethod()
  async createAgentThread(
    _context: IpcContext,
    input: { downloadId: string }
  ): Promise<AgentThread> {
    return (await loadAgentChatRunner()).createAgentThread(input.downloadId)
  }

  /** Submit a follow-up or regenerate one reply without overwriting its branch. */
  @IpcMethod()
  async sendAgentMessage(_context: IpcContext, input: AgentChatInput): Promise<AgentThread> {
    return (await loadAgentChatRunner()).sendAgentMessage(input)
  }

  /** Resolve a pending management-tool approval from the activity rail. */
  @IpcMethod()
  async decideAgentTool(
    _context: IpcContext,
    input: { threadId: string; toolCallId: string; approved: boolean; remember: boolean }
  ): Promise<void> {
    ;(await loadAgentChatRunner()).decideAgentTool(input)
  }

  /** Import picked or pasted images before admitting a message. */
  @IpcMethod()
  async selectAgentImages(
    _context: IpcContext,
    threadId: string,
    files?: AgentImageUpload[]
  ): Promise<AgentThread> {
    return await (await loadAgentChatRunner()).selectAgentImages(threadId, files)
  }

  /** Remove only an attachment that has not been sent in a user message. */
  @IpcMethod()
  async removeAgentImage(
    _context: IpcContext,
    input: { threadId: string; imageId: string }
  ): Promise<AgentThread> {
    return await (await loadAgentChatRunner()).removeAgentImage(input.threadId, input.imageId)
  }

  /** Cancel only the selected conversation's model and media work. */
  @IpcMethod()
  async stopAgentRun(_context: IpcContext, threadId: string): Promise<AgentThread | null> {
    return await (await loadAgentChatRunner()).stopAgentRun(threadId)
  }

  /** Restore the conversation below the selected reply version. */
  @IpcMethod()
  async selectAgentBranch(
    _context: IpcContext,
    input: { threadId: string; messageId: string }
  ): Promise<AgentThread> {
    return (await loadAgentChatRunner()).selectAgentBranch(input.threadId, input.messageId)
  }

  /** Recover missed events and the current committed snapshot. */
  @IpcMethod()
  async getAgentEvents(_context: IpcContext, input: { threadId: string; after: number }) {
    return (await loadAgentChatRunner()).readAgentEvents(input.threadId, input.after)
  }

  /** List conversations with messages or selected image drafts. */
  @IpcMethod()
  listAgentHistory(_context: IpcContext): AgentThreadSummary[] {
    return listHistorySummaries()
  }

  /** List every conversation on one video, including unused blank chats. */
  @IpcMethod()
  listAgentThreads(_context: IpcContext, input: { downloadId: string }): AgentThreadSummary[] {
    return listAgentConversations(input.downloadId)
  }

  /** Rename a conversation tab without changing its messages. */
  @IpcMethod()
  async renameAgentThread(
    _context: IpcContext,
    input: { threadId: string; title: string }
  ): Promise<AgentThreadSummary[]> {
    ;(await loadAgentChatRunner()).renameAgentThread(input.threadId, input.title)
    return listHistorySummaries()
  }

  /** Delete one conversation without removing its source video. */
  @IpcMethod()
  async deleteAgentThread(_context: IpcContext, threadId: string): Promise<AgentThreadSummary[]> {
    await (await loadAgentChatRunner()).deleteAgentThread(threadId)
    return listHistorySummaries()
  }

  /** Export a selected attachment without accepting filesystem paths from the renderer. */
  @IpcMethod()
  async saveAgentArtifact(
    _context: IpcContext,
    input: { threadId: string; artifactId: string }
  ): Promise<boolean> {
    return await saveAgentArtifact(input.threadId, input.artifactId)
  }

  /**
   * Return configured providers, the active provider, and prompts. API keys are omitted.
   */
  @IpcMethod()
  getSnapshot(_context: IpcContext): AiSettingsSnapshot {
    return aiStore.getSnapshot()
  }

  /**
   * Return the built-in provider catalog for the settings grid.
   */
  @IpcMethod()
  listPresets(_context: IpcContext): AiProviderPreset[] {
    return [...AI_PROVIDER_PRESETS]
  }

  /**
   * Fill the provider dialog from the pi-ai catalog, or null when the model id is unknown.
   *
   * @param input Provider preset and model id from the dialog.
   */
  @IpcMethod()
  async lookupCatalogModel(
    _context: IpcContext,
    input: { presetId: AiProviderPresetId; modelId: string }
  ): Promise<CatalogModelCapabilities | null> {
    const { lookupCatalogModelCapabilities } = await import('../../lib/ai-model')
    return lookupCatalogModelCapabilities(input)
  }

  /**
   * List catalog models the provider dialog can pick or create from.
   *
   * @param presetId Built-in provider id from the dialog.
   */
  @IpcMethod()
  async listCatalogModels(
    _context: IpcContext,
    presetId: AiProviderPresetId
  ): Promise<CatalogModelOption[]> {
    const { listCatalogModelOptions } = await import('../../lib/ai-model')
    return listCatalogModelOptions(presetId)
  }

  /**
   * List models the typed (or saved) key can see on the provider host.
   *
   * @param input Dialog credentials, including an optional saved provider id.
   */
  @IpcMethod()
  async listRemoteModels(
    _context: IpcContext,
    input: AiRemoteModelsInput
  ): Promise<CatalogModelOption[]> {
    const { listRemoteProviderModels } = await import('../../lib/ai-remote-models')
    return await listRemoteProviderModels(input)
  }

  /**
   * Create or update a provider from the shared dialog.
   *
   * @param input Dialog values, including an optional API key.
   */
  @IpcMethod()
  upsertProvider(_context: IpcContext, input: AiProviderWriteInput): AiSettingsSnapshot {
    aiStore.upsertProvider(input)
    return aiStore.getSnapshot()
  }

  /**
   * Delete a configured provider.
   *
   * @param id Provider id.
   */
  @IpcMethod()
  deleteProvider(_context: IpcContext, id: string): AiSettingsSnapshot {
    return aiStore.deleteProvider(id)
  }

  /**
   * Enable the provider used for transcript prompts.
   *
   * @param id Provider id, or null to clear.
   */
  @IpcMethod()
  setActiveProvider(_context: IpcContext, id: string | null): AiSettingsSnapshot {
    return aiStore.setActiveProvider(id)
  }

  /** Advertise the current managed model catalog and server-owned billing rates. */
  @IpcMethod()
  async getCloudModels(_context: IpcContext) {
    return await loadCloudModels()
  }

  /** Validate the chosen managed model against Cloud before persisting the selection. */
  @IpcMethod()
  async setCloudModel(_context: IpcContext, id: string): Promise<AiSettingsSnapshot> {
    const catalog = await loadCloudModels()
    if (!catalog.models.some((model) => model.id === id)) {
      throw new Error('Cloud model is unavailable')
    }
    return aiStore.setCloudModel(id)
  }

  /**
   * Create or update a prompt.
   *
   * @param input Skill metadata and instructions.
   */
  @IpcMethod()
  upsertPrompt(_context: IpcContext, input: AiPromptWriteInput): AiPrompt {
    return aiStore.upsertPrompt(input)
  }

  /** Create a personal copy of an official skill, retaining its complete supporting resources. */
  @IpcMethod()
  customizeSkill(_context: IpcContext, name: string): AiPrompt {
    const skill = aiStore.getPrompt(name)
    if (!skill?.isPreset) {
      throw new Error('Unknown built-in skill')
    }
    return aiStore.upsertPrompt({
      previousName: name,
      name,
      description: skill.description,
      content: skill.content
    })
  }

  /** Import a portable SKILL.md as a new general skill, without overwriting existing names. */
  @IpcMethod()
  importSkillDocument(_context: IpcContext, document: string): AiPrompt {
    const skill = parseAgentSkill(document)
    if (aiStore.getPrompt(skill.name)) {
      throw new Error('A skill with this name already exists')
    }
    return aiStore.upsertPrompt({
      name: skill.name,
      description: skill.description,
      content: skill.body,
      frontmatter: skill.frontmatter
    })
  }

  /** Import a document or ZIP with the same validated, atomic directory installation. */
  @IpcMethod()
  async importSkillUpload(
    _context: IpcContext,
    input: { name: string; bytes: Uint8Array }
  ): Promise<AiPrompt> {
    const { readSkillUpload } = await import('../../lib/agent-skill-install')
    return aiStore.installSkill(readSkillUpload(input.name, input.bytes))
  }

  /** Find selectable skills in a public GitHub repository at a fixed commit. */
  @IpcMethod()
  async inspectGitHubSkills(_context: IpcContext, url: string): Promise<GitHubSkillSource> {
    const { inspectGitHubSkills } = await import('../../lib/agent-skill-install')
    return await inspectGitHubSkills(url)
  }

  /** Install one selected GitHub skill with its scripts, references and assets. */
  @IpcMethod()
  async importGitHubSkill(_context: IpcContext, input: GitHubSkillInstallInput): Promise<AiPrompt> {
    const { readGitHubSkill } = await import('../../lib/agent-skill-install')
    return aiStore.installSkill(await readGitHubSkill(input))
  }

  /** Change transcript auto-run without modifying skill availability or on-disk instructions. */
  @IpcMethod()
  setSkillAutoRun(
    _context: IpcContext,
    input: { name: string; autoRun: boolean }
  ): AiSettingsSnapshot {
    return aiStore.setSkillAutoRun(input.name, input.autoRun)
  }

  /** Change only whether a skill has a shortcut in the transcript sidebar. */
  @IpcMethod()
  setSkillTranscriptVisibility(
    _context: IpcContext,
    input: { name: string; showInTranscript: boolean }
  ): AiSettingsSnapshot {
    return aiStore.setSkillTranscriptVisibility(input.name, input.showInTranscript)
  }

  /** Export the selected document independently of transcript auto-run. */
  @IpcMethod()
  exportSkillDocument(_context: IpcContext, id: string): string {
    return aiStore.exportSkillDocument(id)
  }

  /** Reveal only a registered skill folder or the managed skill library. */
  @IpcMethod()
  async openSkillDirectory(_context: IpcContext, id?: string): Promise<void> {
    if (id && aiStore.getPrompt(id)?.isPreset) {
      throw new Error('Built-in skills are read-only; create a custom copy first')
    }
    const error = await shell.openPath(aiStore.getSkillDirectory(id))
    if (error) {
      throw new Error(error)
    }
  }

  /**
   * Delete a prompt.
   *
   * @param id Prompt id.
   */
  @IpcMethod()
  deletePrompt(_context: IpcContext, id: string): AiSettingsSnapshot {
    return aiStore.deletePrompt(id)
  }

  /**
   * Re-insert any missing built-in prompts.
   */
  @IpcMethod()
  restoreDefaultPrompts(_context: IpcContext): AiSettingsSnapshot {
    return aiStore.restoreDefaultPrompts()
  }

  /**
   * Start a prompt run in the main process. Returns immediately; tokens arrive on `ai:prompt-run`.
   *
   * @param input Transcript text plus ids.
   */
  /** Record feedback for a result actually delivered by Cloud. */
  @IpcMethod()
  async dislikePrompt(_context: IpcContext, resultId: string): Promise<void> {
    await dislikeCloudResult(resultId)
  }

  @IpcMethod()
  async startPrompt(_context: IpcContext, input: AiPromptRunInput): Promise<AiPromptRunSnapshot> {
    const queue = peekDesktopTaskQueueRef()
    if (!queue?.get(input.downloadId) || queue.isRemoving(input.downloadId)) {
      throw new Error('Video no longer exists')
    }
    return (await loadAiPromptRunner()).startPromptRun({
      ...input,
      uiLanguage: input.uiLanguage || String(settingsManager.get('language') ?? 'en')
    })
  }

  /**
   * Abort an in-flight prompt. Leaving the transcript page does not abort it.
   *
   * @param input Download and prompt ids.
   */
  @IpcMethod()
  async stopPrompt(
    _context: IpcContext,
    input: { downloadId: string; promptId: string }
  ): Promise<AiPromptRunSnapshot> {
    return (await loadAiPromptRunner()).stopPromptRun(input.downloadId, input.promptId)
  }

  /**
   * Restore a run after the renderer remounts.
   *
   * @param input Download and prompt ids.
   */
  @IpcMethod()
  async getPromptRun(
    _context: IpcContext,
    input: { downloadId: string; promptId: string }
  ): Promise<AiPromptRunSnapshot> {
    return (await loadAiPromptRunner()).getPromptRunSnapshot(input.downloadId, input.promptId)
  }

  /**
   * Send a short ping with the dialog values so the user can check the model.
   *
   * @param input Dialog values, including an optional API key.
   */
  @IpcMethod()
  async testProvider(
    _context: IpcContext,
    input: AiProviderWriteInput
  ): Promise<AiProviderTestResult> {
    const { testProviderConnection } = await import('../../lib/ai-provider-test')
    return testProviderConnection(input)
  }
}

export { AiService }

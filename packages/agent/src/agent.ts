import { DEFAULT_CONTEXT_WINDOW, resolveContextWindow } from '@december/providers'
import { replaceToolImages, TOOL_IMAGE_MARKER } from '@december/shared'
import {
    DeferredToolRegistry,
    type DeferredToolMetadata,
    type McpClientManager,
    type McpServerConfig,
} from '@december/tools'

import { ConversationManager, type CompactResult } from './conversation-manager'
import { generatePromptSuggestion } from './prompt-suggestion'
import {
    deriveTitleFromPrompt,
    generateSessionTitle,
    normalizeSessionTitle,
    type SessionTitleSource,
} from './session-title'
import { createAgentTracer } from './telemetry/tracer.factory'
import { toUsageEvent, UsageSink } from './usage-sink'
import { CREDITS_COMPACT_RATIO } from './utils/compaction'
import { cachedSummaryRequest } from './utils/model-request'
import { hasInternet } from './utils/network-wait'
import { RepeatGuard } from './utils/repeat-guard'

import type { SessionRepository } from './harness/session-repository'
import type { PlatformAdapter } from './platform-adapter'
import type { AgentTracer } from './telemetry/tracer.types'
import type { FileGuard } from './utils/file-guard'
import type { LLMProvider } from '@december/providers'
import type { AgentMessage, Message, Tool, AgentHooks } from '@december/shared'
import type { SnapshotFileChange, SnapshotRecord } from '@december/tools'

export interface AgentConfig {
    sessionId?: string
    userId?: string
    runtime?: 'cloud' | 'cli'
    systemPrompt?: string
    tools: Tool[]
    deferredTools?: Tool[]
    deferredRegistry?: DeferredToolRegistry
    mcpClientManager?: McpClientManager
    llm: LLMProvider
    operations: PlatformAdapter
    modelOptions?: Record<string, any>
    sessionRepository?: SessionRepository
    hooks?: AgentHooks
    convertToLlm?: (messages: AgentMessage[]) => Message[]
    thinkingLevel?: 'fast' | 'deep' | 'off' | string
    steeringMode?: 'all' | 'one-at-a-time'
    followUpMode?: 'all' | 'one-at-a-time'
    workspaceDir?: string
    tracer?: AgentTracer
    depth?: number
    maxDepth?: number
}

class PendingMessageQueue {
    private queue: AgentMessage[] = []
    public mode: 'all' | 'one-at-a-time'

    constructor(mode: 'all' | 'one-at-a-time') {
        this.mode = mode
    }

    push(msg: AgentMessage) {
        this.queue.push(msg)
    }

    get length() {
        return this.queue.length
    }

    drain(): AgentMessage[] {
        if (this.mode === 'all') {
            const drained = this.queue.slice()
            this.queue = []
            return drained
        }
        if (this.queue.length > 0) {
            return [this.queue.shift()!]
        }
        return []
    }

    /** True when a queued message matches */
    some(match: (msg: AgentMessage) => boolean): boolean {
        return this.queue.some(match)
    }

    /** Removes and returns every queued message that matches, in order; the rest stay queued */
    take(match: (msg: AgentMessage) => boolean): AgentMessage[] {
        const taken = this.queue.filter(match)
        this.queue = this.queue.filter((msg) => !match(msg))
        return taken
    }
}

export function sanitizeSessionId(rawName: string): string {
    const cleaned = rawName
        .trim()
        .replace(/[\\/:\*\?"<>\|]/g, '-')
        .replace(/\.+/g, '-')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
    return cleaned || `session-${Date.now()}`
}

/** the result of a tool call that never ran (the run was stopped first) */
export const TOOL_NOT_RUN_TEXT =
    'This tool call did not run: the run was stopped before it started.'

/**
 * Gives a result to each tool call that has none. A session that was stopped in the middle
 * of a step (before this was fixed in the loop) holds such calls, and a provider refuses a
 * request with a tool call that has no result. The same history gives the same output, so
 * the provider's prompt cache still matches.
 */
export function withMissingToolResults(messages: Message[]): Message[] {
    const answered = new Set<string>()
    let hasCalls = false
    for (const message of messages) {
        if (message.role === 'tool' && message.toolCallId) answered.add(message.toolCallId)
        if (message.role === 'assistant' && message.toolCalls?.length) hasCalls = true
    }
    if (!hasCalls) return messages

    const out: Message[] = []
    for (let i = 0; i < messages.length; i++) {
        const message = messages[i]!
        out.push(message)
        if (message.role !== 'assistant' || !message.toolCalls?.length) continue
        const missing = message.toolCalls.filter((call) => !answered.has(call.id))
        if (missing.length === 0) continue
        // after the results this message does have, which follow it directly
        while (i + 1 < messages.length && messages[i + 1]!.role === 'tool') {
            out.push(messages[++i]!)
        }
        for (const call of missing) {
            out.push({
                role: 'tool',
                content: TOOL_NOT_RUN_TEXT,
                toolCallId: call.id,
                toolName: call.name,
                isError: true,
            })
        }
    }
    return out
}

/** runs the given functions one after another */
const oneAtATime = () => {
    let last: Promise<unknown> = Promise.resolve()
    return <T>(ask: () => Promise<T>): Promise<T> => {
        const next = last.then(ask, ask)
        last = next
        return next
    }
}

export class Agent {
    public conversation: ConversationManager
    public tools: Map<string, Tool> = new Map()
    public systemPrompt: string
    public llm: LLMProvider
    public sessionId: string
    public sessionTitle?: string
    public sessionTitleSource?: SessionTitleSource
    public sessionRepository?: SessionRepository
    public hooks?: AgentHooks
    public operations: PlatformAdapter
    public env: Map<string, string>
    public modelOptions?: Record<string, any>
    public thinkingLevel?: 'fast' | 'deep' | 'off' | string
    public steeringQueue: PendingMessageQueue
    public followUpQueue: PendingMessageQueue
    public activeAbortController?: AbortController
    /**
     * #622: the current agent step of a run. `model` while the model answers (the step's
     * controller can stop it), `tools` while tools run, `idle` between steps and runs.
     */
    public stepPhase: 'idle' | 'model' | 'tools' = 'idle'
    public stepAbortController?: AbortController
    public convertToLlm: (messages: AgentMessage[]) => Message[]
    public workspaceDir?: string
    public tracer: AgentTracer
    public deferredRegistry: DeferredToolRegistry
    public mcpClientManager?: McpClientManager
    public depth: number
    public maxDepth: number
    /** The workspace snapshot of the running turn; tools that can change files wait for it */
    public pendingSnapshot?: Promise<void>
    /** bash commands that only read run at the same time */
    public parallelReads = false
    /** #700: stops a call that would undo what someone else did; the terminal sets it */
    public fileGuard?: FileGuard
    /** #678: tells the model when it opens one file again and again with no change */
    public readonly repeatGuard = new RepeatGuard()
    /** the running turn may only read (/plan, ask mode) */
    public isReadOnlyRun = false
    /** permission questions are asked one at a time, also when reads run together */
    public askPermission = oneAtATime()
    /**
     * #695: how long a model call waits for a lost connection to come back. Short by default,
     * because a cloud run pays for its machine while it waits; the terminal waits longer
     */
    public networkWaitMs = 2 * 60_000
    /** the model said that it works, with nothing to show: a long silent thought (#705) */
    public onModelAlive?: () => void
    /** how long the provider keeps this conversation in its prompt cache; 5 minutes when unset */
    public promptCacheTtl?: '1h'
    /**
     * When the last request that the prompt cache holds began, and what it was sent with.
     * The cloud sets the time of the run before; no key then, as it is not known
     */
    public promptCache?: { at: number; key?: string }
    /** the share of the window the host compacts at; unset: 80%, or the share for credits */
    public compactAtRatio?: number
    /** whether this computer has internet, asked when a model call loses its connection */
    public hasInternet = hasInternet
    private titleUpgradeAttempted = new Set<string>()
    /** usage of subagents and compaction: the run that is on sends it with its events */
    public readonly usage = new UsageSink()
    /** where the host reads a model's context window (the cli adds the provider's own list) */
    private contextWindowSource?: (model: string) => number | undefined
    /** Saves run one after another, so a background save never overlaps the next one */
    private saveChain: Promise<void> = Promise.resolve()

    constructor(config: AgentConfig) {
        this.depth = config.depth ?? 0
        this.maxDepth = config.maxDepth ?? 5
        this.llm = config.llm
        this.systemPrompt = config.systemPrompt || 'You are a helpful coding agent.'
        this.sessionId = config.sessionId || 'default'
        this.sessionRepository = config.sessionRepository
        this.hooks = config.hooks
        this.operations = config.operations
        this.env = new Map<string, string>()
        this.modelOptions = config.modelOptions
        // no level set stays unset: the loop then uses the default of the model (medium
        // where the model has levels). A fixed 'fast' here made every such session run low
        this.thinkingLevel = config.thinkingLevel
        this.convertToLlm = config.convertToLlm || this.defaultConvertToLlm
        this.steeringQueue = new PendingMessageQueue(config.steeringMode || 'all')
        this.followUpQueue = new PendingMessageQueue(config.followUpMode || 'all')
        this.workspaceDir = config.workspaceDir
        this.conversation = new ConversationManager([], {
            workspaceRoot: config.workspaceDir,
        })
        this.systemPrompt = this.conversation.initSession({
            workspaceRoot: config.workspaceDir,
            systemPrompt: this.systemPrompt,
        })
        this.deferredRegistry = config.deferredRegistry || new DeferredToolRegistry()
        this.mcpClientManager = config.mcpClientManager
        if (this.mcpClientManager) {
            this.mcpClientManager.setRegistry(this.deferredRegistry)
        }
        this.tracer =
            config.tracer ||
            createAgentTracer({
                runtime: config.runtime || 'cli',
                sessionId: this.sessionId,
                userId: config.userId,
                workspaceDir: config.workspaceDir,
            })

        for (const tool of config.tools) {
            this.tools.set(tool.name, tool)
        }

        if (config.deferredTools) {
            for (const tool of config.deferredTools) {
                this.deferredRegistry.register(tool)
            }
        }

        if (this.conversation.messages.length === 0) {
            this.conversation.addMessage({
                role: 'system',
                content: this.systemPrompt,
            })
        }
    }

    get messages(): AgentMessage[] {
        return this.conversation.messages
    }

    set messages(msgs: AgentMessage[]) {
        this.conversation.messages = msgs
    }

    private defaultConvertToLlm(messages: AgentMessage[]): Message[] {
        // The model gets every tool result as it was saved. Nothing is rewritten here: a
        // result that changed between two requests would break the provider's prompt cache
        // and make the model read the same file again. Each tool sets the size of its
        // result once, when it runs; old results are cleared only when the context is
        // nearly full (pruneToolResults) and summed up after that (compaction).
        const filtered = messages.filter((m) => !m.isUI)

        // Merge adjacent user messages to preserve alternating dialogue format and prevent provider errors
        const merged: Message[] = []
        for (let i = 0; i < filtered.length; i++) {
            const msg = filtered[i]!
            let role = msg.role
            // #622: the model reads that its answer was cut off, not that it ended there
            const content = msg.interrupted
                ? `${msg.content}\n\n[interrupted: the user sent a message before this answer was done]`
                : msg.content

            // Prevent illegal mid-conversation system roles for providers like Anthropic
            if (role === 'system' && i > 0 && content.includes('[COMPACTED HISTORY SUMMARY]')) {
                role = 'user'
            }

            const prev = merged[merged.length - 1]
            if (
                prev &&
                prev.role === 'user' &&
                role === 'user' &&
                !prev.toolCalls &&
                !msg.toolCalls
            ) {
                prev.content = `${prev.content}\n\n${content}`
            } else {
                merged.push({ ...msg, role, content })
            }
        }
        return withMissingToolResults(merged)
    }

    public steer(message: AgentMessage) {
        this.steeringQueue.push(message)
    }

    /**
     * Removes the prompts the user steered that are not in the conversation yet (#621).
     * Task notifications stay queued for the next turn.
     */
    public takeUserSteers(): AgentMessage[] {
        return this.steeringQueue.take((msg) => msg.source === 'user')
    }

    /**
     * #622 send now: stops the model's answer so the next step adds the steered prompts at
     * once. The turn goes on. A running tool is not stopped (a file edit or a git command
     * stopped partway can leave the repo broken): the prompts go in when it ends.
     * Returns `idle` when no answer streams or no prompt the user steered waits.
     */
    public interruptStep(): 'interrupted' | 'tool-running' | 'idle' {
        if (!this.steeringQueue.some((msg) => msg.source === 'user')) return 'idle'
        if (this.stepPhase === 'tools') return 'tool-running'
        if (this.stepPhase !== 'model' || !this.stepAbortController) return 'idle'
        if (this.stepAbortController.signal.aborted) return 'interrupted'
        this.stepAbortController.abort()
        return 'interrupted'
    }

    public followUp(message: AgentMessage) {
        this.followUpQueue.push(message)
    }

    public registerTool(tool: Tool): void {
        this.tools.set(tool.name, tool)
    }

    public unregisterTool(toolName: string): void {
        this.tools.delete(toolName)
    }

    private getMcpServerPrefix(serverName: string): string {
        const cleanServer = serverName.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '')
        return `mcp_${cleanServer}_`
    }

    public unregisterMcpServerTools(serverName: string): void {
        const prefix = this.getMcpServerPrefix(serverName)
        for (const name of Array.from(this.tools.keys())) {
            if (name.startsWith(prefix)) {
                this.tools.delete(name)
            }
        }
        for (const tool of this.deferredRegistry.getAll()) {
            if (tool.name.startsWith(prefix)) {
                this.deferredRegistry.unregister(tool.name)
            }
        }
    }

    public registerMcpServerTools(serverName: string): void {
        if (!this.mcpClientManager) return
        const prefix = this.getMcpServerPrefix(serverName)
        for (const tool of this.mcpClientManager.getEagerTools()) {
            if (tool.name.startsWith(prefix)) {
                this.registerTool(tool)
            }
        }
    }

    public registerDeferredTool(tool: Tool, metadata?: DeferredToolMetadata): void {
        this.deferredRegistry.register(tool, metadata)
    }

    private onToolActivated?: (tool: Tool) => void

    public setOnToolActivated(cb: (tool: Tool) => void): void {
        this.onToolActivated = cb
    }

    public getTools(): Tool[] {
        return Array.from(this.tools.values())
    }

    public setSystemPrompt(prompt: string): void {
        this.systemPrompt = prompt
        if (
            this.conversation.messages.length > 0 &&
            this.conversation.messages[0]?.role === 'system'
        ) {
            this.conversation.messages[0].content = prompt
        }
    }

    public updateModel(model: string, thinkingLevel?: string): void {
        this.modelOptions = {
            ...this.modelOptions,
            model,
            ...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
        }
        if (thinkingLevel !== undefined) {
            this.thinkingLevel = thinkingLevel as any
        }
    }

    public activateDeferredTool(toolName: string): boolean {
        const tool = this.deferredRegistry.get(toolName)
        if (tool) {
            this.tools.set(tool.name, tool)
            this.onToolActivated?.(tool)
            return true
        }
        return false
    }

    public abort() {
        if (this.activeAbortController) {
            this.activeAbortController.abort()
        }
    }

    public setLLM(llm: LLMProvider) {
        this.llm = llm
    }

    public addMessage(message: AgentMessage) {
        this.conversation.addMessage(message)
    }

    public saveContext(): Promise<void> {
        const repository = this.sessionRepository
        if (!repository) return Promise.resolve()
        const sessionId = this.sessionId
        const messages = this.messages
        // the saved history keeps text only: a screenshot becomes a marker, not base64. a
        // repository that stores the pictures itself gets them (a copy: a cut may come first)
        const saved = repository.keepsImages
            ? [...messages]
            : replaceToolImages(messages, TOOL_IMAGE_MARKER)
        const run = this.saveChain.then(() => repository.saveContext(sessionId, saved))
        this.saveChain = run.catch(() => {
            // Intentionally swallowed: the caller of this save gets the error from `run`
        })
        return run
    }

    public async loadContext(sessionId?: string) {
        if (sessionId) this.sessionId = sessionId
        if (this.sessionRepository) {
            const loaded = await this.sessionRepository.loadContext(this.sessionId)
            if (loaded.length > 0) {
                this.messages = loaded
                // The saved system message is the prompt of the day the session started.
                // Today's prompt takes its place: the date, the rules and the environment
                // block change, and a first message that differs from the current prompt
                // went to the model a second time, as a message of the user.
                const first = loaded[0]
                if (
                    this.systemPrompt &&
                    first?.role === 'system' &&
                    !first.content.includes('[COMPACTED HISTORY SUMMARY]')
                ) {
                    first.content = this.systemPrompt
                }
            }
        }
        await this.loadSessionTitle()
    }

    /** Sets where the host reads a model's context window, e.g. the provider's live model list. */
    public setContextWindowSource(source?: (model: string) => number | undefined) {
        this.contextWindowSource = source
    }

    /**
     * The context window of the current model, which compaction works against: the host's
     * source, else the shared resolver (catalog, models.dev, name), else 500k.
     */
    public getContextWindow(): number {
        const model = typeof this.modelOptions?.model === 'string' ? this.modelOptions.model : ''
        if (!model) return DEFAULT_CONTEXT_WINDOW
        return (
            this.contextWindowSource?.(model) ??
            resolveContextWindow({ model, provider: this.llm?.id }) ??
            DEFAULT_CONTEXT_WINDOW
        )
    }

    /** December credits pay for each token read again, so they summarize a long chat earlier */
    public getCompactAtRatio(): number | undefined {
        return (
            this.compactAtRatio ?? (this.llm?.id === 'december' ? CREDITS_COMPACT_RATIO : undefined)
        )
    }

    /**
     * Compacts the conversation now (/compact), without waiting for the context threshold.
     * `focus` is added to the summary instructions. The result is saved to the session.
     */
    public async compact(options?: {
        focus?: string
        onStatus?: (status: string) => void
    }): Promise<CompactResult> {
        // abort() (esc in the tui) cancels the summary request
        const abortController = new AbortController()
        this.activeAbortController = abortController
        try {
            const result = await this.conversation.compactIfNeeded(
                this.llm,
                this.getContextWindow(),
                this.modelOptions,
                abortController.signal,
                {
                    force: true,
                    focus: options?.focus,
                    cachedRequest: cachedSummaryRequest(this),
                    onStatus: options?.onStatus,
                    onUsage: (chunk) =>
                        this.usage.report(
                            toUsageEvent({
                                chunk,
                                model: (this.modelOptions as any)?.model,
                                kind: 'compaction',
                            })
                        ),
                }
            )
            if (result.compacted || result.pruned) await this.saveContext()
            return result
        } finally {
            if (this.activeAbortController === abortController) {
                this.activeAbortController = undefined
            }
        }
    }

    public async clearContext() {
        if (this.messages.length > 0) {
            this.messages = [this.messages[0]!]
            await this.saveContext()
        }
    }

    /** makes a new internal session id that differs from the current one and any saved one */
    private async createSessionId(): Promise<string> {
        const base = `session-${Date.now()}`
        let id = base
        let counter = 1
        while (id === this.sessionId || (await this.sessionRepository?.hasSession?.(id))) {
            id = `${base}-${counter++}`
        }
        return id
    }

    public async newContext() {
        this.sessionId = await this.createSessionId()
        this.sessionTitle = undefined
        this.sessionTitleSource = undefined
        if (this.messages.length > 0) {
            this.messages = [this.messages[0]!]
        }
        await this.saveContext()
    }

    /**
     * copies the conversation into a new session. the new session always gets a
     * fresh internal id; `title` (from `/fork <title>`) becomes its display name.
     * without a title, the fork reuses the parent title with a "(fork)" suffix.
     */
    public async forkContext(title?: string) {
        const targetId = await this.createSessionId()
        const parentTitle = this.sessionTitle
        const parentSource = this.sessionTitleSource
        this.sessionId = targetId
        this.sessionTitle = undefined
        this.sessionTitleSource = undefined
        await this.saveContext()

        const requested = normalizeSessionTitle(title || '')
        if (requested) {
            await this.setSessionTitle(requested, 'manual')
        } else if (parentTitle) {
            await this.setSessionTitle(
                normalizeSessionTitle(`${parentTitle} (fork)`),
                parentSource === 'manual' ? 'manual' : 'auto'
            )
        }
        return this.sessionId
    }

    public async loadSessionTitle() {
        const meta = await this.sessionRepository?.getSessionMeta?.(this.sessionId).catch(() => {
            // Intentionally swallowed: a missing meta file means no title
            return null
        })
        this.sessionTitle = meta?.title || undefined
        this.sessionTitleSource = meta?.title ? meta.titleSource || 'manual' : undefined
    }

    /** sets and saves the display title of the current session. the session id does not change. */
    public async setSessionTitle(title: string, source: SessionTitleSource = 'manual') {
        const clean = normalizeSessionTitle(title)
        if (!clean) return
        this.sessionTitle = clean
        this.sessionTitleSource = source
        await this.sessionRepository?.setSessionMeta?.(this.sessionId, {
            title: clean,
            titleSource: source,
        })
    }

    /** gives an untitled session an instant title cut from the prompt. */
    public async ensurePromptTitle(prompt: string) {
        if (this.sessionTitle) return
        const title = deriveTitleFromPrompt(prompt)
        if (title) await this.setSessionTitle(title, 'prompt')
    }

    /** asks the model for a short title of the current conversation. empty string on failure. */
    public async generateSessionTitle(signal?: AbortSignal): Promise<string> {
        return generateSessionTitle({
            llm: this.llm,
            messages: this.messages,
            modelOptions: this.modelOptions,
            signal,
        })
    }

    /** A1-A: a grey guess of the next prompt, or an empty string when the turn has none */
    public async generatePromptSuggestion(signal?: AbortSignal): Promise<string> {
        return generatePromptSuggestion({
            llm: this.llm,
            messages: this.messages,
            modelOptions: this.modelOptions,
            signal,
        })
    }

    /**
     * upgrades a prompt-derived title to a model-written one. it runs at most once
     * per session, never replaces a manual title, and writes to the session that
     * was active when it started (the user may run /new while it is in flight).
     */
    public async upgradeAutoTitle(): Promise<string | undefined> {
        if (this.sessionTitleSource === 'auto' || this.sessionTitleSource === 'manual') return
        const sessionId = this.sessionId
        if (this.titleUpgradeAttempted.has(sessionId)) return
        this.titleUpgradeAttempted.add(sessionId)

        const title = await this.generateSessionTitle()
        if (!title) return

        const current = await this.sessionRepository?.getSessionMeta?.(sessionId).catch(() => {
            // Intentionally swallowed: treat as untitled
            return null
        })
        if (current?.titleSource === 'manual' || current?.titleSource === 'auto') return

        await this.sessionRepository?.setSessionMeta?.(sessionId, {
            title,
            titleSource: 'auto',
        })
        if (this.sessionId === sessionId) {
            this.sessionTitle = title
            this.sessionTitleSource = 'auto'
        }
        return title
    }

    public async initMcpServers(
        configs?: Record<string, McpServerConfig>,
        /** a cloud run passes the guarded fetch for its url servers */
        options?: { remoteFetch?: (url: string | URL, init?: RequestInit) => Promise<Response> }
    ): Promise<void> {
        const { loadMcpConfig, McpClientManager, createReadMcpResourceTool } =
            await import('@december/tools')
        const finalConfigs = configs || (await loadMcpConfig({ workspaceDir: this.workspaceDir }))
        if (Object.keys(finalConfigs).length === 0) return

        if (!this.mcpClientManager) {
            this.mcpClientManager = new McpClientManager({
                registry: this.deferredRegistry,
                workspaceDir: this.workspaceDir,
                ...(options?.remoteFetch ? { remoteFetch: options.remoteFetch } : {}),
            })
        }
        await this.mcpClientManager.connectAll(finalConfigs)

        // Register eager tools directly for immediate turn-1 availability
        for (const eagerTool of this.mcpClientManager.getEagerTools()) {
            this.registerTool(eagerTool)
        }

        // Register resource reading tool so agent can read MCP resources
        this.registerTool(createReadMcpResourceTool(this.mcpClientManager))
    }

    /**
     * Snapshots that can still be rewound in this conversation, newest first.
     * A snapshot qualifies only while the user message that started its turn is
     * still in the conversation (not removed by /clear, a new session, or compaction).
     * turnIndex is renumbered to match the turn's position in the current conversation.
     */
    public async getRewindableSnapshots(): Promise<SnapshotRecord[]> {
        const { getSnapshotManager } = await import('@december/tools')
        const snapshotManager = getSnapshotManager(this.workspaceDir)
        await snapshotManager.init()

        const turnByMessageId = new Map<string, number>()
        let turn = 0
        for (const msg of this.messages) {
            if (msg.role === 'user' && !msg.isUI) {
                turn++
                if (msg.id) turnByMessageId.set(msg.id, turn)
            }
        }

        return snapshotManager
            .getSnapshots()
            .filter((r) => r.messageId && turnByMessageId.has(r.messageId))
            .map((r) => ({ ...r, turnIndex: turnByMessageId.get(r.messageId!)! }))
            .sort((a, b) => b.turnIndex - a.turnIndex)
    }

    /**
     * Files changed since this session's first turn began, compared with the workspace now.
     * Null when the session has no snapshot yet (no turn has run, or every turn was rewound).
     */
    public async getSessionChanges(): Promise<SnapshotFileChange[] | null> {
        // A running turn records its snapshot first; wait so its first turn counts
        await this.pendingSnapshot
        const { getSnapshotManager } = await import('@december/tools')
        const snapshotManager = getSnapshotManager(this.workspaceDir)
        await snapshotManager.init()
        const first = snapshotManager.getFirstSnapshotForSession(this.sessionId)
        if (!first) return null
        return snapshotManager.diffSinceSnapshot(first.commitHash)
    }

    /** Restores files and conversation to the state before the snapshot's turn. */
    public async rollbackToSnapshot(snapshotId: string) {
        const { getSnapshotManager } = await import('@december/tools')
        const snapshotManager = getSnapshotManager(this.workspaceDir)
        await snapshotManager.init()

        const record = snapshotManager.getSnapshotById(snapshotId)
        if (!record) {
            throw new Error('Checkpoint not found.')
        }
        const inConversation =
            record.messageId !== undefined && this.messages.some((m) => m.id === record.messageId)
        if (!inConversation) {
            throw new Error('This turn is no longer in the conversation. Nothing was changed.')
        }

        const result = await snapshotManager.rollbackToSnapshot(snapshotId)
        this.fileGuard?.reset()
        this.conversation.truncateBeforeMessage(record.messageId!)
        await this.saveContext().catch(() => {
            // Intentionally swallowed: save context error
        })
        return result
    }
}

import type { ReviewPayload } from '@/features/chat/lib/review'
import type { SentWith } from '@/features/chat/lib/sentWith'
import type { SetupStep } from '@/features/chat/lib/setupSteps'
import type { PromptInputSubmitOptions } from '@/features/home/types'
import type { ReactNode } from 'react'

export type MessageBlock =
    | {
          type: 'thinking'
          content: string
          isStreaming?: boolean
          /** when this tab saw the thought start and how long it ran (not saved: older thoughts have neither) */
          startedAt?: number
          durationMs?: number
      }
    | { type: 'compaction'; summary: string }
    | { type: 'interrupt' }
    /** ST1-B: the run used all its steps before the task was done; the chat offers Continue */
    | { type: 'step_limit'; limit?: number }
    /** a SYSTEM row of the session: "You put notes.pdf on the Desktop", "You restarted Chrome" */
    | { type: 'notice'; kind: string; text: string; path?: string; minutes?: number }
    | {
          type: 'command'
          toolCallId: string
          toolName: string
          toolInput?: any
          status: 'running' | 'success' | 'error'
          output?: string
          /** ask_question with no answer while the run could wait (ST6-B): the card stays open */
          parked?: boolean
      }
    | {
          type: 'file_change'
          filePath: string
          action: 'created' | 'modified' | 'deleted'
          diff?: string
      }
    | { type: 'text'; content: string; color?: string }
    | { type: 'status'; label: string; success: boolean }
    | {
          type: 'error'
          error: string
          action?: 'switch_to_credits'
          /** what the worker said besides the text: the card's words come from these */
          code?: string
          provider?: string
          providerName?: string
          keyFailure?: string
      }

export interface Message {
    id: string
    role: 'user' | 'assistant' | 'system'
    content: string
    blocks?: MessageBlock[]
    thoughts?: string
    plan?: string
    summary?: string
    type?: 'text' | 'code_preview'
    code?: string
    status?: 'thinking' | 'building' | 'done' | 'error'
    statusMessage?: string
    /** when the status message came, for the countdown of a retry */
    statusSetAt?: number
    /** the start of a cloud run: computer, clone, branch (S3). live only, never saved */
    setupSteps?: SetupStep[]
    /**
     * when the agent of a run this tab streams started (its first turn): null while its
     * computer still starts. live only, never saved
     */
    agentStartedAt?: number | null
    /** the last time the model said that it works, with nothing to show. live only */
    modelAliveAt?: number
    /** an answer this tab made for a run it streams (not read from the server) */
    local?: boolean
    /** S2-A: the number of the last run event a saved reply holds */
    streamSeq?: number
    tokensUsed?: number
    creditsUsed?: number
    modelName?: string
    appliedFiles?: string[]
    /** the files the user sent with this message (#634) */
    attachments?: MessageAttachment[]
    /** line comments sent from the Changes tab with this message */
    review?: ReviewPayload
    /** what else went with this message of the user, for "Try again" (#716) */
    sentWith?: SentWith
    /** when the server saved the message first and last: a turn's time is the reply's last save less the prompt's first */
    createdAt?: string
    updatedAt?: string
}

export interface MessageAttachment {
    id?: string
    name: string
}

/** a message of the user in the chat */
export interface ChatMessageProps {
    role?: 'user'
    content: string
    attachments?: MessageAttachment[]
    review?: ReviewPayload
    /** sent from this tab just now: the bubble rises from the box */
    rise?: boolean
    /** when the message was sent, for the time under it (HV2-B) */
    createdAt?: string
}

export interface ChatPromptInputProps {
    value: string
    onChange: (value: string) => void
    /**
     * the options are what the box shows: speed, plan first and the picked skills. the text
     * is the prompt to send: "/plan <goal>" sends only the goal
     */
    onSubmit: (options?: PromptInputSubmitOptions, text?: string) => void
    isApplyingEdit: boolean
    isAuthenticated?: boolean
    onOpenAuth?: () => void
}

export interface ChatSidebarProps {
    /** one grey line over the prompt box (low credits) */
    notice?: ReactNode
    /**
     * R1-A: the plan stays over the box after the run when no step is done yet (a free
     * plan session), in place of the notice
     */
    keepPlan?: boolean
    messages: Message[]
    onPromptSubmit: (prompt: string, options?: PromptInputSubmitOptions) => void
    onBack: () => void
    isGenerating: boolean
    /** the box text when a parent holds it (tests); left out, the box uses useChatDraft */
    editPrompt?: string
    setEditPrompt?: (value: string) => void
    handleApplyEdit?: () => void
    isApplyingEdit: boolean
    isCollapsed: boolean
    onClose?: () => void
    mode?: 'sidebar' | 'mobile'
    projectName?: string | null
    generatedFiles?: Record<string, any>
    projectType?: 'generated' | 'github' | 'zip'
    onTriggerSimulation?: (type: 'generated' | 'github' | 'zip') => void
    onOpenFile?: (path: string) => void
    isAuthenticated?: boolean
    onOpenAuth?: () => void
    projectId?: string | null
    customWidth?: number
    isDragging?: boolean
    isPreviewCollapsed?: boolean
    /** the bar on top of the desktop chat column: title, tag and the ⋯ menu */
    header?: ReactNode
    onTogglePreview?: () => void
    activeVersionId?: string | null
    sessionTag?: string | null
}

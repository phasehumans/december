import React from 'react'

import { WorkspaceEmptyState, underSubBarClass } from './WorkspaceEmptyState'

import type { Message } from '@/features/chat/types'

import { useAppStore } from '@/app/store'
import {
    classifyTool,
    commandTextOf,
    parseToolInput,
    type CommandBlock,
} from '@/features/chat/lib/toolSteps'
import { foldOutput } from '@/features/preview/lib/terminalHelpers'
import { cn } from '@/shared/lib/utils'

export interface AgentCommand {
    key: string
    /** the chat message (one run of the agent) the command is part of */
    messageId: string
    command: string
    status: CommandBlock['status']
    output: string
}

let cached: { messages: Message[]; commands: AgentCommand[] } | null = null

/** the shell commands the agent ran in this session, oldest first, from the chat's steps */
export const agentCommandsOf = (messages: Message[]): AgentCommand[] => {
    if (cached?.messages === messages) return cached.commands
    const commands: AgentCommand[] = []
    for (const message of messages) {
        if (message.role !== 'assistant') continue
        ;(message.blocks ?? []).forEach((block, index) => {
            if (block.type !== 'command' || classifyTool(block.toolName) !== 'command') return
            const command = commandTextOf(parseToolInput(block.toolInput))
            if (!command) return
            commands.push({
                key: `${message.id}:${index}`,
                messageId: message.id,
                command,
                status: block.status,
                output: block.output ?? '',
            })
        })
    }
    cached = { messages, commands }
    return commands
}

export const useAgentCommands = (): AgentCommand[] => {
    const messages = useAppStore((state) => state.messages)
    return React.useMemo(() => agentCommandsOf(messages), [messages])
}

const PROMPT_TONE: Record<CommandBlock['status'], string> = {
    running: 'text-[#8E8D8C]',
    success: 'text-[#4ADE80]',
    error: 'text-[#F87171]',
}

// the transcript follows new output while the reader is this close to the end
const STICK_PX = 48

// the worker's own last line of a failed command
const EXIT_LINE = /\n?Command failed with exit code (\d+)\s*$/

/** review U4-B: the output without the worker's "Command failed" line, and its exit code */
export const splitExitCode = (output: string): { output: string; exitCode: string | null } => {
    const match = EXIT_LINE.exec(output)
    if (!match) return { output, exitCode: null }
    return { output: output.slice(0, match.index), exitCode: match[1] ?? null }
}

const CommandRun: React.FC<{ item: AgentCommand; isOld: boolean }> = ({ item, isOld }) => {
    const [isOpen, setIsOpen] = React.useState(false)
    const isRunning = item.status === 'running'
    const { output, exitCode } = splitExitCode(item.output)
    const { text, hidden } = foldOutput(output, isRunning, isOpen)
    const more = hidden > 0 && (
        <button
            type="button"
            onClick={() => setIsOpen(true)}
            className="my-0.5 text-[11.5px] text-[#8E8D8C] hover:text-white cursor-pointer outline-none font-sans"
        >
            Show {hidden} more {hidden === 1 ? 'line' : 'lines'}
        </button>
    )
    return (
        <div
            data-testid="agent-command"
            data-status={item.status}
            className={cn('pb-2.5 transition-opacity', isOld && 'opacity-50')}
        >
            <div className="flex gap-2 text-[#E4E4E7]">
                <span
                    data-testid="agent-command-prompt"
                    data-status={item.status}
                    className={cn('shrink-0 select-none', PROMPT_TONE[item.status])}
                >
                    $
                </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{item.command}</span>
                {exitCode && (
                    <span
                        data-testid="agent-command-exit"
                        className="shrink-0 font-sans text-[11px] leading-[1.7] text-[#6E6D6C] select-none"
                    >
                        exit {exitCode}
                    </span>
                )}
            </div>
            {isRunning && more}
            {(text || isRunning) && (
                <pre className="m-0 font-mono whitespace-pre-wrap break-all text-[#A1A1AA]">
                    {text}
                    {isRunning && (
                        // a still thin grey line while the command runs
                        <span
                            data-testid="agent-command-cursor"
                            className="inline-block w-px h-[0.95em] align-[-0.15em] ml-0.5 bg-[#5E5D5C]"
                        />
                    )}
                </pre>
            )}
            {!isRunning && more}
        </div>
    )
}

/**
 * TM1-B: the Agent view of the Terminal tab, read only. One live transcript of the
 * commands the agent ran: prompt, command, output, streaming while it runs. Commands of
 * earlier runs fade; long outputs fold after 40 lines.
 */
export const AgentCommands: React.FC<{ commands: AgentCommand[] }> = ({ commands }) => {
    const scrollRef = React.useRef<HTMLDivElement>(null)
    const stickRef = React.useRef(true)
    const lastRun = commands[commands.length - 1]?.messageId
    const lastOutput = commands[commands.length - 1]?.output.length ?? 0

    const onScroll = () => {
        const box = scrollRef.current
        if (!box) return
        stickRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < STICK_PX
    }

    React.useLayoutEffect(() => {
        const box = scrollRef.current
        if (box && stickRef.current) box.scrollTop = box.scrollHeight
    }, [commands.length, lastOutput])

    if (commands.length === 0) {
        return (
            <WorkspaceEmptyState
                art="commands"
                title="No commands yet"
                className={underSubBarClass}
            />
        )
    }

    return (
        <div
            ref={scrollRef}
            onScroll={onScroll}
            data-testid="agent-commands"
            className="flex-1 min-h-0 overflow-y-auto chat-scrollbar px-3.5 pt-2 pb-3 font-mono text-[12px] leading-[1.55] select-text"
        >
            {commands.map((item) => (
                <CommandRun key={item.key} item={item} isOld={item.messageId !== lastRun} />
            ))}
        </div>
    )
}

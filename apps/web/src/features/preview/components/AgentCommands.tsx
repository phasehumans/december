import React from 'react'

import { WorkspaceEmptyState } from './WorkspaceEmptyState'

import type { Message } from '@/features/chat/types'

import { useAppStore } from '@/app/store'
import {
    classifyTool,
    commandTextOf,
    parseToolInput,
    type CommandBlock,
} from '@/features/chat/lib/toolSteps'
import { cn } from '@/shared/lib/utils'

export interface AgentCommand {
    key: string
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

const DOT: Record<CommandBlock['status'], string> = {
    running: 'bg-[#8E8D8C] motion-safe:animate-pulse',
    success: 'bg-[#4ADE80]',
    error: 'bg-[#F87171]',
}

/** TM-B: the Agent view of the Terminal tab, read only. A row opens its output */
export const AgentCommands: React.FC<{ commands: AgentCommand[] }> = ({ commands }) => {
    const [openKey, setOpenKey] = React.useState<string | null>(null)

    if (commands.length === 0) {
        return <WorkspaceEmptyState art="commands" title="No commands yet" />
    }

    return (
        <div data-testid="agent-commands" className="flex-1 min-h-0 overflow-y-auto py-1.5">
            {commands.map((item) => {
                const isOpen = openKey === item.key
                return (
                    <div key={item.key} className={cn(isOpen && 'bg-[#202020]')}>
                        <button
                            type="button"
                            onClick={() => setOpenKey(isOpen ? null : item.key)}
                            aria-expanded={isOpen}
                            className="w-full flex items-center gap-2.5 px-3.5 py-1.5 text-left font-mono text-[12px] text-[#E4E4E7] hover:bg-white/[0.03] cursor-pointer outline-none"
                        >
                            <span
                                data-testid="agent-command-dot"
                                data-status={item.status}
                                className={cn(
                                    'w-1.5 h-1.5 rounded-full shrink-0',
                                    DOT[item.status]
                                )}
                            />
                            <span className="truncate select-text">{item.command}</span>
                        </button>
                        {isOpen && (
                            <pre className="m-0 px-3.5 pl-[30px] pb-2.5 font-mono text-[11.5px] leading-[1.55] text-[#8E8D8C] whitespace-pre-wrap break-all select-text max-h-[320px] overflow-y-auto">
                                {item.output.trim() || 'No output'}
                            </pre>
                        )}
                    </div>
                )
            })}
        </div>
    )
}

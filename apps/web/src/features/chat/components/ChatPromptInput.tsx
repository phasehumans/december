import { useQuery } from '@tanstack/react-query'
import { Lock } from 'lucide-react'
import React, { useRef, useEffect } from 'react'

import type { ChatPromptInputProps } from '@/features/chat/types'

import { attachmentKey, attachmentLabel } from '@/features/chat/lib/promptRequest'
import { MentionChips } from '@/features/home/components/MentionChips'
import { SessionMentionMenu } from '@/features/home/components/SessionMentionMenu'
import { usePromptInputController } from '@/features/home/hooks/usePromptInputController'
import { saveSessionSwitches, usePromptConfig } from '@/features/home/promptConfig'
import { SlashHelpPanel, SlashMenu } from '@/features/home/slash/SlashMenu'
import { sessionAPI } from '@/features/sessions/api/session'
import { menuRowClass, sessionMenuPanelClass } from '@/features/sessions/components/SessionMenu'
import { Icons } from '@/shared/components/ui/Icons'
import { PromptFooter } from '@/shared/components/ui/PromptFooter'
import { useFileDrop } from '@/shared/lib/useFileDrop'
import { cn } from '@/shared/lib/utils'

export const ChatPromptInput: React.FC<Partial<ChatPromptInputProps> & Record<string, any>> = (
    props
) => {
    const value = props.value ?? props.editPrompt ?? ''
    const onChange = React.useMemo(
        () => props.onChange ?? props.setEditPrompt ?? (() => {}),
        [props.onChange, props.setEditPrompt]
    )
    const onSubmit = props.onSubmit ?? props.handleApplyEdit ?? (() => {})
    const { isApplyingEdit, isAuthenticated, onOpenAuth } = props

    const isGenerating = props.isGenerating ?? props.isApplyingEdit ?? false
    const prevGeneratingRef = useRef(isGenerating)

    const {
        hasInput,
        mentions,
        removeSession,
        removeSecret,
        input,
        textareaRef,
        dropdownRef,
        selectedIndex,
        setSelectedIndex,
        forceClose,
        dropdownPosition,
        isAtTriggered,
        isReposTriggered,
        isSessionsTriggered,
        isSecretsTriggered,
        filteredProviders,
        filteredSessions,
        filteredSecrets,
        isSessionsLoading,
        isSecretsLoading,
        handleSelectSession,
        handleSelectSecret,
        handlePickProvider,
        handleOptionSelect,
        handleInputChange,
        handleSelect,
        handleSubmit,
        handleKeyDown,
        handleVoiceTranscript,
        handleVoiceStateChange,
        handleVoiceError,
        selectedModel,
        selectedProvider,
        selectedSource,
        selectedLevel,
        handleSelectModel,
        handleSelectCredits,
        handleSelectLevel,
        slash,
        attachments,
        attachmentNote,
        refusedAttachment,
        isUploading,
        handlePaste,
        handleDrop,
        handleDragOver,
        addAttachments,
        removeAttachment,
    } = usePromptInputController({
        value,
        onChange,
        // the options carry the speed, plan first and the picked skills to the socket
        // the prompt is the text of the box, without a leading "/plan" or "/<skill>"
        onSubmit: (prompt, options) => {
            if (prompt.trim()) onSubmit(options, prompt)
        },
        isAuthenticated,
        onOpenAuth,
        // a new message can be sent while December works (#637): it is queued or sent now
        isLoading: false,
        mode: props.mode || 'chat',
        sessionId: props.sessionId,
        initialModel: props.selectedModel,
        initialProvider: props.selectedProvider,
        onModelChange: props.onModelChange,
        mentions: props.mentions,
        onMentionsChange: props.onMentionsChange,
    })

    // the plugin and MCP switches saved on this session, for the + menu lists. the same
    // query as the workspace header, so it is read once
    const sessionId: string | undefined = props.sessionId
    const { data: openSession } = useQuery({
        queryKey: ['session', sessionId],
        queryFn: () => (sessionId ? sessionAPI.getSession(sessionId) : null),
        enabled: Boolean(sessionId && isAuthenticated),
    })
    useEffect(() => {
        if (!sessionId || !openSession?.config) return
        const config = usePromptConfig.getState()
        // a switch changed while the session loaded is saved over the saved ones (P1-A)
        const changedWhileLoading =
            !config.sessionLoaded[sessionId] && Boolean(config.sessionEdits[sessionId]?.length)
        config.loadSessionSwitches(sessionId, {
            pluginsOff: openSession.config.disabledPlugins ?? [],
            mcpsOff: openSession.config.disabledMcps ?? [],
        })
        if (changedWhileLoading) void saveSessionSwitches(sessionId)
    }, [sessionId, openSession])

    // Auto-focus on mount and when mode changes
    useEffect(() => {
        if (props.autoFocus !== false) {
            textareaRef.current?.focus()
        }
    }, [props.autoFocus, props.mode, textareaRef])

    // Auto-focus when streaming/generation completes for follow-up prompts
    useEffect(() => {
        if (prevGeneratingRef.current && !isGenerating) {
            const timer = setTimeout(() => {
                textareaRef.current?.focus()
            }, 50)
            return () => clearTimeout(timer)
        }
        prevGeneratingRef.current = isGenerating
    }, [isGenerating, textareaRef])

    const handleContainerClick = (e: React.MouseEvent) => {
        const target = e.target as HTMLElement
        if (!target.closest('button') && !target.closest('a') && !target.closest('input')) {
            textareaRef.current?.focus()
        }
    }

    const placeholderText = props.placeholder || 'Ask a follow-up…'
    // review C4: the box shows a file that is over it, and a drop beside it does nothing
    const fileDrop = useFileDrop()

    return (
        <div
            data-prompt-box
            data-file-over={fileDrop.isFileOver ? 'true' : undefined}
            onDrop={(event) => {
                fileDrop.reset()
                handleDrop(event)
            }}
            onDragOver={handleDragOver}
            {...fileDrop.dropProps}
            className="relative w-full shrink-0 z-30"
        >
            {(attachmentNote || slash.note) && (
                // the result of a command (/clear, /fork) or a refused file: one grey
                // line, no toast
                <div
                    role="status"
                    className="px-2 pb-1.5 text-[12.5px] text-[#8F8E8D] animate-popover-in"
                >
                    {attachmentNote || slash.note}
                </div>
            )}
            <SlashMenu menu={slash} anchorRef={textareaRef} placement="top" />
            <SlashHelpPanel menu={slash} />
            <div
                onClick={handleContainerClick}
                className={cn(
                    'relative group rounded-[17px] bg-[#1F1F1F] border transition-colors duration-150 ease-out flex flex-col cursor-text',
                    fileDrop.isFileOver
                        ? 'border-[#5A5A5E]'
                        : 'border-[#313131] focus-within:border-[#454443]'
                )}
            >
                <div className="pt-[12px] pl-5 pr-5 pb-1 min-h-[64px] relative">
                    {(slash.chips.length > 0 ||
                        attachments.length > 0 ||
                        mentions.sessions.length > 0 ||
                        mentions.secrets.length > 0) && (
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            {attachments.map((file, index) => (
                                <div
                                    key={attachmentKey(file)}
                                    // the file the server refused shows in the error colour
                                    {...(file === refusedAttachment
                                        ? { 'data-refused': 'true' }
                                        : {})}
                                    className={`flex items-center gap-1.5 font-sans font-medium bg-[#2A2928] px-2 py-0.5 rounded-[6px] max-w-full animate-chat-row-in ${file === refusedAttachment ? 'text-[#F87171]' : 'text-[#E8E8E8]'}`}
                                >
                                    <span className="text-[12.5px] leading-relaxed truncate max-w-[180px]">
                                        {attachmentLabel(file.name)}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => removeAttachment(index)}
                                        className="relative tap-area text-[#8F8E8D] hover:text-white transition-colors ml-0.5"
                                        aria-label={`Remove ${attachmentLabel(file.name)}`}
                                    >
                                        <Icons.X className="w-3 h-3" />
                                    </button>
                                </div>
                            ))}
                            {slash.chips.map((chip) => (
                                <div
                                    key={chip.id}
                                    className="flex items-center gap-1.5 text-[#E8E8E8] font-sans font-medium bg-[#2A2928] px-2 py-0.5 rounded-[6px] animate-chat-row-in"
                                >
                                    <span className="text-[12.5px] leading-relaxed">
                                        {chip.label}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => slash.removeChip(chip.id)}
                                        className="relative tap-area text-[#8F8E8D] hover:text-white transition-colors ml-0.5"
                                        aria-label={`Remove ${chip.label}`}
                                    >
                                        <Icons.X className="w-3 h-3" />
                                    </button>
                                </div>
                            ))}
                            <MentionChips
                                sessions={mentions.sessions}
                                secrets={mentions.secrets}
                                onRemoveSession={removeSession}
                                onRemoveSecret={removeSecret}
                            />
                        </div>
                    )}
                    <textarea
                        ref={textareaRef}
                        value={input}
                        onChange={(e) => {
                            handleInputChange(e.target.value)
                            // the caret moves with the text, so the menus see the new word at once
                            handleSelect(e)
                        }}
                        onKeyDown={handleKeyDown}
                        onPaste={handlePaste}
                        onSelect={handleSelect}
                        onKeyUp={handleSelect}
                        onClick={handleSelect}
                        placeholder={placeholderText}
                        autoFocus={props.autoFocus !== false}
                        // 16px only for text typed on an iPhone, which zooms into smaller text
                        className="w-full bg-transparent text-[#D6D5D4] placeholder-[#949494] caret-white resize-none focus:outline-none z-10 font-sans leading-relaxed p-0 m-0 border-none text-[14px] supports-[(-webkit-touch-callout:none)]:max-md:text-[16px] placeholder:text-[14px] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
                        rows={1}
                    />

                    {isAuthenticated &&
                        isAtTriggered &&
                        !isReposTriggered &&
                        !isSessionsTriggered &&
                        !isSecretsTriggered &&
                        !forceClose && (
                            <div
                                ref={dropdownRef}
                                data-prompt-menu
                                className={cn(
                                    sessionMenuPanelClass,
                                    'absolute left-5 z-[100] w-[230px] max-w-[calc(100vw-32px)] animate-popover-in',
                                    dropdownPosition === 'top'
                                        ? 'bottom-[calc(100%+8px)]'
                                        : 'top-[48px]'
                                )}
                            >
                                {filteredProviders.length > 0 ? (
                                    filteredProviders.map((provider, idx) => (
                                        <button
                                            key={provider.id}
                                            onMouseEnter={() => setSelectedIndex(idx)}
                                            onClick={() => handlePickProvider(provider.trigger)}
                                            className={cn(
                                                menuRowClass,
                                                selectedIndex === idx &&
                                                    'bg-[#2A2A2A] text-white dropdown-item-active'
                                            )}
                                        >
                                            <provider.icon
                                                className="w-4 h-4 shrink-0 text-[#8E8D8C]"
                                                style={(provider as any).iconStyle}
                                            />
                                            <span>{provider.title}</span>
                                        </button>
                                    ))
                                ) : (
                                    <div className="px-2.5 py-[5px] text-[13px] text-[#8E8D8C]">
                                        No results
                                    </div>
                                )}
                            </div>
                        )}

                    {isAuthenticated && isSessionsTriggered && !forceClose && (
                        <SessionMentionMenu
                            dropdownRef={dropdownRef}
                            position={dropdownPosition}
                            isLoading={isSessionsLoading}
                            sessions={filteredSessions}
                            selectedIndex={selectedIndex}
                            setSelectedIndex={setSelectedIndex}
                            onPick={handleSelectSession}
                        />
                    )}

                    {isAuthenticated && isSecretsTriggered && !forceClose && (
                        <div
                            ref={dropdownRef}
                            data-prompt-menu
                            className={cn(
                                sessionMenuPanelClass,
                                'absolute left-5 z-[100] w-[280px] max-w-[calc(100vw-32px)] max-h-[300px] animate-popover-in',
                                dropdownPosition === 'top'
                                    ? 'bottom-[calc(100%+8px)]'
                                    : 'top-[48px]'
                            )}
                        >
                            {isSecretsLoading ? (
                                <div className="px-2.5 py-[5px] text-[13px] text-[#8E8D8C]">
                                    Loading…
                                </div>
                            ) : (
                                <div
                                    className="flex flex-col overflow-y-auto"
                                    style={{ scrollbarWidth: 'none' }}
                                >
                                    {filteredSecrets.length > 0 ? (
                                        filteredSecrets.slice(0, 10).map((secret, idx) => (
                                            <button
                                                key={secret.id}
                                                onMouseEnter={() => setSelectedIndex(idx)}
                                                onClick={() => handleSelectSecret(secret)}
                                                className={cn(
                                                    menuRowClass,
                                                    secret.note && 'items-start',
                                                    selectedIndex === idx &&
                                                        'bg-[#2A2A2A] text-white dropdown-item-active'
                                                )}
                                            >
                                                <Lock
                                                    className={cn(
                                                        'w-4 h-4 shrink-0 text-[#8E8D8C]',
                                                        secret.note && 'mt-[2px]'
                                                    )}
                                                />
                                                <div className="flex flex-col min-w-0">
                                                    <span className="truncate">{secret.name}</span>
                                                    {secret.note && (
                                                        <span className="text-[12px] text-[#8E8D8C] truncate">
                                                            {secret.note}
                                                        </span>
                                                    )}
                                                </div>
                                            </button>
                                        ))
                                    ) : (
                                        <div className="px-2.5 py-[5px] text-[13px] text-[#8E8D8C]">
                                            No secrets
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <PromptFooter
                    onUpload={props.onUpload || (() => {})}
                    onFiles={addAttachments}
                    onSubmit={() => handleSubmit()}
                    hasInput={hasInput}
                    isLoading={!!isApplyingEdit || !!props.isGenerating || !!props.isLoading}
                    sendWhileLoading
                    onStop={props.onStop}
                    isStopping={props.isStopping}
                    isUploading={isUploading}
                    onVoiceTranscript={handleVoiceTranscript}
                    onVoiceStateChange={handleVoiceStateChange}
                    onVoiceError={handleVoiceError}
                    isAuthenticated={isAuthenticated}
                    onOpenAuth={onOpenAuth}
                    mode={props.mode || 'chat'}
                    sessionId={sessionId}
                    selectedModel={selectedModel}
                    selectedProvider={selectedProvider}
                    selectedSource={selectedSource}
                    selectedLevel={selectedLevel}
                    onSelectModel={(model, provider, source) => {
                        handleSelectModel(model, provider, source)
                        props.onModelChange?.(model, provider)
                    }}
                    onSelectCredits={handleSelectCredits}
                    onSelectLevel={handleSelectLevel}
                    onOptionSelect={handleOptionSelect}
                    onSlash={() => slash.open()}
                    slashCommands={slash.commands}
                    onPickCommand={slash.runCommand}
                    onPickSession={handleSelectSession}
                    onPickSecret={handleSelectSecret}
                    onPickSkill={slash.addSkillChip}
                />
            </div>
        </div>
    )
}

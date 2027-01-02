import { Lock, GitBranch } from 'lucide-react'
import React from 'react'

import type { PromptInputProps } from '@/features/home/types'

import { attachmentKey } from '@/features/chat/lib/promptRequest'
import { MentionChips } from '@/features/home/components/MentionChips'
import { SessionMentionMenu } from '@/features/home/components/SessionMentionMenu'
import { markGithubConnectStarted } from '@/features/home/githubConnected'
import { usePromptChipsRow } from '@/features/home/hooks/usePromptChipsRow'
import { usePromptInputController } from '@/features/home/hooks/usePromptInputController'
import { SlashHelpPanel, SlashMenu } from '@/features/home/slash/SlashMenu'
import { repoKey } from '@/features/profile/hooks/useConnectedRepos'
import { menuRowClass, sessionMenuPanelClass } from '@/features/sessions/components/SessionMenu'
import { Icons } from '@/shared/components/ui/Icons'
import { PromptFooter } from '@/shared/components/ui/PromptFooter'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// the home box says what the CLI input says. phones get the same thought cut to one line:
// 226 px, and a phone of 360 px has 242 px for it. a smaller phone gets the shorter line
const HOME_PLACEHOLDER = 'Ask December to build features, fix bugs, or work on your code…'
const HOME_PLACEHOLDER_PHONE = 'Ask December to build or fix bugs…'
const HOME_PLACEHOLDER_SMALL_PHONE = 'Ask December to build…'
const SMALL_PHONE_WIDTH = 360
// with a repo picked the box already says where, so the text asks only for the change
const REPO_PLACEHOLDER = 'Describe the change…'

export const PromptInput: React.FC<
    PromptInputProps & { onFocus?: () => void; mode?: 'agent'; acceptPrefill?: boolean }
> = ({
    onSubmit,
    isLoading,
    placeholder,
    minimized = false,
    onUpload,
    value,
    onChange,
    isAuthenticated,
    onOpenAuth,
    onFocus,
    mode,
    selectedModel: propSelectedModel,
    selectedProvider: propSelectedProvider,
    onModelChange,
    acceptPrefill,
}) => {
    const isPhone = useIsPhone()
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
        selectedRepos,
        setSelectedRepos,
        selectedBranch,
        setSelectedBranch,
        handleRemoveRepo,
        repoNote,
        gitlabNote,
        issueChip,
        dismissIssue,
        forceClose,
        dropdownPosition,
        isAtTriggered,
        isReposTriggered,
        repoSearchQuery,
        isSessionsTriggered,
        isSecretsTriggered,
        filteredProviders,
        filteredRepos,
        filteredSessions,
        filteredSecrets,
        isGithubConnected,
        isReposLoading,
        isSessionsLoading,
        isSecretsLoading,
        githubConnectUrl,
        handleSelectRepo,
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
        handleAuthCheck,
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
        handlePaste,
        handleDrop,
        handleDragOver,
        addAttachments,
        removeAttachment,
    } = usePromptInputController({
        value,
        onChange,
        onSubmit,
        isAuthenticated,
        onOpenAuth,
        isLoading,
        mode,
        initialModel: propSelectedModel,
        initialProvider: propSelectedProvider,
        acceptPrefill,
        onModelChange,
    })

    const hasChips =
        selectedRepos.length > 0 ||
        Boolean(issueChip) ||
        slash.chips.length > 0 ||
        attachments.length > 0 ||
        mentions.sessions.length > 0 ||
        mentions.secrets.length > 0
    const chipsRowRef = usePromptChipsRow({
        textareaRef,
        hasChips,
        repo: selectedRepos.map(repoKey).join(),
        branch: selectedBranch,
    })

    return (
        <div
            data-prompt-box
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            className={`relative w-full transition-[max-width] duration-300 ${minimized ? 'max-w-full' : 'max-w-3xl'}`}
        >
            <div
                className={`
        relative group rounded-[17px] bg-[#1F1F1F] border border-[#313131]
        focus-within:border-[#454443] focus-within:bg-[#1F1F1F]
        transition-colors duration-150 ease-out flex flex-col
      `}
            >
                <div
                    className={`w-full relative rounded-t-[16px] ${minimized ? 'py-3 px-5 min-h-[48px]' : 'pt-[12px] px-5 pb-1 min-h-[80px] text-[14px]'}`}
                >
                    {/* the chips have a row of their own, so the text never moves while it is typed */}
                    {hasChips && (
                        <div
                            ref={chipsRowRef}
                            className="group/chips flex flex-wrap items-center gap-x-1.5 gap-y-1 mb-1"
                        >
                            {selectedRepos.map((repo, idx) => (
                                <div
                                    key={idx}
                                    className="flex min-w-0 max-w-full items-center gap-1.5 text-[#E8E8E8] font-sans text-xs font-medium bg-[#2A2928] px-2 py-0.5 rounded-[6px] animate-chat-row-in"
                                >
                                    <Icons.Github className="w-3.5 h-3.5 shrink-0 text-white" />
                                    <span
                                        data-repo-name
                                        title={`${repo.owner.login}/${repo.name}`}
                                        className="text-[12.5px] leading-relaxed truncate"
                                    >
                                        <span className="group-data-[short-repo]/chips:hidden">
                                            {repo.owner.login}/
                                        </span>
                                        {repo.name}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            handleRemoveRepo(idx)
                                        }}
                                        className="relative tap-area text-[#8F8E8D] hover:text-white transition-colors ml-0.5"
                                        title="Remove repository"
                                    >
                                        <Icons.X className="w-3 h-3" />
                                    </button>
                                </div>
                            ))}

                            {selectedRepos.length > 0 && (
                                <div
                                    data-branch-chip
                                    className="flex min-w-0 max-w-full items-center gap-1.5 bg-[#2A2928] text-[#E8E8E8] font-sans text-xs font-medium px-2 py-0.5 rounded-[6px] animate-chat-row-in"
                                >
                                    <GitBranch className="w-3.5 h-3.5 shrink-0 text-[#8F8E8D]" />
                                    <input
                                        type="text"
                                        aria-label="Target branch"
                                        value={selectedBranch}
                                        onChange={(e) => setSelectedBranch(e.target.value)}
                                        placeholder="default branch"
                                        // as wide as the name. a browser without field-sizing gets a
                                        // width from the number of letters, a little wider than the name
                                        style={
                                            {
                                                '--branch-width': `${Math.min(Math.max(selectedBranch.length || 14, 4), 28) + 1}ch`,
                                            } as React.CSSProperties
                                        }
                                        // one line of the repository chip beside it, so the two chips are as tall
                                        className="w-[var(--branch-width)] [field-sizing:content] supports-[field-sizing:content]:w-auto min-w-0 h-[calc(12.5px*1.625)] bg-transparent text-[12px] text-[#EDEDEF] focus:outline-none max-w-[45vw] placeholder-[#8F8E8D]"
                                    />
                                </div>
                            )}

                            {issueChip && (
                                <div className="flex items-center gap-1.5 text-[#E8E8E8] font-sans text-xs font-medium bg-[#2A2928] px-2 py-0.5 rounded-[6px] animate-chat-row-in">
                                    <span
                                        className="text-[12.5px] leading-relaxed"
                                        title={issueChip.url}
                                    >
                                        {issueChip.label}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            dismissIssue()
                                        }}
                                        className="relative tap-area text-[#8F8E8D] hover:text-white transition-colors ml-0.5"
                                        aria-label={`Remove ${issueChip.label}`}
                                    >
                                        <Icons.X className="w-3 h-3" />
                                    </button>
                                </div>
                            )}

                            {slash.chips.map((chip) => (
                                <div
                                    key={chip.id}
                                    className="flex items-center gap-1.5 text-[#E8E8E8] font-sans text-xs font-medium bg-[#2A2928] px-2 py-0.5 rounded-[6px] animate-chat-row-in"
                                >
                                    <span className="text-[12.5px] leading-relaxed">
                                        {chip.label}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            slash.removeChip(chip.id)
                                        }}
                                        className="relative tap-area text-[#8F8E8D] hover:text-white transition-colors ml-0.5"
                                        aria-label={`Remove ${chip.label}`}
                                    >
                                        <Icons.X className="w-3 h-3" />
                                    </button>
                                </div>
                            ))}

                            {attachments.map((file, index) => (
                                <div
                                    key={attachmentKey(file)}
                                    // the file the server refused shows in the error colour
                                    {...(file === refusedAttachment
                                        ? { 'data-refused': 'true' }
                                        : {})}
                                    className={`flex items-center gap-1.5 font-sans text-xs font-medium bg-[#2A2928] px-2 py-0.5 rounded-[6px] max-w-full animate-chat-row-in ${file === refusedAttachment ? 'text-[#F87171]' : 'text-[#E8E8E8]'}`}
                                >
                                    <span className="text-[12.5px] leading-relaxed truncate max-w-[180px]">
                                        {file.name}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            removeAttachment(index)
                                        }}
                                        className="relative tap-area text-[#8F8E8D] hover:text-white transition-colors ml-0.5"
                                        aria-label={`Remove ${file.name}`}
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
                        id="home-prompt-textarea"
                        ref={textareaRef}
                        value={input}
                        onChange={(event) => {
                            handleInputChange(event.target.value)
                            // the caret moves with the text, so the menus see the new word at once
                            handleSelect(event)
                        }}
                        onKeyDown={handleKeyDown}
                        onPaste={handlePaste}
                        onSelect={handleSelect}
                        onKeyUp={handleSelect}
                        onClick={handleSelect}
                        onFocus={onFocus}
                        placeholder={
                            placeholder ||
                            (minimized
                                ? 'Ask a follow-up…'
                                : selectedRepos.length > 0
                                  ? REPO_PLACEHOLDER
                                  : isPhone
                                    ? window.innerWidth < SMALL_PHONE_WIDTH
                                        ? HOME_PLACEHOLDER_SMALL_PHONE
                                        : HOME_PLACEHOLDER_PHONE
                                    : HOME_PLACEHOLDER)
                        }
                        // an iPhone zooms into a field with text under 16px: only there the typed
                        // text is 16px (the supports rule). the hint is 14px on every phone
                        className={`
                w-full bg-transparent text-[#D6D5D4] placeholder-[#949494] caret-white
                resize-none focus:outline-none z-10 font-sans text-[14px] supports-[(-webkit-touch-callout:none)]:max-md:text-[16px] placeholder:text-[14px] leading-relaxed p-0 m-0 border-none
                [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden
              `}
                        rows={1}
                    />

                    {isAuthenticated && isAtTriggered && !isReposTriggered && !forceClose && (
                        <div
                            ref={dropdownRef}
                            data-prompt-menu
                            className={cn(
                                sessionMenuPanelClass,
                                'absolute left-5 z-[100] w-[230px] max-w-[calc(100vw-32px)] animate-popover-in',
                                dropdownPosition === 'top'
                                    ? 'bottom-[calc(100%+8px)]'
                                    : 'top-[var(--prompt-menu-top,48px)]'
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

                    {isAuthenticated && isReposTriggered && !forceClose && (
                        <div
                            ref={dropdownRef}
                            data-prompt-menu
                            className={cn(
                                sessionMenuPanelClass,
                                'absolute left-5 z-[100] w-[280px] max-w-[calc(100vw-32px)] max-h-[300px] animate-popover-in',
                                dropdownPosition === 'top'
                                    ? 'bottom-[calc(100%+8px)]'
                                    : 'top-[var(--prompt-menu-top,48px)]'
                            )}
                        >
                            {!isGithubConnected && !isReposLoading ? (
                                <div className="px-2.5 py-[5px] text-[13px] text-[#8E8D8C] leading-relaxed whitespace-normal">
                                    <a
                                        href={githubConnectUrl}
                                        onClick={markGithubConnectStarted}
                                        className="text-[#87B2F4] hover:text-[#A4C8FF] hover:underline underline-offset-2 transition-colors cursor-pointer font-medium"
                                    >
                                        Connect GitHub
                                    </a>{' '}
                                    to see repositories
                                </div>
                            ) : isReposLoading ? (
                                <div className="px-2.5 py-[5px] text-[13px] text-[#8E8D8C]">
                                    Loading…
                                </div>
                            ) : (
                                <div
                                    className="flex flex-col overflow-y-auto"
                                    style={{ scrollbarWidth: 'none' }}
                                >
                                    {filteredRepos.length > 0 ? (
                                        filteredRepos.slice(0, 10).map((repo, idx) => (
                                            <button
                                                key={repoKey(repo)}
                                                onMouseEnter={() => setSelectedIndex(idx)}
                                                onClick={() => handleSelectRepo(repo)}
                                                className={cn(
                                                    menuRowClass,
                                                    'items-start',
                                                    selectedIndex === idx &&
                                                        'bg-[#2A2A2A] text-white dropdown-item-active'
                                                )}
                                            >
                                                <Icons.Github className="w-4 h-4 mt-[2px] shrink-0 text-[#8E8D8C]" />
                                                <div className="flex flex-col min-w-0">
                                                    <span className="truncate">{repo.name}</span>
                                                    <span className="text-[12px] text-[#8E8D8C] truncate">
                                                        {repo.owner.login}
                                                    </span>
                                                </div>
                                            </button>
                                        ))
                                    ) : repoSearchQuery ? (
                                        <button
                                            onClick={() =>
                                                handleSelectRepo({
                                                    id: repoSearchQuery,
                                                    name: repoSearchQuery.includes('/')
                                                        ? repoSearchQuery.split('/')[1]
                                                        : repoSearchQuery,
                                                    owner: {
                                                        login: repoSearchQuery.includes('/')
                                                            ? repoSearchQuery.split('/')[0]
                                                            : 'github',
                                                    },
                                                    htmlUrl: repoSearchQuery.startsWith('http')
                                                        ? repoSearchQuery
                                                        : `https://github.com/${repoSearchQuery}`,
                                                })
                                            }
                                            className={cn(menuRowClass, 'items-start')}
                                        >
                                            <Icons.Github className="w-4 h-4 mt-[2px] shrink-0 text-[#8E8D8C]" />
                                            <div className="flex flex-col min-w-0">
                                                <span className="truncate">{repoSearchQuery}</span>
                                                <span className="text-[12px] text-[#8E8D8C] truncate">
                                                    Use repository
                                                </span>
                                            </div>
                                        </button>
                                    ) : (
                                        <div className="px-2.5 py-[5px] text-[13px] text-[#8E8D8C]">
                                            No repositories
                                        </div>
                                    )}
                                    {/* Q3: a repo left out of the GitHub App install is added there */}
                                    <a
                                        href={githubConnectUrl}
                                        className={cn(
                                            menuRowClass,
                                            'text-[#8F8E8D] hover:text-[#EDEDEF] focus-visible:text-[#EDEDEF]'
                                        )}
                                    >
                                        Add a repository on GitHub
                                    </a>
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
                                    : 'top-[var(--prompt-menu-top,48px)]'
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

                {repoNote && (
                    // S2: the server refused the repo or the branch. the text and chips stay
                    <div
                        role="status"
                        className="px-5 pb-1.5 text-[12.5px] text-[#8F8E8D] animate-popover-in"
                    >
                        {repoNote.message}
                        {repoNote.code === 'repo_not_visible' && (
                            <>
                                {' '}
                                <a
                                    href={githubConnectUrl}
                                    className="text-[#87B2F4] hover:text-[#A4C8FF] hover:underline underline-offset-2 transition-colors"
                                >
                                    Add it in GitHub
                                </a>
                            </>
                        )}
                    </div>
                )}

                {gitlabNote && !repoNote && (
                    <div
                        role="status"
                        className="px-5 pb-1.5 text-[12.5px] text-[#8F8E8D] animate-popover-in"
                    >
                        {gitlabNote}
                    </div>
                )}

                {(attachmentNote || slash.note) && (
                    // a refused file or the result of a command: one grey line, as the session box shows a note
                    <div
                        role="status"
                        className="px-5 pb-1.5 text-[12.5px] text-[#8F8E8D] animate-popover-in"
                    >
                        {attachmentNote || slash.note}
                    </div>
                )}

                <PromptFooter
                    onUpload={() => handleAuthCheck(() => onUpload?.())}
                    onFiles={addAttachments}
                    onSubmit={() => handleSubmit()}
                    hasInput={hasInput}
                    isLoading={isLoading}
                    onVoiceTranscript={handleVoiceTranscript}
                    onVoiceStateChange={handleVoiceStateChange}
                    isAuthenticated={isAuthenticated}
                    onOpenAuth={onOpenAuth}
                    onOptionSelect={handleOptionSelect}
                    mode={mode}
                    selectedModel={selectedModel}
                    selectedProvider={selectedProvider}
                    selectedSource={selectedSource}
                    selectedLevel={selectedLevel}
                    onSelectModel={(model, provider, source) => {
                        handleSelectModel(model, provider, source)
                        onModelChange?.(model, provider)
                    }}
                    onSelectCredits={handleSelectCredits}
                    onSelectLevel={handleSelectLevel}
                    onSlash={() => slash.open()}
                    slashCommands={slash.commands}
                    onPickCommand={slash.runCommand}
                    onPickRepo={handleSelectRepo}
                    onPickSession={handleSelectSession}
                    onPickSecret={handleSelectSecret}
                    onPickSkill={slash.addSkillChip}
                />
            </div>

            <SlashMenu menu={slash} anchorRef={textareaRef} />
            <SlashHelpPanel menu={slash} />
        </div>
    )
}

export default PromptInput

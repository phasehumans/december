import {
    ATTACHMENT_MAX_FILES,
    ATTACHMENT_MAX_MB,
    checkAttachment,
} from '@december/shared/attachments'
import { isPickableModel, visibleModelRecords } from '@december/shared/model-record'
import { REASONING_LABELS, WALLET_MODELS, WALLET_PROVIDER } from '@december/shared/reasoning'
import { useQuery } from '@tanstack/react-query'
import { KeyRound, Folder } from 'lucide-react'
import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react'

import type { BillingSource, ReasoningLevel } from '@/features/home/model-selection'
import type { SlashPickOption } from '@/features/home/slash/useSlashMenu'
import type { PromptInputSubmitOptions, UploadedAttachment } from '@/features/home/types'

import {
    hasMentions,
    NO_MENTIONS,
    splitMentions,
    withMentions,
    type BoxMentions,
} from '@/features/chat/lib/promptMentions'
import { onAddToPromptRequest } from '@/features/chat/lib/promptRequest'
import { attachmentAPI } from '@/features/generation/api/attachments'
import { generationAPI } from '@/features/generation/api/generation'
import { onRestoreHomePrompt } from '@/features/home/draft'
import { announceRepoPicked } from '@/features/home/githubConnected'
import { useWarmComputer } from '@/features/home/hooks/useWarmComputer'
import {
    gitlabRepoIn,
    parsePromptRefs,
    repoRefusalOf,
    type RepoRefusalCode,
} from '@/features/home/lib/promptRefs'
import {
    DEFAULT_SELECTION,
    levelsForModel,
    useModelSelection,
} from '@/features/home/model-selection'
import { onHomePrefill, takeHomePrefill } from '@/features/home/prefill'
import { usePromptConfig } from '@/features/home/promptConfig'
import { useSlashMenu } from '@/features/home/slash/useSlashMenu'
import { credentialRecords } from '@/features/profile/api/byok'
import { profileAPI } from '@/features/profile/api/profile'
import { SECRETS_MENTION_KEY, secretsAPI, uniqueSecretNames } from '@/features/profile/api/secrets'
import { useByokList } from '@/features/profile/hooks/useByokData'
import { repoKey, useConnectedRepos } from '@/features/profile/hooks/useConnectedRepos'
import { usePreferences } from '@/features/profile/lib/preferences'
import { sessionAPI } from '@/features/sessions/api/session'
import { Icons } from '@/shared/components/ui/Icons'
import { errorText } from '@/shared/lib/apiErrorMessage'
import { cssRect, viewportSize } from '@/shared/lib/pageZoom'

// the balance a session needs to start on credits (the server's default
// MIN_SESSION_START_BALANCE_IN_CENTS); under it, a saved key is the better start
const MIN_START_BALANCE_IN_CENTS = 50

/** the server reads this many sessions for one prompt (its MAX_SESSION_MENTIONS) */
const MAX_SESSION_MENTIONS = 3

export const MENTION_PROVIDERS = [
    {
        id: 'repos',
        trigger: 'repos:',
        icon: Icons.Github,
        title: 'Repositories',
        description: 'All repositories added to December',
    },
    {
        id: 'sessions',
        trigger: 'sessions:',
        icon: Folder,
        title: 'Sessions',
        description: 'Your previous sessions',
    },
    {
        id: 'secrets',
        trigger: 'secrets:',
        icon: KeyRound,
        iconStyle: { transform: 'scaleY(-1) rotate(-135deg)' },
        title: 'Secrets',
        description: 'Your stored secrets',
    },
]

export const usePromptInputController = ({
    value,
    onChange,
    onSubmit,
    isAuthenticated,
    onOpenAuth,
    isLoading,
    mode = 'agent',
    initialModel,
    initialProvider,
    acceptPrefill = false,
    sessionId,
    onModelChange,
    mentions: savedMentions,
    onMentionsChange,
}: {
    value?: string
    onChange?: (val: string) => void
    onSubmit: (val: string, options?: PromptInputSubmitOptions) => void
    isAuthenticated?: boolean
    onOpenAuth?: () => void
    isLoading?: boolean
    mode?: 'agent' | 'chat'
    initialModel?: string
    initialProvider?: string
    /** take a prompt or repo handed over by requestHomePrefill (Home only) */
    acceptPrefill?: boolean
    /** the open session (session box). its files are stored there before the prompt goes */
    sessionId?: string | null
    /** told when /model picks a model, the same as a pick from the model button */
    onModelChange?: (model: string, provider?: string) => void
    /** the chips of an open session, kept with its unsent text (useChatDraft) */
    mentions?: BoxMentions
    onMentionsChange?: (mentions: BoxMentions) => void
}) => {
    const [internalInput, setInternalInput] = useState('')
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const dropdownRef = useRef<HTMLDivElement>(null)
    const [cursorPosition, setCursorPosition] = useState<number | null>(null)
    const [selectedIndex, setSelectedIndex] = useState(0)
    const [selectedRepos, setSelectedRepos] = useState<any[]>([])
    /** the sessions and secrets attached to the prompt: chips, like the repository */
    const [ownMentions, setOwnMentions] = useState<BoxMentions>(NO_MENTIONS)
    const mentions = savedMentions ?? ownMentions
    const setMentions = onMentionsChange ?? setOwnMentions
    const [selectedBranch, setSelectedBranch] = useState('')
    // starts from the shared selection, so a model picked on the home page carries into
    // the session's prompt box
    const [selectedModel, setSelectedModel] = useState<string>(
        () => initialModel ?? useModelSelection.getState().model
    )
    const [selectedProvider, setSelectedProvider] = useState<string>(
        () => initialProvider ?? useModelSelection.getState().provider
    )
    const [selectedSource, setSelectedSource] = useState<BillingSource>(() =>
        initialModel ? 'CREDITS' : useModelSelection.getState().source
    )
    const [forceClose, setForceClose] = useState(false)
    const [dropdownPosition, setDropdownPosition] = useState<'top' | 'bottom'>('bottom')
    const voiceBaseRef = useRef('')
    const isVoiceActiveRef = useRef(false)

    // the files picked for this prompt (#634). they are stored on the server when the
    // prompt is sent, before the box is cleared: a refused file leaves the box as it was
    const [attachments, setAttachments] = useState<File[]>([])
    const [attachmentNote, setAttachmentNote] = useState<string | null>(null)
    /** the file the server refused in the last send */
    const [refusedAttachment, setRefusedAttachment] = useState<File | null>(null)
    const [isUploading, setIsUploading] = useState(false)
    const isUploadingRef = useRef(false)
    /** the session made for the files of a first prompt. a retry stores its files there */
    const pendingSessionRef = useRef<{ key: string; session: { id: string } } | null>(null)
    const attachmentNoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    /** S2: POST /session refused the repo or the branch. the box keeps its text and chips */
    const [repoNote, setRepoNote] = useState<{ code: RepoRefusalCode; message: string } | null>(
        null
    )
    /** S6: the issue link whose chip was closed. its number is not sent */
    const [dismissedIssueUrl, setDismissedIssueUrl] = useState<string | null>(null)
    useEffect(
        () => () => {
            if (attachmentNoteTimerRef.current) clearTimeout(attachmentNoteTimerRef.current)
        },
        []
    )

    /** one short line for a few seconds */
    const showNote = (note: string | null) => {
        if (attachmentNoteTimerRef.current) clearTimeout(attachmentNoteTimerRef.current)
        setAttachmentNote(note)
        if (note) {
            attachmentNoteTimerRef.current = setTimeout(() => setAttachmentNote(null), 5000)
        }
    }

    /** adds picked files. a refused file shows one short line for a few seconds */
    const addAttachments = (files: File[]) => {
        const next = [...attachments]
        let problem: string | null = null
        for (const file of files) {
            const reason = checkAttachment({ name: file.name, size: file.size, count: next.length })
            if (!reason) {
                next.push(file)
                continue
            }
            problem ??=
                reason === 'count'
                    ? `Up to ${ATTACHMENT_MAX_FILES} files for each prompt.`
                    : reason === 'size'
                      ? `${file.name} is over ${ATTACHMENT_MAX_MB} MB.`
                      : reason === 'empty'
                        ? `${file.name} is empty.`
                        : `${file.name} cannot be attached. Use images or text files.`
        }
        setAttachments(next)
        showNote(problem)
    }

    const removeAttachment = (index: number) => {
        if (attachments[index] === refusedAttachment) {
            // the reason goes with its file
            if (attachmentNoteTimerRef.current) clearTimeout(attachmentNoteTimerRef.current)
            setRefusedAttachment(null)
            setAttachmentNote(null)
        }
        setAttachments((prev) => prev.filter((_, i) => i !== index))
    }

    /** files pasted into the text: the same checks and chips as the file picker */
    const handlePaste = (event: React.ClipboardEvent) => {
        const files = Array.from(event.clipboardData?.files ?? [])
        // pasted text has no files: the text box takes it
        if (files.length === 0) return
        event.preventDefault()
        handleAuthCheck(() => addAttachments(files))
    }

    /** files dropped on the box: the same checks and chips as the file picker */
    const handleDrop = (event: React.DragEvent) => {
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (files.length === 0) return
        // without this the browser opens the file in place of the app
        event.preventDefault()
        handleAuthCheck(() => addAttachments(files))
    }

    /** lets the box take a drop of files */
    const handleDragOver = (event: React.DragEvent) => {
        if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault()
    }

    /** the session that takes the files: the open one, or one made for this first prompt */
    const sessionForFiles = async (prompt: string, options: PromptInputSubmitOptions) => {
        if (mode === 'chat') {
            if (!sessionId) throw new Error('The session is not ready. Send again in a moment.')
            return { id: sessionId, created: undefined }
        }
        // a retry with the same repository and payment source uses the session of the
        // first try. a change of those makes a new one, and the old one goes
        const key = JSON.stringify([
            options.repoUrl,
            options.branch,
            options.issueNumber,
            options.billingSource,
            options.model,
            options.provider,
        ])
        const pending = pendingSessionRef.current
        if (pending?.key === key) return { id: pending.session.id, created: pending.session }
        if (pending) {
            pendingSessionRef.current = null
            void sessionAPI.deleteSession(pending.session.id).catch((error: unknown) => {
                console.warn('[PromptBox] could not remove the unused session:', error)
            })
        }
        const session = await generationAPI.createPromptSession({ prompt, ...options })
        pendingSessionRef.current = { key, session }
        return { id: session.id, created: session }
    }

    /**
     * Stores the files of a prompt, in order. It gives the stored files and the session,
     * or null when a file was refused: then the box keeps its text and chips, the line
     * under it tells the server's reason, and the files stored before it are removed so
     * they do not count to the session cap.
     */
    const storeAttachments = async (prompt: string, options: PromptInputSubmitOptions) => {
        const files = attachments
        const stored: UploadedAttachment[] = []
        let targetId: string | null = null
        let current: File | null = null
        try {
            const target = await sessionForFiles(prompt, options)
            targetId = target.id
            for (const file of files) {
                current = file
                const info = await attachmentAPI.upload(target.id, file)
                stored.push({ id: info.id, name: info.name })
            }
            return { stored, session: target.created }
        } catch (error) {
            for (const file of stored) {
                if (!targetId) break
                void attachmentAPI.remove(targetId, file.id).catch((cleanupError: unknown) => {
                    console.warn('[PromptBox] could not remove a stored file:', cleanupError)
                })
            }
            // the session itself was refused (S2): the line under the box says why
            const refusal = repoRefusalOf(error)
            if (refusal) {
                setRepoNote(refusal)
                return null
            }
            const reason = errorText(error, 'Could not upload the file')
            if (attachmentNoteTimerRef.current) clearTimeout(attachmentNoteTimerRef.current)
            setRefusedAttachment(current)
            setAttachmentNote(current ? `${current.name}: ${reason}` : reason)
            return null
        }
    }

    // how much the model reasons, Low to Max. every prompt box shows the same level
    const selectedLevel = useModelSelection((state) => state.level)
    const handleSelectLevel = useCallback(
        (level: ReasoningLevel) => useModelSelection.getState().setLevel(level),
        []
    )

    /**
     * December credits on a Claude model: the one named, or the last one used on credits.
     * The level moves to the nearest one the model has
     */
    const handleSelectCredits = useCallback((model = '') => {
        useModelSelection.getState().select({ model, provider: WALLET_PROVIDER, source: 'CREDITS' })
        const picked = useModelSelection.getState()
        setSelectedModel(picked.model)
        setSelectedProvider(picked.provider)
        setSelectedSource('CREDITS')
    }, [])

    /** a Claude model on credits, or a model of one of the user's own keys */
    const handleSelectModel = useCallback(
        (model: string, provider?: string, source: BillingSource = 'OWN_KEY') => {
            if (source !== 'OWN_KEY') {
                handleSelectCredits(model)
                return
            }
            setSelectedModel(model)
            setSelectedSource('OWN_KEY')
            if (provider) {
                setSelectedProvider(provider)
            }
            useModelSelection.getState().select({
                model,
                provider: provider ?? useModelSelection.getState().provider,
                source: 'OWN_KEY',
            })
        },
        [handleSelectCredits]
    )

    // follow changes made elsewhere (another prompt box, or "switch to december credits")
    useEffect(() => {
        if (initialModel) return
        return useModelSelection.subscribe((state) => {
            setSelectedModel(state.model)
            setSelectedProvider(state.provider)
            setSelectedSource(state.source)
        })
    }, [initialModel])

    // a new prompt starts on december credits. with no credits left and a saved key, it
    // starts on the first saved key's default model (runs from GitHub use the same rule),
    // until the user picks a model. a selection on a deleted key falls back to credits.
    const { data: defaultsProfile } = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        enabled: !!isAuthenticated,
    })
    const { data: byokData } = useByokList(!!isAuthenticated)

    useEffect(() => {
        if (!byokData) return
        const store = useModelSelection.getState()
        const credentials = byokData.credentials
        // "your keys" starts on the default model of the first key
        const first = credentials[0]

        if (
            selectedSource === 'OWN_KEY' &&
            !credentials.some((c) => c.provider === selectedProvider)
        ) {
            setSelectedModel(DEFAULT_SELECTION.model)
            setSelectedProvider(DEFAULT_SELECTION.provider)
            setSelectedSource('CREDITS')
            store.reset()
            return
        }

        if (
            !store.userChosen &&
            !initialModel &&
            typeof defaultsProfile?.creditBalance === 'number' &&
            defaultsProfile.creditBalance < MIN_START_BALANCE_IN_CENTS &&
            first &&
            selectedSource !== 'OWN_KEY'
        ) {
            const selection = {
                model: first.defaultModel,
                provider: first.provider,
                source: 'OWN_KEY' as const,
            }
            store.applyDefault(selection)
            setSelectedModel(selection.model)
            setSelectedProvider(selection.provider)
            setSelectedSource('OWN_KEY')
        }
    }, [byokData, defaultsProfile, initialModel, selectedProvider, selectedSource])

    const isControlled = value !== undefined
    const input = isControlled ? value : internalInput

    const handleAuthCheck = (action: () => void) => {
        if (!isAuthenticated && onOpenAuth) {
            onOpenAuth()
            return
        }
        action()
    }

    const handleInputChange = useCallback(
        (val: string) => {
            if (!isControlled) {
                setInternalInput(val)
            }
            onChange?.(val)
        },
        [isControlled, onChange]
    )

    useEffect(() => {
        if (!acceptPrefill) return
        const applyPrefill = () => {
            const prefill = takeHomePrefill()
            if (!prefill) return
            if (prefill.prompt !== undefined) handleInputChange(prefill.prompt)
            if (prefill.repo) {
                setSelectedRepos([prefill.repo])
                setSelectedBranch(prefill.branch || prefill.repo.defaultBranch || '')
            }
            // after the new-session reset and its own focus call
            setTimeout(() => {
                const el = textareaRef.current
                if (!el) return
                el.focus()
                el.setSelectionRange(el.value.length, el.value.length)
            }, 80)
        }
        applyPrefill()
        return onHomePrefill(applyPrefill)
    }, [acceptPrefill, handleInputChange])

    // the chips of a Home prompt follow its text: gone with "New session", back with a prompt
    // that was refused (HomeHero does the same with the text)
    useEffect(() => {
        if (!acceptPrefill) return
        const clear = () => setMentions(NO_MENTIONS)
        window.addEventListener('december:new-session', clear)
        const stopRestore = onRestoreHomePrompt(({ prompt, sessionIds }) => {
            const { sessions, secrets } = splitMentions(prompt, { fromBox: true })
            setMentions({
                sessions: sessions.flatMap((label, index) => {
                    const id = sessionIds[index]
                    return id ? [{ id, label }] : []
                }),
                secrets,
            })
        })
        return () => {
            window.removeEventListener('december:new-session', clear)
            stopRestore()
        }
    }, [acceptPrefill, setMentions])

    // a picture from the Computer's Select area (RC12-A): a file chip and its words, after
    // what is typed. refs, so the listener stays while the text changes
    const addFromScreenRef = useRef<(file: File, text: string) => void>(() => {})
    addFromScreenRef.current = (file: File, text: string) => {
        addAttachments([file])
        const typed = input.trimEnd()
        handleInputChange(typed ? `${typed} ${text}` : text)
        setTimeout(() => {
            const el = textareaRef.current
            if (!el) return
            el.focus()
            el.setSelectionRange(el.value.length, el.value.length)
        }, 0)
    }
    useEffect(
        () => onAddToPromptRequest(sessionId, (file, text) => addFromScreenRef.current(file, text)),
        [sessionId]
    )

    const handleSelect = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
        setCursorPosition((e.target as HTMLTextAreaElement).selectionStart)
    }

    const currentCursor = cursorPosition !== null ? cursorPosition : input.length
    const textBeforeCursor = input.slice(0, currentCursor)

    /**
     * writes the prompt text and puts the caret at the given position. the caret is set
     * right after the new text is in the box, so a key typed next cannot land before it
     */
    const pendingCaretRef = useRef<number | null>(null)
    const placeCaret = useCallback((cursor: number) => {
        const el = textareaRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(cursor, cursor)
    }, [])
    const setInputAt = useCallback(
        (val: string, cursor: number) => {
            setCursorPosition(cursor)
            if (val === input) {
                // the text is already in the box
                placeCaret(cursor)
                return
            }
            pendingCaretRef.current = cursor
            handleInputChange(val)
        },
        [handleInputChange, input, placeCaret]
    )
    useLayoutEffect(() => {
        if (pendingCaretRef.current === null) return
        const cursor = pendingCaretRef.current
        pendingCaretRef.current = null
        placeCaret(cursor)
    }, [input, placeCaret])

    // choices for /model and /effort. they change the same state as the footer
    const pickModel = useCallback(
        (model: string, provider: string) => () => {
            handleSelectModel(model, provider, 'OWN_KEY')
            onModelChange?.(model, provider)
        },
        [handleSelectModel, onModelChange]
    )
    const isOnCredits = selectedSource !== 'OWN_KEY'

    // the levels the picked model has; none for a model with no reasoning control
    const slashEffortOptions = useMemo<SlashPickOption[]>(
        () =>
            levelsForModel(selectedProvider, selectedModel).map((level) => ({
                id: level,
                label: REASONING_LABELS[level],
                selected: selectedLevel === level,
                pick: () => handleSelectLevel(level),
            })),
        [selectedProvider, selectedModel, selectedLevel, handleSelectLevel]
    )

    // December credits run Claude: the Claude models of the wallet
    const walletModelOptions = useMemo<SlashPickOption[]>(
        () =>
            WALLET_MODELS.map((model) => ({
                id: model.id,
                label: model.label,
                selected: isOnCredits && selectedModel === model.id,
                pick: () => handleSelectCredits(model.id),
            })),
        [isOnCredits, selectedModel, handleSelectCredits]
    )

    const keyModelOptions = useMemo<SlashPickOption[]>(
        () =>
            (byokData?.credentials || []).flatMap((credential) => {
                const providerName =
                    byokData?.providers.find((p) => p.id === credential.provider)?.name ||
                    credential.provider
                // as in the model menu: named, newest first, and only the models that can
                // run (a search by id still finds a dated copy in the menu)
                return visibleModelRecords(credentialRecords(credential), '', undefined)
                    .filter(isPickableModel)
                    .map((record) => ({
                        id: `${credential.provider}:${record.value}`,
                        label: record.label,
                        hint: providerName,
                        selected:
                            !isOnCredits &&
                            selectedProvider === credential.provider &&
                            selectedModel === record.value,
                        pick: pickModel(record.value, credential.provider),
                    }))
            }),
        [byokData, isOnCredits, selectedModel, selectedProvider, pickModel]
    )
    const slashModelOptions = isOnCredits ? walletModelOptions : keyModelOptions

    const slash = useSlashMenu({
        input,
        cursor: currentCursor,
        scope: mode === 'chat' ? 'session' : 'home',
        sessionId: mode === 'chat' ? sessionId : undefined,
        isAuthenticated,
        onOpenAuth,
        setInput: setInputAt,
        modelOptions: slashModelOptions,
        effortOptions: slashEffortOptions,
    })

    const reposMatch = textBeforeCursor?.match(/@repos?:([^\s]*)$/)
    const isReposTriggered = !!reposMatch
    const repoSearchQuery = reposMatch ? reposMatch[1].toLowerCase() : ''

    const sessionsMatch = textBeforeCursor?.match(/@sessions?:([^\s]*)$/)
    const isSessionsTriggered = !!sessionsMatch
    const sessionsSearchQuery = sessionsMatch ? sessionsMatch[1].toLowerCase() : ''

    const secretsMatch = textBeforeCursor?.match(/@secrets?:([^\s]*)$/)
    const isSecretsTriggered = !!secretsMatch
    const secretsSearchQuery = secretsMatch ? secretsMatch[1].toLowerCase() : ''

    const isAnySubMenuTriggered = isReposTriggered || isSessionsTriggered || isSecretsTriggered

    const atMatch = textBeforeCursor?.match(/@([a-zA-Z0-9_-]*)$/)
    const isAtTriggered = !!atMatch && !atMatch[0].includes(':') && !isAnySubMenuTriggered
    const atSearchQuery = isAtTriggered ? atMatch[1].toLowerCase() : ''

    const modeProviders =
        mode === 'chat' ? MENTION_PROVIDERS.filter((p) => p.id !== 'repos') : MENTION_PROVIDERS
    const filteredProviders = modeProviders.filter(
        (p) =>
            p.title.toLowerCase().includes(atSearchQuery) ||
            p.id.toLowerCase().includes(atSearchQuery)
    )

    const { data: profile } = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        enabled: isReposTriggered && !!isAuthenticated,
    })

    const { data: quickInfo } = useQuery({
        queryKey: ['quickinfo'],
        queryFn: profileAPI.getQuickInfo,
        enabled: isReposTriggered && !!isAuthenticated,
    })

    const hasGithub = Boolean(
        profile?.githubAppInstall || profile?.githubConnected || quickInfo?.githubConnected
    )

    const githubConnectUrl = profileAPI.getGithubConnectUrl()

    const { repos, isLoading: isReposLoading } = useConnectedRepos({
        enabled: isReposTriggered && !!isAuthenticated,
        isGithubConnected: hasGithub,
    })
    // a picked repository starts on its default branch; the branch picker changes it. an
    // unknown default stays empty: the server saves the repo's real default branch (S4)
    const startBranchFor = (repo: { defaultBranch?: string | null }) =>
        setSelectedBranch(repo.defaultBranch || '')
    // the "Connect GitHub" hint shows only without GitHub
    const isGithubConnected = hasGithub

    const filteredRepos = repos.filter(
        (repo) =>
            repo.name.toLowerCase().includes(repoSearchQuery) ||
            repo.owner.login.toLowerCase().includes(repoSearchQuery)
    )

    // S6: a full issue link shows as a chip. with a repo picked, only an issue of that repo
    const typedRefs = parsePromptRefs(input || '')
    const typedIssue = typedRefs.issue
    const pickedRepo = selectedRepos[0]
    const issueOfPickedRepo =
        !pickedRepo ||
        (typedIssue &&
            `${typedIssue.owner}/${typedIssue.repo}`.toLowerCase() ===
                `${pickedRepo.owner?.login}/${pickedRepo.name}`.toLowerCase())
    const issueChip =
        typedIssue && issueOfPickedRepo && typedIssue.url !== dismissedIssueUrl
            ? {
                  label: `Issue #${typedIssue.number}`,
                  url: typedIssue.url,
                  number: typedIssue.number,
              }
            : null
    const dismissIssue = () => {
        if (typedIssue) setDismissedIssueUrl(typedIssue.url)
    }

    // a new session with a repo: its computer is made ready while the prompt is typed
    const warmRepoUrl: string | undefined = pickedRepo?.htmlUrl || pickedRepo?.cloneUrl
    useWarmComputer({
        enabled: mode !== 'chat' && !!isAuthenticated,
        prompt: input || '',
        target: warmRepoUrl
            ? {
                  repoUrl: warmRepoUrl,
                  provider: pickedRepo.provider ?? 'GITHUB',
                  branch: typedRefs.branch || selectedBranch.trim() || undefined,
                  billingSource: selectedSource,
                  ...(selectedSource === 'OWN_KEY' ? { keyProvider: selectedProvider } : {}),
              }
            : null,
    })

    // S7: the web picks GitHub repos only. a GitLab link is not read as the repo
    const gitlabNote = gitlabRepoIn(input || '') ? 'GitLab repos work from the CLI.' : null

    // a new repo or branch is a new try: the last refusal no longer holds
    useEffect(() => {
        setRepoNote(null)
    }, [selectedRepos, selectedBranch])

    const { data: sessionsData, isLoading: isSessionsLoading } = useQuery({
        queryKey: ['sessions', 'mention'],
        queryFn: () => sessionAPI.getSessions({ limit: 30 }),
        enabled: isSessionsTriggered && !!isAuthenticated,
    })

    // the open session is never mentioned in itself
    const sessions = (sessionsData?.sessions || []).filter(
        (session) => mode !== 'chat' || session.id !== sessionId
    )
    const filteredSessions = sessions.filter(
        (session) =>
            (session.title || 'Untitled session').toLowerCase().includes(sessionsSearchQuery) ||
            (session.lastMessage || '').toLowerCase().includes(sessionsSearchQuery)
    )

    const { data: secretsData, isLoading: isSecretsLoading } = useQuery({
        queryKey: SECRETS_MENTION_KEY,
        queryFn: secretsAPI.getSecrets,
        enabled: isSecretsTriggered && !!isAuthenticated,
    })

    const secrets = uniqueSecretNames(secretsData?.secrets || [])
    const filteredSecrets = secrets.filter((secret) =>
        secret.name.toLowerCase().includes(secretsSearchQuery)
    )

    useEffect(() => {
        setSelectedIndex(0)
    }, [
        atSearchQuery,
        repoSearchQuery,
        sessionsSearchQuery,
        secretsSearchQuery,
        isAtTriggered,
        isReposTriggered,
        isSessionsTriggered,
        isSecretsTriggered,
    ])

    useEffect(() => {
        setForceClose(false)
    }, [input])

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setForceClose(true)
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    useEffect(() => {
        const isAnyDropdownOpen =
            isAtTriggered || isReposTriggered || isSessionsTriggered || isSecretsTriggered
        if (isAnyDropdownOpen && textareaRef.current) {
            const rect = cssRect(textareaRef.current)
            const spaceBelow = viewportSize().height - rect.bottom
            if (spaceBelow < 320 && rect.top > spaceBelow) {
                setDropdownPosition('top')
            } else {
                setDropdownPosition('bottom')
            }
        }
    }, [isAtTriggered, isReposTriggered, isSessionsTriggered, isSecretsTriggered])

    useEffect(() => {
        if (dropdownRef.current) {
            const activeEl = dropdownRef.current.querySelector(
                '.dropdown-item-active'
            ) as HTMLElement
            if (activeEl) {
                activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
            }
        }
    }, [selectedIndex])

    useEffect(() => {
        if (textareaRef.current) {
            const container = document.getElementById('main-scroll-container')
            const scrollPos = container?.scrollTop

            textareaRef.current.style.height = '0px'
            const scrollHeight = textareaRef.current.scrollHeight

            textareaRef.current.style.height = `${Math.min(scrollHeight, 400)}px`
            textareaRef.current.style.overflowY = scrollHeight >= 400 ? 'auto' : 'hidden'

            if (container && scrollPos !== undefined) {
                container.scrollTop = scrollPos
            }

            if (
                (input?.endsWith('@repos:') ||
                    input?.endsWith('@sessions:') ||
                    input?.endsWith('@secrets:')) &&
                document.activeElement !== textareaRef.current
            ) {
                textareaRef.current.focus()
                const len = input.length
                textareaRef.current.setSelectionRange(len, len)
                setCursorPosition(len)
            }
        }
    }, [input])

    const handleSelectRepo = (repo: any) => {
        const newValue = (input || '').replace(/@repos?:[^\s]*$/, '')
        handleInputChange(newValue)
        // one repo per session (S5): another pick replaces the chip and its branch
        if (!selectedRepos.some((r) => repoKey(r) === repoKey(repo))) {
            setSelectedRepos([repo])
            startBranchFor(repo)
        }
        announceRepoPicked()
        textareaRef.current?.focus()
    }

    const handleRemoveRepo = (index: number) => {
        setSelectedRepos((prev) => {
            const next = prev.filter((_, i) => i !== index)
            if (next.length === 0) {
                setSelectedBranch('')
            }
            return next
        })
    }

    /** takes the "@sessions:word" being typed out of the text: the pick is a chip */
    const dropTypedMention = (pattern: RegExp) => {
        const before = textBeforeCursor.replace(pattern, '')
        if (before === textBeforeCursor) {
            textareaRef.current?.focus()
            return
        }
        setInputAt(before + input.slice(currentCursor), before.length)
    }

    const handleSelectSession = (session: { id: string; title?: string | null }) => {
        dropTypedMention(/@sessions?:[^\s]*$/)
        if (mentions.sessions.some((item) => item.id === session.id)) return
        if (mentions.sessions.length >= MAX_SESSION_MENTIONS) {
            showNote(`Up to ${MAX_SESSION_MENTIONS} sessions for each prompt.`)
            return
        }
        // one line: the title is a line of the sent message
        const label = session.title?.replace(/\s+/g, ' ').trim() || 'Untitled session'
        setMentions({ ...mentions, sessions: [...mentions.sessions, { id: session.id, label }] })
    }

    const handleSelectSecret = (secret: { name: string }) => {
        dropTypedMention(/@secrets?:[^\s]*$/)
        if (mentions.secrets.includes(secret.name)) return
        setMentions({ ...mentions, secrets: [...mentions.secrets, secret.name] })
    }

    const removeSession = (id: string) =>
        setMentions({
            ...mentions,
            sessions: mentions.sessions.filter((item) => item.id !== id),
        })

    const removeSecret = (name: string) =>
        setMentions({ ...mentions, secrets: mentions.secrets.filter((item) => item !== name) })

    /** Backspace on an empty box: removes the last one. false when there is none */
    const popMention = (): boolean => {
        const secret = mentions.secrets.at(-1)
        const session = mentions.sessions.at(-1)
        if (secret) removeSecret(secret)
        else if (session) removeSession(session.id)
        else return false
        return true
    }

    // the lists open from the text before the caret, so a picked "@secrets:" (or repos:,
    // sessions:) puts the caret after it. the text alone left the caret where "@" was typed
    /** a row of the @ menu: its "@repos:" in place of the "@word" being typed */
    const handlePickProvider = (trigger: string) => {
        const next = (input || '').replace(/@[a-zA-Z0-9_-]*$/, `@${trigger}`)
        setInputAt(next, next.length)
    }

    /** a row of the + menu: its "@repos:" after the text */
    const handleOptionSelect = (trigger: string) => {
        const text = input || ''
        const next = `${text}${text && !text.endsWith(' ') ? ' ' : ''}@${trigger}`
        setInputAt(next, next.length)
    }

    const handleSubmit = (event?: React.FormEvent) => {
        event?.preventDefault()
        handleAuthCheck(() => {
            // the picked model: a Claude model on December credits, a key's model on a key
            const ownKeyModel = { model: selectedModel, provider: selectedProvider }

            // a command typed in full (/compact keep the plan) runs here and is not sent
            const command = slash.trySubmitCommand(input || '')
            if (command && !command.rewrite) {
                if (command.clear) {
                    if (!isControlled) setInternalInput('')
                    onChange?.('')
                }
                // /review: a new session runs the review prompt on the picked source
                if (command.submit && !isLoading) {
                    onSubmit(command.submit.prompt, {
                        ...ownKeyModel,
                        billingSource: selectedSource,
                        ...command.submit.options,
                    })
                }
                return
            }

            // "/plan <goal>" and "/<skill> <text>" send the text after the command
            const rewrite = command?.rewrite
            const text = rewrite?.prompt ?? (input || '')

            const hasContent =
                Boolean(text.trim()) || selectedRepos.length > 0 || hasMentions(mentions)
            if (!hasContent || isLoading) return
            // a send that still stores its files is not sent twice
            if (isUploadingRef.current) return

            let finalPrompt = text
            let repoUrl: string | undefined
            let branch: string | undefined
            let issueNumber: number | undefined

            if (selectedRepos.length > 0) {
                const primaryRepo = selectedRepos[0]
                repoUrl = primaryRepo.htmlUrl || primaryRepo.cloneUrl
                // empty: the server picks the repo's default branch (S4)
                branch = selectedBranch.trim() || undefined
                // the session carries the repo, and the agent's environment names it (R1-a):
                // the message shows only what was typed. a send with a repo and no text
                // still says which repo
                if (!finalPrompt.trim()) {
                    finalPrompt = selectedRepos
                        .map((r) => r.htmlUrl || r.cloneUrl || r.name)
                        .join('\n')
                }
            } else {
                const urlMatch = text.match(/https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)/i)
                if (urlMatch) {
                    repoUrl = urlMatch[0]
                }
            }

            // the chips go as lines after the text, for the agent and for the chat
            finalPrompt = withMentions(finalPrompt, {
                sessions: mentions.sessions.map((item) => item.label),
                secrets: mentions.secrets,
            })

            // only clear forms (S6): @branch:x and the issue whose chip shows
            const typedBranch = parsePromptRefs(text).branch
            if (typedBranch) branch = typedBranch
            if (issueChip) issueNumber = issueChip.number

            const config = usePromptConfig.getState()
            const configValues = config.values
            const skills =
                rewrite?.skill && !slash.pickedSkills.includes(rewrite.skill)
                    ? [...slash.pickedSkills, rewrite.skill]
                    : slash.pickedSkills
            const isNewSession = mode !== 'chat'
            // a new session starts with the + menu switches. an open session sends its own
            // with each message, once they are loaded, so a change holds from this message
            const sessionSwitches =
                !isNewSession && sessionId ? config.sessionSwitches[sessionId] : undefined
            const switches = isNewSession
                ? {
                      ...(config.pluginsOff.length > 0
                          ? { disabledPlugins: config.pluginsOff }
                          : {}),
                      ...(config.mcpsOff.length > 0 ? { disabledMcps: config.mcpsOff } : {}),
                  }
                : sessionSwitches
                  ? {
                        disabledPlugins: sessionSwitches.pluginsOff,
                        disabledMcps: sessionSwitches.mcpsOff,
                    }
                  : {}
            const sessionMentions = mentions.sessions.map((item) => item.id)
            const submitOptions: PromptInputSubmitOptions = {
                repoUrl,
                branch,
                issueNumber,
                ...ownKeyModel,
                billingSource: selectedSource,
                runConfig: {
                    planFirst: rewrite?.planFirst || configValues.planFirst,
                    // how much the model reasons
                    effort: selectedLevel,
                    ...(skills.length > 0 ? { skills } : {}),
                    ...switches,
                    ...(sessionMentions.length > 0 ? { sessionMentions } : {}),
                },
            }

            const send = (options: PromptInputSubmitOptions) => {
                onSubmit(finalPrompt, options)
                setAttachments([])
                setRefusedAttachment(null)
                setAttachmentNote(null)
                setRepoNote(null)
                setDismissedIssueUrl(null)
                if (!isControlled) setInternalInput('')
                onChange?.('')
                setSelectedRepos([])
                setSelectedBranch('')
                setMentions(NO_MENTIONS)
                slash.clearChips()
                // a new session starts from the saved configuration. a running session keeps its own
                if (isNewSession) usePromptConfig.getState().reset()
                if (textareaRef.current) textareaRef.current.style.height = 'auto'
            }

            setRepoNote(null)
            if (attachments.length === 0 && !(isNewSession && repoUrl)) {
                send(submitOptions)
                return
            }

            // S2: a new session with a repo is made here first, so a repo or branch the server
            // refuses keeps the text and chips, with one line under the box
            if (attachments.length === 0) {
                isUploadingRef.current = true
                setIsUploading(true)
                void sessionForFiles(finalPrompt, submitOptions)
                    .then(
                        (target) => {
                            pendingSessionRef.current = null
                            send({
                                ...submitOptions,
                                ...(target.created ? { session: target.created } : {}),
                            })
                        },
                        (error: unknown) => {
                            const refusal = repoRefusalOf(error)
                            if (refusal) {
                                setRepoNote(refusal)
                                return
                            }
                            // any other failure is shown the usual way, after the send
                            send(submitOptions)
                        }
                    )
                    .finally(() => {
                        isUploadingRef.current = false
                        setIsUploading(false)
                    })
                return
            }

            // the files go to the server first. nothing is cleared or sent until all are stored
            isUploadingRef.current = true
            setIsUploading(true)
            void storeAttachments(finalPrompt, submitOptions)
                .then((result) => {
                    if (!result) return
                    pendingSessionRef.current = null
                    send({
                        ...submitOptions,
                        attachments: result.stored,
                        ...(result.session ? { session: result.session } : {}),
                    })
                })
                .finally(() => {
                    isUploadingRef.current = false
                    setIsUploading(false)
                })
        })
    }

    const handleKeyDown = (event: React.KeyboardEvent) => {
        if (slash.onKeyDown(event)) return

        const isDropdownOpen =
            isAtTriggered || isReposTriggered || isSessionsTriggered || isSecretsTriggered

        const currentOptionsCount = isReposTriggered
            ? Math.min(filteredRepos.length, 10)
            : isSessionsTriggered
              ? Math.min(filteredSessions.length, 10)
              : isSecretsTriggered
                ? Math.min(filteredSecrets.length, 10)
                : isAtTriggered
                  ? filteredProviders.length
                  : 0

        if (isDropdownOpen && currentOptionsCount > 0 && !forceClose) {
            if (event.key === 'ArrowDown') {
                event.preventDefault()
                setSelectedIndex((prev) => (prev + 1) % currentOptionsCount)
                return
            }
            if (event.key === 'ArrowUp') {
                event.preventDefault()
                setSelectedIndex((prev) => (prev - 1 + currentOptionsCount) % currentOptionsCount)
                return
            }
            if (event.key === 'Enter') {
                event.preventDefault()
                if (isReposTriggered) {
                    const repo = filteredRepos[selectedIndex]
                    if (repo) handleSelectRepo(repo)
                } else if (isSessionsTriggered) {
                    const session = filteredSessions[selectedIndex]
                    if (session) handleSelectSession(session)
                } else if (isSecretsTriggered) {
                    const secret = filteredSecrets[selectedIndex]
                    if (secret) handleSelectSecret(secret)
                } else if (isAtTriggered) {
                    const provider = filteredProviders[selectedIndex]
                    if (provider) handlePickProvider(provider.trigger)
                }
                return
            }
        }

        if (event.key === 'Backspace' && !input) {
            // the last chip goes first: sessions and secrets, commands, then the repos
            if (popMention()) return
            if (slash.popChip()) return
            if (selectedRepos.length > 0) {
                setSelectedRepos((prev) => prev.slice(0, -1))
                return
            }
        }

        if (event.key === 'Enter' && !event.shiftKey) {
            // "Send with Ctrl + Enter" (Settings, Preferences): a plain Enter is a new line
            const sendKey = usePreferences.getState().sendKey
            if (sendKey === 'mod-enter' && !event.ctrlKey && !event.metaKey) return
            event.preventDefault()
            handleSubmit()
        }
    }

    const handleVoiceTranscript = useCallback(
        (text: string) => {
            if (!isVoiceActiveRef.current) {
                voiceBaseRef.current = isControlled ? value || '' : internalInput
                isVoiceActiveRef.current = true
            }
            const base = voiceBaseRef.current
            const separator = base && !base.endsWith(' ') ? ' ' : ''
            const newValue = base + separator + text
            handleInputChange(newValue)
        },
        [isControlled, value, internalInput, handleInputChange]
    )

    const handleVoiceStateChange = useCallback((isListening: boolean) => {
        if (!isListening) {
            isVoiceActiveRef.current = false
        }
    }, [])

    /** review C5: a microphone the browser blocks says so in the grey line over the box */
    const handleVoiceError = useCallback((error: string) => {
        if (error !== 'not-allowed' && error !== 'service-not-allowed') return
        if (attachmentNoteTimerRef.current) clearTimeout(attachmentNoteTimerRef.current)
        setAttachmentNote('Microphone is blocked in the browser')
        attachmentNoteTimerRef.current = setTimeout(() => setAttachmentNote(null), 5000)
    }, [])

    return {
        /** there is something to send. the repository alone keeps the Send button grey */
        hasInput: Boolean(input?.trim()) || hasMentions(mentions),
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
        handleVoiceError,
        handleAuthCheck,
        selectedModel,
        setSelectedModel,
        selectedProvider,
        setSelectedProvider,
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
        addAttachments,
        removeAttachment,
        handlePaste,
        handleDrop,
        handleDragOver,
    }
}

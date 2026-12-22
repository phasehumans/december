import { parsePullRequestUrl, buildReviewPrompt } from '@december/shared/review'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { REMOVED_COMMANDS, SLASH_COMMANDS } from './commands'
import {
    buildSlashItems,
    findPickOption,
    listSlashCommands,
    parseArgCommand,
    parseSlashToken,
    parseTypedCommand,
    replaceSlashToken,
    type SlashItem,
    type SlashSkill,
} from './slashModel'

import type { SlashCommand, SlashScope } from './commands'
import type { PromptInputSubmitOptions } from '@/features/home/types'

import { useAppStore } from '@/app/store'
import { usePromptBoxConnections } from '@/features/home/api/promptBoxConnections'
import { selectPluginsOff, usePromptConfig } from '@/features/home/promptConfig'
import { profileAPI } from '@/features/profile/api/profile'
import { sessionAPI } from '@/features/sessions/api/session'
import { ApiError } from '@/shared/api/client'
import { OPEN_SESSION_EVENT } from '@/shared/lib/appEvents'
import { formatTokenCount } from '@/shared/lib/format'

/** one row of a list that a command shows in the menu (/model, /effort, /context) */
export interface SlashPickOption {
    id: string
    label: string
    hint?: string
    selected?: boolean
    /** what Enter or a click does. a row with no pick only shows a fact */
    pick?: () => void
}

interface SlashSubMenu {
    title: string
    options: SlashPickOption[]
    emptyLabel?: string
    /** a longer answer shown above the rows (/btw, /compact) */
    text?: string
    loading?: boolean
}

/** a command typed in full and sent with Enter */
export interface SlashSubmitResult {
    /** empty the box */
    clear: boolean
    /** send this prompt instead, as a normal prompt (/review on Home) */
    submit?: { prompt: string; options: Partial<PromptInputSubmitOptions> }
    /**
     * send the text after the command the usual way, with the files, repos and chips of the
     * box: "/plan <goal>" plans it first, "/<skill> <text>" adds the skill
     */
    rewrite?: { prompt: string; planFirst?: boolean; skill?: string }
}

// commands that take text after the name, sent with Enter
const TYPED_COMMANDS = new Set(['compact', 'btw', 'review', 'learn', 'permissions'])

const errorText = (error: unknown, fallback: string) =>
    error instanceof ApiError && error.message ? error.message : fallback

interface SlashChip {
    id: string
    label: string
}

type SubKind = 'model' | 'effort'

interface UseSlashMenuArgs {
    input: string
    /** caret position in the input */
    cursor: number
    scope: SlashScope
    /** the open session: its own plugin switches take its skills out */
    sessionId?: string
    isAuthenticated?: boolean
    onOpenAuth?: () => void
    /** writes the prompt text and puts the caret at the given position */
    setInput: (value: string, cursor: number) => void
    /** choices for /model and /effort, built by the prompt controller */
    modelOptions: SlashPickOption[]
    effortOptions: SlashPickOption[]
}

const NOTE_MS = 2500
const SUB_TITLES: Record<SubKind, string> = {
    model: 'Model',
    effort: 'Effort',
}

/**
 * The slash menu of a prompt box: which rows show, which one is selected, and what a
 * pick does. The skills are the ones turned on for the account.
 */
export const useSlashMenu = ({
    input,
    cursor,
    scope,
    sessionId,
    isAuthenticated,
    onOpenAuth,
    setInput,
    modelOptions,
    effortOptions,
}: UseSlashMenuArgs) => {
    const queryClient = useQueryClient()

    // D10: the skills list is read once the person starts writing (a / or any text), not on
    // every prompt box mount; once read it stays on, so the list does not blink
    const [wantsSkills, setWantsSkills] = useState(false)
    if (!wantsSkills && input.length > 0) setWantsSkills(true)
    const connections = usePromptBoxConnections(Boolean(isAuthenticated) && wantsSkills)
    const pluginsOff = usePromptConfig(selectPluginsOff(sessionId))
    const planFirst = usePromptConfig((s) => s.values.planFirst)
    const setConfigValue = usePromptConfig((s) => s.setValue)

    // a plugin switched off for this session takes its skills out of the list
    const skills = useMemo<SlashSkill[]>(
        () =>
            connections.skills.filter(
                (skill) => !(skill.plugin && pluginsOff.includes(skill.plugin))
            ),
        [connections.skills, pluginsOff]
    )

    const [selectedIndex, setSelectedIndex] = useState(0)
    const [subKind, setSubKind] = useState<SubKind | null>(null)
    const [dismissedInput, setDismissedInput] = useState<string | null>(null)
    const [skillChips, setSkillChips] = useState<string[]>([])
    const [helpTab, setHelpTab] = useState<'commands' | 'shortcuts' | null>(null)
    const [note, setNote] = useState<string | null>(null)
    // the answer of a command that asked the server (/context, /rewind, /btw ...)
    const [result, setResult] = useState<SlashSubMenu | null>(null)
    const noteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    // an answer that comes after the menu was closed does not open it again
    const resultIdRef = useRef(0)

    const token = useMemo(() => parseSlashToken(input.slice(0, cursor)), [input, cursor])
    const hasToken = token !== null
    const query = token?.query ?? ''

    // no choices stay open after the menu closes
    useEffect(() => {
        if (!hasToken) setSubKind(null)
    }, [hasToken])

    // Esc or a click outside closes the menu for this text only. without this, a "/" closed
    // once would keep every later "/" closed too
    useEffect(() => {
        setDismissedInput((dismissed) => (dismissed === input ? dismissed : null))
    }, [input])

    const items = useMemo<SlashItem[]>(() => {
        if (!token) return []
        return buildSlashItems({ token, scope, skills })
    }, [token, scope, skills])

    const addSkillChip = useCallback(
        (name: string) => setSkillChips((prev) => (prev.includes(name) ? prev : [...prev, name])),
        []
    )

    const sub = useMemo<SlashSubMenu | null>(() => {
        if (result) return result
        if (!subKind) return null
        const title = SUB_TITLES[subKind]
        if (subKind === 'model') return { title, options: modelOptions }
        return { title, options: effortOptions }
    }, [result, subKind, modelOptions, effortOptions])

    // a slash in the middle of a sentence only opens the menu when something matches
    const isOpen =
        result !== null ||
        (token !== null &&
            dismissedInput !== input &&
            (subKind !== null || token.atStart || items.length > 0))

    // a command picked from the + menu types its name and selects a choice in one step.
    // the name is a new query, and this flag keeps that choice selected
    const keepIndexRef = useRef(false)
    useEffect(() => {
        if (keepIndexRef.current) {
            keepIndexRef.current = false
            return
        }
        setSelectedIndex(0)
    }, [query])

    useEffect(
        () => () => {
            if (noteTimerRef.current) clearTimeout(noteTimerRef.current)
        },
        []
    )

    const flash = useCallback((text: string) => {
        setNote(text)
        if (noteTimerRef.current) clearTimeout(noteTimerRef.current)
        noteTimerRef.current = setTimeout(() => setNote(null), NOTE_MS)
    }, [])

    /** takes the slash word out of the text (or swaps it) and returns the new text */
    const takeToken = (replacement = '') => {
        if (!token) return input
        const next = replaceSlashToken(input, cursor, token, replacement)
        setInput(next.value, next.cursor)
        return next.value
    }

    const activeSessionId = () => useAppStore.getState().activeProjectId

    /** shows a command's answer in the menu: "Loading…" first, then the rows */
    const showResult = (title: string, load: () => Promise<Omit<SlashSubMenu, 'title'>>) => {
        setSubKind(null)
        setSelectedIndex(0)
        setResult({ title, options: [], loading: true, emptyLabel: 'Loading…' })
        resultIdRef.current += 1
        const resultId = resultIdRef.current
        load()
            .then((loaded) => {
                if (resultIdRef.current === resultId) setResult({ title, ...loaded })
            })
            .catch((error: unknown) => {
                console.error(`/${title.toLowerCase()} failed:`, error)
                if (resultIdRef.current !== resultId) return
                setResult({
                    title,
                    options: [],
                    emptyLabel: errorText(error, 'Something went wrong. Try again.'),
                })
            })
    }

    /** reloads the session (or opens another one) with its messages */
    const openSession = (sessionId: string) =>
        window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, { detail: { sessionId } }))

    const showContext = (sessionId: string) =>
        showResult('Context', async () => {
            const context = await sessionAPI.getContext(sessionId)
            return {
                options: [
                    {
                        id: 'used',
                        label: 'In use',
                        hint: context.limitTokens
                            ? `${formatTokenCount(context.usedTokens)} of ${formatTokenCount(context.limitTokens)} (${context.percent}%)`
                            : `${formatTokenCount(context.usedTokens)} tokens`,
                    },
                    { id: 'messages', label: 'Messages', hint: String(context.messages) },
                    ...(context.model
                        ? [{ id: 'model', label: 'Model', hint: context.model }]
                        : []),
                    { id: 'compact', label: 'Compact now', pick: () => runCompact(sessionId) },
                    { id: 'clear', label: 'Clear context', pick: () => runClear(sessionId) },
                ],
            }
        })

    const runCompact = (sessionId: string, focus?: string) =>
        showResult('Compact', async () => {
            const done = await sessionAPI.compactSession(sessionId, focus)
            openSession(sessionId)
            return {
                text: done.summary,
                options: [
                    {
                        id: 'used',
                        label: 'Context in use',
                        hint: `${formatTokenCount(done.context.usedTokens)} tokens`,
                    },
                ],
            }
        })

    const runClear = async (sessionId: string) => {
        try {
            await sessionAPI.clearSession(sessionId)
            flash('Context cleared. The next message starts fresh.')
        } catch (error) {
            flash(errorText(error, 'Clear failed.'))
        }
    }

    const runFork = async (sessionId: string) => {
        try {
            const { session } = await sessionAPI.forkSession(sessionId)
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
            openSession(session.id)
            flash('Forked. You are in the copy.')
        } catch (error) {
            flash(errorText(error, 'Fork failed.'))
        }
    }

    const showRewind = (sessionId: string) =>
        showResult('Rewind', async () => {
            const { turns } = await sessionAPI.getTurns(sessionId)
            return {
                emptyLabel: 'No messages to go back to',
                options: turns.map((turn) => ({
                    id: `turn:${turn.sequence}`,
                    label: turn.prompt.replace(/\s+/g, ' '),
                    pick: () => void runRewind(sessionId, turn.sequence),
                })),
            }
        })

    const runRewind = async (sessionId: string, sequence: number) => {
        try {
            const done = await sessionAPI.rewindSession(sessionId, sequence)
            openSession(sessionId)
            // the prompt goes back in the box, to edit and send again
            setInput(done.prompt, done.prompt.length)
            flash(done.filesRestored ? 'Rewound. Files restored.' : done.filesNote || 'Rewound.')
        } catch (error) {
            flash(errorText(error, 'Rewind failed.'))
        }
    }

    const showPermissions = () =>
        showResult('Blocked tools', async () => {
            const { rules } = await profileAPI.getToolDenyRules()
            return {
                emptyLabel: 'Nothing is blocked. /permissions <rule> blocks a tool.',
                options: rules.map((rule) => ({
                    id: `rule:${rule}`,
                    label: rule,
                    hint: 'Remove',
                    pick: () => void removeDenyRule(rule),
                })),
            }
        })

    const addDenyRule = async (rule: string) => {
        try {
            const { rules } = await profileAPI.getToolDenyRules()
            await profileAPI.updateToolDenyRules([...rules, rule])
            flash(`Blocked: ${rule}`)
        } catch (error) {
            flash(errorText(error, 'Could not save the rule.'))
        }
    }

    const removeDenyRule = async (rule: string) => {
        try {
            const { rules } = await profileAPI.getToolDenyRules()
            await profileAPI.updateToolDenyRules(rules.filter((item) => item !== rule))
            showPermissions()
        } catch (error) {
            flash(errorText(error, 'Could not remove the rule.'))
        }
    }

    const askSideQuestion = (sessionId: string, question: string) =>
        showResult('btw', async () => {
            const { answer } = await sessionAPI.askSideQuestion(sessionId, question)
            return { text: answer, options: [] }
        })

    /** the commands that work on the open session and take no text */
    const runAction = (name: string) => {
        const sessionId = activeSessionId()
        if (!sessionId || scope !== 'session') return
        if (name === 'context') showContext(sessionId)
        else if (name === 'clear') void runClear(sessionId)
        else if (name === 'fork') void runFork(sessionId)
        else if (name === 'rewind') showRewind(sessionId)
    }

    const choicesOf = (kind: SubKind): SlashPickOption[] =>
        kind === 'model' ? modelOptions : effortOptions

    const openSub = (kind: SubKind, options: SlashPickOption[]) => {
        setSubKind(kind)
        // the choices open with the current value selected
        setSelectedIndex(
            Math.max(
                0,
                options.findIndex((option) => option.selected)
            )
        )
    }

    const selectCommand = (command: SlashCommand) => {
        if (command.kind === 'model') return openSub('model', modelOptions)
        if (command.kind === 'effort') return openSub('effort', effortOptions)
        if (TYPED_COMMANDS.has(command.name)) {
            // the text after the command is typed and sent with Enter
            takeToken(`/${command.name} `)
            return
        }
        takeToken()
        runNow(command)
    }

    /** runs a command that needs no choice and no text */
    const runNow = (command: SlashCommand) => {
        if (command.kind === 'plan') {
            setConfigValue('planFirst', true)
            return
        }
        if (command.kind === 'help') {
            setHelpTab('commands')
            return
        }
        runAction(command.name)
    }

    const selectItem = (item: SlashItem | undefined) => {
        if (!item) return
        if (!isAuthenticated) {
            onOpenAuth?.()
            return
        }
        if (item.type === 'skill') {
            takeToken()
            addSkillChip(item.name)
            return
        }
        selectCommand(item.command)
    }

    const selectOption = (option: SlashPickOption | undefined) => {
        if (!option?.pick) return
        // a pick can show a new answer (Remove in /permissions), so the old one goes first
        setResult(null)
        option.pick()
        setSubKind(null)
        takeToken()
    }

    const back = () => {
        resultIdRef.current += 1
        setResult(null)
        setSubKind(null)
        setSelectedIndex(0)
    }

    const dismiss = useCallback(() => {
        resultIdRef.current += 1
        setResult(null)
        setDismissedInput(input)
    }, [input])

    /** types a slash and opens the menu, for the Commands row of the + menu */
    const open = () => {
        const base = input || ''
        const endsWithSlash = token !== null && token.query === '' && cursor === base.length
        const separator = base && !/\s$/.test(base) ? ' ' : ''
        const value = endsWithSlash ? base : `${base}${separator}/`
        setDismissedInput(null)
        setSubKind(null)
        setInput(value, value.length)
    }

    /** puts a slash word in the box: over the slash word at the caret, or at the end */
    const typeWord = (word: string) => {
        const base = input || ''
        setDismissedInput(null)
        if (token) {
            const next = replaceSlashToken(base, cursor, token, word)
            setInput(next.value, next.cursor)
            return
        }
        const separator = base && !/\s$/.test(base) ? ' ' : ''
        const value = `${base}${separator}${word}`
        setInput(value, value.length)
    }

    /**
     * runs a command picked in the Commands list of the + menu. a command with choices
     * (/model, /effort) is typed in the box and its choices open in the slash menu
     */
    const runCommand = (command: SlashCommand) => {
        if (!isAuthenticated) {
            onOpenAuth?.()
            return
        }
        const { kind, name } = command
        if (kind === 'model' || kind === 'effort') {
            keepIndexRef.current = query !== name
            typeWord(`/${name}`)
            openSub(kind, choicesOf(kind))
            return
        }
        if (TYPED_COMMANDS.has(name)) {
            // the text after the command is typed and sent with Enter
            typeWord(`/${name} `)
            return
        }
        selectCommand(command)
    }

    /** true when the key was used by the menu */
    const onKeyDown = (event: React.KeyboardEvent): boolean => {
        if (!isOpen) return false
        const count = sub ? sub.options.length : items.length

        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (count === 0) return false
            event.preventDefault()
            const step = event.key === 'ArrowDown' ? 1 : -1
            setSelectedIndex((prev) => (prev + step + count) % count)
            return true
        }
        if (event.key === 'Enter' && !event.shiftKey) {
            if (sub) {
                event.preventDefault()
                selectOption(sub.options[selectedIndex])
                return true
            }
            // nothing matched: the text goes out as a normal prompt
            if (count === 0) return false
            event.preventDefault()
            selectItem(items[selectedIndex])
            return true
        }
        if (event.key === 'Escape') {
            event.preventDefault()
            if (sub) back()
            else dismiss()
            return true
        }
        return false
    }

    /**
     * a command typed in full and sent (Enter after a space, or the send button). returns
     * null when the text is a normal prompt; /learn is one: the agent saves the lesson in
     * a turn.
     */
    const trySubmitCommand = (text: string): SlashSubmitResult | null => {
        const typed = parseTypedCommand(text)
        if (!typed) return null
        const { name, arg } = typed
        const command = SLASH_COMMANDS.find((item) => item.name === name)

        if (!command) {
            const skill = skills.find((item) => item.name.toLowerCase() === name)
            if (skill) {
                if (arg) return { clear: false, rewrite: { prompt: arg, skill: skill.name } }
                addSkillChip(skill.name)
                return { clear: true }
            }
            // a command the web does not have is not a message for the agent. with text
            // after it ("/new idea for the cart") it is a normal prompt
            if (REMOVED_COMMANDS.has(name) && !arg) {
                flash(`No /${name} command. Type /help for the list.`)
                return { clear: false }
            }
            return null
        }

        const { kind } = command
        const hasChoices = kind === 'model' || kind === 'effort'
        // text after a command that takes none is a normal prompt
        if (arg && !command.args && !hasChoices) return null
        if (!command.scopes.includes(scope)) {
            flash(
                scope === 'home'
                    ? `Open a session to use /${typed.name}.`
                    : `/${typed.name} works on Home only.`
            )
            return { clear: false }
        }
        if (kind === 'plan' && arg) {
            return { clear: false, rewrite: { prompt: arg, planFirst: true } }
        }
        if (kind === 'model' || kind === 'effort') {
            const choice = arg ? findPickOption(choicesOf(kind), arg) : undefined
            if (choice?.pick) {
                choice.pick()
                return { clear: true }
            }
            // no choice with that name: the list opens
            keepIndexRef.current = query !== name
            setDismissedInput(null)
            setInput(`/${name}`, name.length + 1)
            openSub(kind, choicesOf(kind))
            return { clear: false }
        }
        if (!TYPED_COMMANDS.has(name)) {
            runNow(command)
            return { clear: true }
        }

        const review = parseArgCommand(text, 'review')
        if (review) {
            const parsed = parsePullRequestUrl(review.arg)
            if (!parsed) {
                flash('Paste a pull request link after /review.')
                return { clear: false }
            }
            // a new session that reviews the pull request. it opens none: a session opens a
            // pull request only when the user asks for one
            return {
                clear: true,
                submit: {
                    prompt: buildReviewPrompt(parsed),
                    options: {
                        repoUrl: parsed.repoUrl,
                        runConfig: { planFirst: false },
                    },
                },
            }
        }

        // the blocked tools belong to the account: no session is needed
        const permissions = parseArgCommand(text, 'permissions')
        if (permissions) {
            if (permissions.arg) void addDenyRule(permissions.arg)
            else showPermissions()
            return { clear: true }
        }

        const sessionId = activeSessionId()
        if (!sessionId) return null

        const compact = parseArgCommand(text, 'compact')
        if (compact) {
            runCompact(sessionId, compact.arg || undefined)
            return { clear: true }
        }
        const btw = parseArgCommand(text, 'btw')
        if (btw) {
            if (!btw.arg) {
                flash('Add a question after /btw.')
                return { clear: false }
            }
            askSideQuestion(sessionId, btw.arg)
            return { clear: true }
        }
        return null
    }

    const chips = useMemo<SlashChip[]>(
        () => [
            ...(planFirst ? [{ id: 'plan', label: '/plan' }] : []),
            ...skillChips.map((name) => ({ id: `skill:${name}`, label: `/${name}` })),
        ],
        [planFirst, skillChips]
    )

    const removeChip = (id: string) => {
        if (id === 'plan') setConfigValue('planFirst', false)
        else setSkillChips((prev) => prev.filter((name) => `skill:${name}` !== id))
    }

    /** Backspace on an empty box: removes the last chip. false when there is none */
    const popChip = (): boolean => {
        const last = chips[chips.length - 1]
        if (!last) return false
        removeChip(last.id)
        return true
    }

    const clearChips = () => setSkillChips([])

    /** the commands this box can run, for the help panel */
    const commands = useMemo(() => listSlashCommands({ scope }), [scope])

    return {
        scope,
        isOpen,
        items,
        sub,
        selectedIndex,
        setSelectedIndex,
        selectItem,
        selectOption,
        back,
        dismiss,
        open,
        runCommand,
        onKeyDown,
        trySubmitCommand,
        chips,
        /** the names of the skill chips, sent with the prompt */
        pickedSkills: skillChips,
        removeChip,
        popChip,
        clearChips,
        addSkillChip,
        note,
        commands,
        helpTab,
        closeHelp: () => setHelpTab(null),
    }
}

export type SlashMenuState = ReturnType<typeof useSlashMenu>

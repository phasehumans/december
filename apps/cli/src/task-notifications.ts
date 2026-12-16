import type { BackgroundTask, TaskManager } from './task-manager'

const TAIL_LINES = 10
const TAIL_LINE_CHARS = 200
const COMMAND_CHARS = 80

/** tasks that end this close together make one turn */
export const TASK_BATCH_MS = 300
/** how often a start that was not possible (a turn runs, a menu is open) is tried again */
export const TASK_RETRY_MS = 500
/** turns that tasks may start one after another with no message from the user between them */
export const MAX_TASK_TURNS_IN_A_ROW = 25
/** how long a `december --print` run waits at its end for a command the model waits on */
export const HEADLESS_TASK_WAIT_MS = 10 * 60_000

const NOTE_OPEN = '<task-notification>'
const NOTE_CLOSE = '</task-notification>'

export interface TaskNotification {
    /** text added to the model's context at the start of its next turn */
    modelText: string
    /** one-line notice for the transcript */
    transcriptText: string
    tone: 'success' | 'error' | 'muted'
}

export interface TaskNotificationHandlers {
    /**
     * the old path: every note goes to agent.steer at once and nothing starts a turn.
     * Leave it out to use the queue (hookTaskNotifier and startTurn).
     */
    steer?: (text: string) => void
    /** shows the one-line notice to the user; optional in headless mode */
    notice?: (text: string, tone: TaskNotification['tone']) => void
    /** whether a turn may start now: the agent is idle and no prompt or menu is open */
    canStartTurn?: () => boolean
    /**
     * starts a turn with the notes as its input, as a prompt of the user does. False: the
     * turn did not start, and the notes stay in the queue.
     */
    startTurn?: (input: string) => boolean | void
    /** the session the agent is in. A task of another session starts no turn in this one */
    sessionKey?: () => string | undefined
}

export interface TaskNotifierOptions {
    batchMs?: number
    retryMs?: number
    maxTurnsInARow?: number
}

export interface TaskNotifier {
    /** removes the listeners and drops the timers */
    detach(): void
    /** notes that the model did not get yet */
    pendingCount(): number
    /** takes every queued note as one text for the model; '' when there is none */
    takePending(): string
    /** a queued note is of a task the agent started: the model should react to it */
    wantsTurn(): boolean
    /** nothing starts a turn until release(): the user stopped the agent, or a turn failed */
    hold(): void
    /** the user sent something: tasks may start turns again */
    release(): void
    isHeld(): boolean
    /**
     * For a run that ends with the turn (`december --print`): waits until a task the
     * model waits on ends, and gives its note. '' when there is no such task, or the run
     * was stopped. After `timeoutMs` it gives a note that says which tasks still run.
     */
    waitForAwaitedTasks(timeoutMs: number, signal?: AbortSignal): Promise<string>
}

function formatElapsed(ms: number): string {
    const secs = Math.floor(Math.max(0, ms) / 1000)
    if (secs < 60) return `${secs}s`
    const mins = Math.floor(secs / 60)
    if (mins < 60) return `${mins}m ${secs % 60}s`
    return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

function oneLine(text: string, max: number): string {
    const flat = text.replace(/\s+/g, ' ').trim()
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function tail(output: string): string {
    const lines = output.replace(/\s+$/, '').split(/\r?\n/)
    return lines
        .slice(-TAIL_LINES)
        .map((line) =>
            line.length > TAIL_LINE_CHARS ? `${line.slice(0, TAIL_LINE_CHARS)}…` : line
        )
        .join('\n')
}

/**
 * whether the agent should hear about this task: background tasks that ended on their
 * own, or were stopped by their timeout. Tasks the user or the agent stopped are skipped,
 * because whoever stopped them already knows.
 */
export function shouldNotify(task: BackgroundTask): boolean {
    if (task.notified || !task.background) return false
    if (task.status === 'running') return false
    if (task.status === 'killed') return task.killReason === 'timeout'
    return true
}

/**
 * whether the model waits for this task's result: a background subagent, or a command
 * that moved to the background because its wait ran out. A command the model started with
 * run_in_background, or one that printed a server-ready line, is a server or a watcher:
 * it does not end on its own, so nothing waits for it.
 */
export function isAwaitedTask(task: BackgroundTask): boolean {
    if (task.status !== 'running' || !task.background || task.notified) return false
    if (task.type === 'subagent') return true
    return task.backgroundedBy === 'wait'
}

/** the first line of each note in a model text; [] when the text is not a task note */
export function taskNotificationSummaries(text: unknown): string[] {
    if (typeof text !== 'string' || !text.startsWith(NOTE_OPEN)) return []
    return text
        .split(NOTE_OPEN)
        .map((block) => block.split(NOTE_CLOSE)[0]?.trim().split('\n')[0]?.trim() ?? '')
        .filter(Boolean)
}

export function formatTaskNotification(task: BackgroundTask): TaskNotification {
    const end = task.completedAt ? task.completedAt.getTime() : Date.now()
    const elapsed = formatElapsed(end - task.createdAt.getTime())
    const command = oneLine(task.command, COMMAND_CHARS)
    const timedOut = task.status === 'killed'

    let outcome: string
    if (timedOut) outcome = `was stopped by its timeout after ${elapsed}`
    else if (task.type === 'subagent') outcome = `${task.status} after ${elapsed}`
    else outcome = `exited with code ${task.exitCode ?? 'unknown'} after ${elapsed}`

    const lines: string[] = []
    if (task.type === 'subagent') {
        lines.push(
            `Background subagent ${task.id} (${task.role ?? 'subagent'}: ${command}) ${outcome}.`
        )
        lines.push(
            `Use manage_subagent with action "status" and subagentId "${task.id}" for its full report.`
        )
    } else {
        lines.push(`Background shell ${task.id} (${command}) ${outcome}.`)
        const out = tail(task.output)
        if (out.trim()) {
            lines.push(`Last output:\n${out}`)
        }
    }

    const tone: TaskNotification['tone'] = timedOut
        ? 'muted'
        : task.status === 'completed'
          ? 'success'
          : 'error'
    const result = timedOut
        ? 'timed out'
        : task.type === 'subagent'
          ? task.status
          : `exit ${task.exitCode ?? '?'}`
    const label = task.type === 'subagent' ? `${task.role ?? 'subagent'} · ${command}` : command

    // S14: "Task t_8f2a finished: bun dev · exit 0", failures point to /tasks
    const state = timedOut ? 'timed out' : task.status === 'completed' ? 'finished' : 'failed'
    const facts = [label]
    if (!timedOut && task.type !== 'subagent') facts.push(result)
    if (tone !== 'success') facts.push('/tasks')
    return {
        modelText: `${NOTE_OPEN}\n${lines.join('\n')}\n${NOTE_CLOSE}`,
        transcriptText: `Task ${task.id} ${state}: ${facts.join(' · ')}`,
        tone,
    }
}

/** the note of a headless run whose wait for a task ran out */
function formatStillRunning(tasks: BackgroundTask[], waitedMs: number): string {
    const lines = tasks.map((task) => {
        const kind = task.type === 'subagent' ? 'subagent' : 'shell'
        return `Background ${kind} ${task.id} (${oneLine(task.command, COMMAND_CHARS)}) is still running after a wait of ${formatElapsed(waitedMs)}.`
    })
    lines.push('This run ends with your answer, and a task that still runs is stopped then.')
    return `${NOTE_OPEN}\n${lines.join('\n')}\n${NOTE_CLOSE}`
}

interface PendingNote {
    text: string
    /** false for a command the user ran, or a task of another session: it waits for a turn */
    startsTurn: boolean
}

/**
 * Tells the agent (and the user) when a background task finishes.
 *
 * The notes wait in one queue, and each note leaves it once:
 * - a running turn takes them at its next model call, or when it is about to end
 *   (hookTaskNotifier connects the queue to the agent);
 * - when the agent is idle, the notes of a short moment start one turn (startTurn).
 *
 * Nothing starts a turn while it is held (the user pressed Esc, or the last turn failed),
 * while canStartTurn() says no, or for a command that the user ran.
 */
export function createTaskNotifier(
    manager: TaskManager,
    handlers: TaskNotificationHandlers,
    options: TaskNotifierOptions = {}
): TaskNotifier {
    const batchMs = options.batchMs ?? TASK_BATCH_MS
    const retryMs = options.retryMs ?? TASK_RETRY_MS
    const maxTurnsInARow = options.maxTurnsInARow ?? MAX_TASK_TURNS_IN_A_ROW

    let pending: PendingNote[] = []
    let timer: ReturnType<typeof setTimeout> | null = null
    let held = false
    let turnsInARow = 0
    let detached = false
    const sessionOfTask = new Map<string, string | undefined>()
    // tasks whose wait ran out once: a headless run does not wait for them again
    const gaveUpOn = new Set<string>()

    const schedule = (ms: number) => {
        if (timer || detached || !handlers.startTurn) return
        timer = setTimeout(tryStartTurn, ms)
        // a waiting note must not keep December running after the session ends
        timer.unref?.()
    }

    const takePending = (): string => {
        const text = pending.map((note) => note.text).join('\n\n')
        pending = []
        return text
    }

    const wantsTurn = () => pending.some((note) => note.startsTurn)

    function tryStartTurn() {
        timer = null
        if (detached || !handlers.startTurn) return
        // only the notes of the user's own commands are left: they wait for the next turn
        if (!wantsTurn()) return
        if (held || !(handlers.canStartTurn?.() ?? true)) {
            schedule(retryMs)
            return
        }
        if (turnsInARow >= maxTurnsInARow) {
            // a model that starts a new task in every turn would never stop on its own
            held = true
            handlers.notice?.(
                `Background tasks started ${maxTurnsInARow} turns in a row. Send a message to continue.`,
                'muted'
            )
            schedule(retryMs)
            return
        }
        const notes = pending
        const input = takePending()
        if (handlers.startTurn(input) === false) {
            pending = [...notes, ...pending]
            schedule(retryMs)
            return
        }
        turnsInARow++
    }

    const onAdded = (task: BackgroundTask) => {
        sessionOfTask.set(task.id, handlers.sessionKey?.())
    }

    const onFinished = (task: BackgroundTask) => {
        const startedIn = sessionOfTask.get(task.id)
        const knowsSession = sessionOfTask.has(task.id)
        sessionOfTask.delete(task.id)
        if (!shouldNotify(task)) return
        task.notified = true
        const notification = formatTaskNotification(task)
        if (handlers.steer) {
            handlers.steer(notification.modelText)
            handlers.notice?.(notification.transcriptText, notification.tone)
            return
        }
        const sameSession = !knowsSession || startedIn === handlers.sessionKey?.()
        pending.push({
            text: notification.modelText,
            startsTurn: task.startedBy !== 'user' && sameSession,
        })
        handlers.notice?.(notification.transcriptText, notification.tone)
        schedule(batchMs)
    }

    manager.on('task:added', onAdded)
    manager.on('task:completed', onFinished)
    manager.on('task:killed', onFinished)

    const waitForAwaitedTasks = (timeoutMs: number, signal?: AbortSignal): Promise<string> => {
        const awaited = () =>
            manager.getTasks().filter((task) => isAwaitedTask(task) && !gaveUpOn.has(task.id))
        if (pending.length > 0) return Promise.resolve(takePending())
        if (!(timeoutMs > 0) || signal?.aborted || awaited().length === 0) {
            return Promise.resolve('')
        }
        return new Promise((resolve) => {
            const startedAt = Date.now()
            const done = (text: string) => {
                clearTimeout(waitTimer)
                manager.off('task:completed', onChange)
                manager.off('task:killed', onChange)
                signal?.removeEventListener('abort', onAbort)
                resolve(text)
            }
            // onFinished was attached first, so the note of the task is in the queue here
            const onChange = () => {
                if (pending.length > 0) done(takePending())
                // the agent or the user stopped the last one: no note, nothing to wait for
                else if (awaited().length === 0) done('')
            }
            const onAbort = () => done('')
            const waitTimer = setTimeout(() => {
                const running = awaited()
                for (const task of running) gaveUpOn.add(task.id)
                done(running.length > 0 ? formatStillRunning(running, Date.now() - startedAt) : '')
            }, timeoutMs)
            manager.on('task:completed', onChange)
            manager.on('task:killed', onChange)
            signal?.addEventListener('abort', onAbort, { once: true })
        })
    }

    return {
        detach: () => {
            detached = true
            if (timer) clearTimeout(timer)
            timer = null
            manager.off('task:added', onAdded)
            manager.off('task:completed', onFinished)
            manager.off('task:killed', onFinished)
        },
        pendingCount: () => pending.length,
        takePending,
        wantsTurn,
        hold: () => {
            held = true
        },
        release: () => {
            held = false
            turnsInARow = 0
            // the turn of the user takes the notes; this covers a turn that did not start
            if (wantsTurn()) schedule(retryMs)
        },
        isHeld: () => held,
        waitForAwaitedTasks,
    }
}

/** the parts of an agent that the notes use; the agent package has the full types */
export interface TaskNotifierAgent {
    hooks?: {
        getSteeringMessages?: () => Promise<any[]>
        beforeStop?: () => Promise<any> | any
    }
    activeAbortController?: AbortController
}

/**
 * Connects the queue to a running turn, through the two hooks the loop already has:
 * - getSteeringMessages: the notes reach the model at its next model call, as steer() did;
 * - beforeStop: a note that came during the last answer keeps the turn going, so the
 *   model does not end its turn with a result it has not read.
 *
 * With `waitForTasksMs` (headless runs) the turn also does not end while a task the model
 * waits on still runs: see isAwaitedTask. Returns a function that puts the old hooks back.
 */
export function hookTaskNotifier(
    agent: TaskNotifierAgent,
    notifier: TaskNotifier,
    options: { waitForTasksMs?: number } = {}
): () => void {
    const previous = agent.hooks
    const hooks = {
        ...previous,
        getSteeringMessages: async () => {
            const earlier = (await previous?.getSteeringMessages?.()) ?? []
            const text = notifier.takePending()
            return text ? [...earlier, { role: 'user', content: text }] : earlier
        },
        beforeStop: async () => {
            const prev = await previous?.beforeStop?.()
            // another check keeps the turn going: the notes go with its next model call
            if (prev && prev.continue) return prev
            // a note of the user's own command does not keep the turn going
            let text = notifier.wantsTurn() ? notifier.takePending() : ''
            if (!text && options.waitForTasksMs) {
                text = await notifier.waitForAwaitedTasks(
                    options.waitForTasksMs,
                    agent.activeAbortController?.signal
                )
            }
            return text ? { continue: true, message: text } : prev
        },
    }
    agent.hooks = hooks
    return () => {
        // another wrapper may sit on top by now: only undo when the hooks are still ours
        if (agent.hooks === hooks) agent.hooks = previous
    }
}

/**
 * The old shape: every note goes to steer() at once, and nothing starts a turn. Returns a
 * function that detaches the listeners.
 */
export function attachTaskNotifications(
    manager: TaskManager,
    handlers: TaskNotificationHandlers
): () => void {
    return createTaskNotifier(manager, handlers).detach
}

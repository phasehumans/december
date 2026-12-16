/**
 * K1: real background commands in the sandbox.
 *
 * Every command of the bash tool runs as a task: a small runner in its own session that
 * outlives the worker's command, the turn and the run. The truth of a task is a folder in
 * the sandbox (its command, its output, its exit code, what the model has read), so its
 * state can be read after a worker restart or a reconnect. The worker keeps nothing that
 * it cannot read again.
 *
 *   <dir>/<id>/cmd, cwd, start   the command, its folder, when it started (epoch seconds)
 *   <dir>/<id>/pid               the runner: the leader of the task's process group
 *   <dir>/<id>/log.<base>        stdout and stderr; <base> is the offset of its first byte
 *   <dir>/<id>/exit              the exit code, written when the command ended
 *   <dir>/<id>/bg                marker: the task is a background task
 *   <dir>/<id>/read              how far the model has read the output
 *   <dir>/<id>/told, killed      markers: the model heard about the end; the task was stopped
 *
 * A command first runs in the foreground: one launcher command streams its output to the
 * worker. When the wait of the tool ends, the launcher lets go (USR1) and the task goes on
 * as a background task. run_in_background starts it that way.
 */

import { shellQuote } from './shell-quote'

import type { BackgroundTaskInfo, TaskOutputResult, TaskStatusResult } from '@december/shared'

export const DEFAULT_TASKS_DIR = '/tmp/december-tasks'

const MARK = '__DECEMBER_TASK__'
const OUT = '__DECEMBER_OUT__'

/** the output a task keeps on disk; older output is dropped, the newest part is kept */
const LOG_CAP_BYTES = 16 * 1024 * 1024
const LOG_KEEP_BYTES = 8 * 1024 * 1024
/** the most output one read gives; the rest counts as missed */
const READ_MAX_BYTES = 1024 * 1024
const STATUS_TAIL_BYTES = 16 * 1024
const NOTE_TAIL_BYTES = 4 * 1024
/** the output of a foreground command the worker keeps for the result: its start and its end */
const RESULT_HEAD_CHARS = 256 * 1024
const RESULT_TAIL_CHARS = 1024 * 1024
/** helper commands (status, read, kill) are short: a sandbox that takes longer is broken */
const HELPER_TIMEOUT_MS = 30_000
/** how long the launcher may take to answer after it was told to let go or the task was killed */
const LET_GO_TIMEOUT_MS = 10_000

/** the longest wait of the bash tool (10 minutes) and some room */
const DEFAULT_LET_GO_AFTER_SEC = 615
/** a launcher lets go by itself this long after the wait of its worker ended */
const LET_GO_GRACE_MS = 15_000

const TASK_ID = /^task-[a-z0-9]{4,24}$/

const NOTE_TAIL_LINES = 10
const NOTE_LINE_CHARS = 200
const NOTE_COMMAND_CHARS = 80

// shared by every script. `state` sets st (running|done), code and p (the runner's pid)
const LIB = [
    // the runner of a task, and not another program that got its pid later
    'alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null && grep -qa december-task "/proc/$1/cmdline" 2>/dev/null; }',
    'num() { case $1 in ""|*[!0-9]*) echo "${2:-0}";; *) echo "$1";; esac; }',
    // the newest part of the log: sets best (its file) and bb (the offset of its first byte)
    'seg() { best=; bb=0; local f b top=-1; for f in "$1"/log.*; do [ -f "$f" ] || continue; b=${f##*.}; case $b in ""|*[!0-9]*) continue;; esac; if [ "$b" -gt "$top" ]; then top=$b; best=$f; bb=$b; fi; done; }',
    'latch() { [ -f "$1/exit" ] || { echo "$2" > "$1/exit.tmp" && mv "$1/exit.tmp" "$1/exit"; }; }',
    'state() {',
    '  local t=$1 s',
    '  p=$(cat "$t/pid" 2>/dev/null)',
    '  if [ ! -f "$t/exit" ]; then',
    '    if alive "$p"; then st=running; code=-; return 0; fi',
    '    s=$(num "$(cat "$t/start" 2>/dev/null)")',
    // just started: the runner has not written its pid yet
    '    if [ -z "$p" ] && [ $(( $(date +%s) - s )) -le 30 ]; then st=running; code=-; return 0; fi',
    // the runner is gone and left no exit code (kill -9, out of memory): the task is over
    '    sleep 0.2; latch "$t" 137',
    '  fi',
    '  st=done; code=$(num "$(cat "$t/exit" 2>/dev/null)" 1)',
    '}',
    'hdr() {',
    '  local t=$1 k=0 b=0 s e=-',
    '  state "$t"',
    '  [ -f "$t/killed" ] && k=1',
    '  [ -f "$t/bg" ] && b=1',
    '  s=$(num "$(cat "$t/start" 2>/dev/null)")',
    '  [ "$st" = done ] && e=$(num "$(stat -c %Y "$t/exit" 2>/dev/null)")',
    `  echo "${MARK} task \${t##*/} $st $code $k $b \${p:--} $s $e $(date +%s) $(base64 -w0 < "$t/cmd" 2>/dev/null)"`,
    '}',
    `out() { seg "$1"; if [ -n "$best" ]; then echo "${OUT} 0 $(tail -c "$2" "$best" 2>/dev/null | base64 -w0)"; else echo "${OUT} 0 "; fi; }`,
    // a command whose worker went away while it waited is a background task from then on
    'adopt() {',
    '  local t=$1 f s',
    '  [ -f "$t/bg" ] || [ -f "$t/done" ] && return 0',
    '  f=$(cat "$t/fg" 2>/dev/null)',
    '  [ -n "$f" ] && kill -0 "$f" 2>/dev/null && return 0',
    '  s=$(num "$(cat "$t/start" 2>/dev/null)")',
    '  [ $(( $(date +%s) - s )) -le 5 ] && return 0',
    '  : > "$t/bg"; [ -f "$t/read" ] || echo 0 > "$t/read"',
    '}',
    // file by file, never a recursive delete: a wrong path can only miss
    'wipe() { rm -f "$1"/log.* "$1/cmd" "$1/cwd" "$1/start" "$1/pid" "$1/lpid" "$1/exit" "$1/exit.tmp" "$1/rot.tmp" "$1/fg" "$1/read" "$1/bg" "$1/done" "$1/told" "$1/killed" "$1/pipe" "$1/tick"; rmdir "$1" 2>/dev/null; }',
].join('\n')

/**
 * The runner: `bash -c RUNNER december-task <task dir> <cap> <keep>`, started in its own
 * session. It is the leader of the process group of the command, so one signal to the
 * group stops everything the command started.
 */
const RUNNER = [
    'T=$1; CAP=$2; KEEP=$3',
    'echo $$ > "$T/pid"',
    'fail() { echo "$1" > "$T/log.0"; echo "$2" > "$T/exit.tmp" && mv "$T/exit.tmp" "$T/exit"; exit 0; }',
    'cd "$(cat "$T/cwd")" 2>/dev/null || fail "bash: cd: $(cat "$T/cwd"): No such file or directory" 1',
    'mkfifo "$T/pipe" 2>/dev/null || fail "could not make the output pipe of the task" 1',
    // the only writer of the log. Past the cap it keeps the newest part in a new file whose
    // name says where it starts, so a reader never needs a second file to know its offsets
    'limiter() {',
    "  trap '' TERM INT HUP",
    '  local base=0 cur="$T/log.0" before after nb',
    '  : > "$cur"',
    '  while :; do',
    '    before=$(stat -c %s "$cur" 2>/dev/null || echo 0)',
    // of= and not ">>": the path names the helper in a process list (december-tasks)
    '    dd bs=65536 count=256 oflag=append conv=notrunc of="$cur" 2>/dev/null',
    '    after=$(stat -c %s "$cur" 2>/dev/null || echo 0)',
    // nothing came: every writer closed the pipe
    '    [ "$after" -eq "$before" ] && break',
    '    if [ "$after" -gt "$CAP" ]; then',
    '      nb=$((base + after - KEEP))',
    '      if tail -c "$KEEP" "$cur" > "$T/rot.tmp" 2>/dev/null && mv "$T/rot.tmp" "$T/log.$nb"; then rm -f "$cur"; base=$nb; cur="$T/log.$nb"; fi',
    '    fi',
    '  done',
    '}',
    'limiter < "$T/pipe" &',
    'echo $! > "$T/lpid"',
    // a handler, not "ignore": the command below starts with the default signals, and the
    // runner lives through the TERM of a kill to write the exit code
    "trap ':' TERM INT HUP",
    // the tool is named bash: the command runs in bash, as a login shell like every command
    // of the sandbox
    'bash -l -c "$(cat "$T/cmd")" > "$T/pipe" 2>&1 < /dev/null',
    'code=$?',
    // the last output reaches the log before the exit code says the task is over. A program
    // the command left behind keeps the pipe open: one second, then the code is written
    'i=0; while [ $i -lt 100 ] && kill -0 "$(cat "$T/lpid" 2>/dev/null)" 2>/dev/null; do sleep 0.01; i=$((i + 1)); done',
    'echo "$code" > "$T/exit.tmp" && mv "$T/exit.tmp" "$T/exit"',
].join('\n')

export interface TaskScriptOptions {
    dir: string
    logCapBytes?: number
    logKeepBytes?: number
}

const taskDirOf = (dir: string, id: string) => `${dir}/${id}`

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')

/** the launcher: starts the runner, then streams the output or lets the task go at once */
export const launcherScript = (data: {
    options: TaskScriptOptions
    id: string
    command: string
    cwd: string
    background: boolean
    /** seconds after which the launcher lets the task go by itself (its worker is gone) */
    letGoAfterSec?: number
}): string => {
    const { options, id, command, cwd, background } = data
    const letGoAfter = Math.max(1, Math.ceil(data.letGoAfterSec ?? DEFAULT_LET_GO_AFTER_SEC))
    const cap = options.logCapBytes ?? LOG_CAP_BYTES
    const keep = Math.min(options.logKeepBytes ?? LOG_KEEP_BYTES, cap)
    const start = `bash -c "$RUNNER" december-task "$T" ${cap} ${keep} </dev/null >/dev/null 2>&1`
    const head = [
        // first, so the signal that lets the task go can never end the launcher itself
        "det=0; trap 'det=1' USR1",
        `D=${shellQuote(options.dir)}; T="$D/${id}"`,
        'mkdir -p "$T" 2>/dev/null; chmod 700 "$D" "$T" 2>/dev/null',
        `[ -d "$T" ] || { echo "${MARK} error could not make the task folder $T" >&2; exit 0; }`,
        ...(background ? [': > "$T/bg"; echo 0 > "$T/read"'] : ['echo $$ > "$T/fg"']),
        `printf %s ${shellQuote(b64(command))} | base64 -d > "$T/cmd"`,
        `printf %s ${shellQuote(b64(cwd))} | base64 -d > "$T/cwd"`,
        'date +%s > "$T/start"',
        LIB,
        // old tasks: a finished command nobody waits for, and background tasks the model
        // heard about half a day ago. A log that a left-over program still writes stays
        'for t in "$D"/task-*/; do',
        '  t=${t%/}; [ "$t" = "$T" ] && continue',
        '  [ -f "$t/exit" ] || continue',
        '  kill -0 "$(cat "$t/lpid" 2>/dev/null)" 2>/dev/null && continue',
        '  if [ -f "$t/bg" ]; then',
        '    [ -f "$t/told" ] && [ -n "$(find "$t/exit" -mmin +720 2>/dev/null)" ] || continue',
        '  else',
        '    [ -n "$(find "$t/exit" -mmin +1 2>/dev/null)" ] || continue',
        '  fi',
        '  wipe "$t"',
        'done',
        `RUNNER=${shellQuote(RUNNER)}`,
        // setsid -f: a new session with no "&", so the command keeps the default SIGINT
        `setsid -f ${start} || { setsid ${start} & }`,
    ]
    if (background) {
        return [
            ...head,
            // the pid is there when the tool answers, so a status right after it is true
            'i=0; while [ ! -s "$T/pid" ] && [ $i -lt 100 ]; do sleep 0.01; i=$((i + 1)); done',
            `echo "${MARK} detached" >&2`,
            'exit 0',
        ].join('\n')
    }
    return [
        ...head,
        'pos=0; n=0',
        // the wait between two looks at the log, with no child process: a read that times
        // out on a pipe nobody writes to. A sleep here would sit in every process list
        'if mkfifo "$T/tick" 2>/dev/null && exec 9<>"$T/tick"; then nap() { read -r -t "$1" -u 9 _; return 0; }; else nap() { sleep "$1"; }; fi',
        // prints what is new in the log, by offset: the log may move to a new file
        'pump() {',
        '  local size end',
        '  seg "$T"; [ -n "$best" ] || return 0',
        '  size=$(stat -c %s "$best" 2>/dev/null) || return 0',
        '  end=$((bb + size))',
        '  [ "$pos" -lt "$bb" ] && pos=$bb',
        '  if [ "$end" -gt "$pos" ]; then tail -c "+$((pos - bb + 1))" "$best" 2>/dev/null | head -c "$((end - pos))"; pos=$end; fi',
        '}',
        'while :; do',
        '  pump',
        '  if [ -f "$T/exit" ]; then',
        '    pump',
        '    code=$(num "$(cat "$T/exit" 2>/dev/null)" 1)',
        // a program the command left behind still writes the log: the folder stays for it
        '    if kill -0 "$(cat "$T/lpid" 2>/dev/null)" 2>/dev/null; then : > "$T/done"; rm -f "$T/fg"; else wipe "$T"; fi',
        `    echo "${MARK} exit $code" >&2`,
        '    exit 0',
        '  fi',
        '  if [ "$det" = 1 ]; then',
        '    : > "$T/bg"; echo "$pos" > "$T/read"; rm -f "$T/fg"',
        `    echo "${MARK} detached" >&2`,
        '    exit 0',
        '  fi',
        '  n=$((n + 1))',
        '  if [ $((n % 10)) -eq 0 ]; then',
        // nobody told it to let go in time: the worker is gone (a deploy, a crash). The
        // command goes on as a background task, which the next run can list and read
        `    [ "$SECONDS" -ge ${letGoAfter} ] && det=1`,
        '    p=$(cat "$T/pid" 2>/dev/null)',
        '    if [ -n "$p" ]; then alive "$p" || { sleep 0.2; latch "$T" 137; }',
        // the runner never started
        '    elif [ "$n" -gt 200 ]; then latch "$T" 127; fi',
        '  fi',
        '  if [ "$n" -lt 25 ]; then nap 0.02; else nap 0.1; fi',
        'done',
    ].join('\n')
}

const helperHead = (options: TaskScriptOptions, id?: string): string[] => [
    `D=${shellQuote(options.dir)}`,
    LIB,
    ...(id
        ? [`T="$D/${id}"`, `[ -d "$T" ] && [ -f "$T/cmd" ] || { echo "${MARK} none"; exit 0; }`]
        : []),
]

/** tells the launcher of a foreground command to let the task go */
export const letGoScript = (options: TaskScriptOptions, id: string): string =>
    [
        `T=${shellQuote(taskDirOf(options.dir, id))}`,
        'i=0',
        'while [ $i -lt 40 ] && [ -d "$T" ]; do',
        '  f=$(cat "$T/fg" 2>/dev/null)',
        `  if [ -n "$f" ] && kill -USR1 "$f" 2>/dev/null; then echo "${MARK} sent"; exit 0; fi`,
        '  sleep 0.05; i=$((i + 1))',
        'done',
        `echo "${MARK} gone"`,
    ].join('\n')

/** a command that lost its launcher becomes a background task, read up to now */
export const adoptScript = (options: TaskScriptOptions, id: string): string =>
    [
        ...helperHead(options, id),
        'seg "$T"; size=0; [ -n "$best" ] && size=$(num "$(stat -c %s "$best" 2>/dev/null)")',
        ': > "$T/bg"; [ -f "$T/read" ] || echo $((bb + size)) > "$T/read"; rm -f "$T/fg"',
        'hdr "$T"',
    ].join('\n')

export const statusScript = (options: TaskScriptOptions, id: string): string =>
    [...helperHead(options, id), 'adopt "$T"', 'hdr "$T"', `out "$T" ${STATUS_TAIL_BYTES}`].join(
        '\n'
    )

export const listScript = (options: TaskScriptOptions): string =>
    [
        ...helperHead(options),
        'for t in "$D"/task-*/; do',
        '  t=${t%/}; [ -f "$t/cmd" ] || continue',
        '  adopt "$t"',
        '  [ -f "$t/bg" ] && hdr "$t"',
        'done',
        `echo "${MARK} end"`,
    ].join('\n')

/** the output since the last read; moves the read position past everything it saw */
export const readScript = (options: TaskScriptOptions, id: string): string =>
    [
        ...helperHead(options, id),
        'adopt "$T"',
        // the state first: when it says done, every byte of the output is in the read below
        'hdr "$T"',
        'seg "$T"; size=0; [ -n "$best" ] && size=$(num "$(stat -c %s "$best" 2>/dev/null)")',
        'end=$((bb + size)); pos=$(num "$(cat "$T/read" 2>/dev/null)"); missed=0',
        // older output was dropped before the model read it
        'if [ "$pos" -lt "$bb" ]; then missed=$((bb - pos)); pos=$bb; fi',
        `if [ $((end - pos)) -gt ${READ_MAX_BYTES} ]; then missed=$((missed + end - pos - ${READ_MAX_BYTES})); pos=$((end - ${READ_MAX_BYTES})); fi`,
        'data=',
        '[ "$end" -gt "$pos" ] && data=$(tail -c "+$((pos - bb + 1))" "$best" 2>/dev/null | head -c "$((end - pos))" | base64 -w0)',
        'echo "$end" > "$T/read"',
        `echo "${OUT} $missed $data"`,
    ].join('\n')

/** stops a task: TERM to its process group, three seconds, then KILL */
export const killScript = (options: TaskScriptOptions, id: string): string =>
    [
        ...helperHead(options, id),
        'state "$T"',
        'if [ "$st" = running ]; then',
        // whoever stopped it knows: no word about its end later
        '  : > "$T/killed"; : > "$T/told"',
        '  if [ -n "$p" ]; then',
        '    kill -TERM -- "-$p" 2>/dev/null',
        '    i=0; while [ $i -lt 30 ] && [ ! -f "$T/exit" ] && alive "$p"; do sleep 0.1; i=$((i + 1)); done',
        '    kill -KILL -- "-$p" 2>/dev/null',
        '  fi',
        '  [ -f "$T/exit" ] || sleep 0.1',
        '  latch "$T" 137',
        'fi',
        'hdr "$T"',
    ].join('\n')

/** background tasks that ended and that the model has not heard about, and how many still run */
export const pollScript = (options: TaskScriptOptions): string =>
    [
        ...helperHead(options),
        'n=0',
        'for t in "$D"/task-*/; do',
        '  t=${t%/}; [ -f "$t/cmd" ] || continue',
        '  adopt "$t"',
        '  [ -f "$t/bg" ] || continue',
        '  state "$t"',
        '  if [ "$st" = running ]; then n=$((n + 1)); continue; fi',
        '  [ -f "$t/told" ] && continue',
        '  hdr "$t"',
        `  out "$t" ${NOTE_TAIL_BYTES}`,
        '  : > "$t/told"',
        'done',
        `echo "${MARK} running $n"`,
    ].join('\n')

interface RawTask {
    id: string
    running: boolean
    exitCode: number | null
    killed: boolean
    background: boolean
    pid?: number
    /** when it started, in seconds of the sandbox clock */
    startSec: number
    elapsedMs: number
    command: string
}

const decode = (text: string | undefined): string =>
    text ? Buffer.from(text, 'base64').toString('utf8') : ''

/** one `__DECEMBER_TASK__ task ...` line of a helper script */
export const parseTaskLine = (line: string): RawTask | null => {
    const parts = line.trim().split(/\s+/)
    if (parts[0] !== MARK || parts[1] !== 'task' || parts.length < 11) return null
    const [, , id, state, code, killed, background, pid, start, end, now, command] = parts
    if (!id || !TASK_ID.test(id)) return null
    const running = state === 'running'
    const startSec = Number.parseInt(start ?? '', 10) || 0
    const endSec = Number.parseInt(running ? (now ?? '') : (end ?? ''), 10) || startSec
    const exit = Number.parseInt(code ?? '', 10)
    const pidNumber = Number.parseInt(pid ?? '', 10)
    return {
        id,
        running,
        exitCode: running || !Number.isFinite(exit) ? null : exit,
        killed: killed === '1',
        background: background === '1',
        ...(Number.isFinite(pidNumber) ? { pid: pidNumber } : {}),
        startSec,
        elapsedMs: Math.max(0, endSec - startSec) * 1000,
        command: decode(command),
    }
}

const statusOf = (task: RawTask): BackgroundTaskInfo['status'] => {
    if (task.running) return 'running'
    if (task.killed) return 'killed'
    return task.exitCode === 0 ? 'completed' : 'failed'
}

const toInfo = (task: RawTask): BackgroundTaskInfo => ({
    id: task.id,
    type: 'shell',
    command: task.command,
    status: statusOf(task),
    ...(task.running ? {} : { exitCode: task.exitCode }),
    ...(task.pid !== undefined ? { pid: task.pid } : {}),
    elapsedMs: task.elapsedMs,
})

/** a background task that ended, with the end of its output */
export interface FinishedTask extends BackgroundTaskInfo {
    output: string
}

const formatElapsed = (ms: number): string => {
    const secs = Math.floor(Math.max(0, ms) / 1000)
    if (secs < 60) return `${secs}s`
    const mins = Math.floor(secs / 60)
    if (mins < 60) return `${mins}m ${secs % 60}s`
    return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

const oneLine = (text: string, max: number): string => {
    const flat = text.replace(/\s+/g, ' ').trim()
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

const tailLines = (output: string): string =>
    output
        .replace(/\s+$/, '')
        .split(/\r?\n/)
        .slice(-NOTE_TAIL_LINES)
        .map((line) =>
            line.length > NOTE_LINE_CHARS ? `${line.slice(0, NOTE_LINE_CHARS)}…` : line
        )
        .join('\n')

/**
 * What the model reads when a background task ended. The same text shape as the terminal
 * (formatTaskNotification in apps/cli/src/task-notifications.ts), so one model sees one form.
 */
export const formatTaskNotification = (task: FinishedTask): string => {
    const command = oneLine(task.command, NOTE_COMMAND_CHARS)
    const elapsed = formatElapsed(task.elapsedMs)
    const lines = [
        `Background shell ${task.id} (${command}) exited with code ${task.exitCode ?? 'unknown'} after ${elapsed}.`,
    ]
    const out = tailLines(task.output)
    if (out.trim()) lines.push(`Last output:\n${out}`)
    return `<task-notification>\n${lines.join('\n')}\n</task-notification>`
}

/** the start and the end of a long output, so a command that prints for minutes costs no memory */
class ResultOutput {
    private head = ''
    private tail = ''
    private dropped = 0

    add(text: string): void {
        if (!text) return
        if (this.head.length < RESULT_HEAD_CHARS) {
            const room = RESULT_HEAD_CHARS - this.head.length
            this.head += text.slice(0, room)
            text = text.slice(room)
            if (!text) return
        }
        this.tail += text
        if (this.tail.length > RESULT_TAIL_CHARS * 2) {
            this.dropped += this.tail.length - RESULT_TAIL_CHARS
            this.tail = this.tail.slice(-RESULT_TAIL_CHARS)
        }
    }

    text(): string {
        if (this.dropped === 0) return this.head + this.tail
        return `${this.head}\n[... ${this.dropped} characters of output left out ...]\n${this.tail}`
    }
}

const chunkText = (chunk: unknown): string =>
    typeof chunk === 'string' ? chunk : ((chunk as { line?: string })?.line ?? String(chunk ?? ''))

type Control =
    | { kind: 'exit'; code: number }
    | { kind: 'detached' }
    | { kind: 'error'; text: string }

export interface TaskExecOptions {
    cwd?: string
    /** how long the command may run in the foreground before it becomes a background task */
    waitMsBeforeAsync?: number
    runInBackground?: boolean
    /** aborts the wait and stops the command, while it is still in the foreground */
    signal?: AbortSignal
    onData?: (chunk: string) => void
}

export interface TaskExecResult {
    /** null: the command still runs, as the background task `taskId` */
    exitCode: number | null
    output: string
    taskId?: string
}

export interface SandboxTasksOptions {
    /** the sandbox of the run; throws when it is not connected */
    getSandbox: () => Promise<any>
    /** where the task folders are; tests pass a folder of their own */
    dir?: string
    /** the secrets of the run, as environment values of the command */
    getEnvs?: (sandbox: unknown) => Record<string, string> | undefined
    defaultCwd?: string
    makeId?: () => string
    logCapBytes?: number
    logKeepBytes?: number
    /** how long the launcher may take to answer after it was told to let go */
    letGoTimeoutMs?: number
    /** how long after the wait a launcher that heard nothing lets go by itself */
    letGoGraceMs?: number
}

const randomTaskId = (): string => {
    let id = ''
    while (id.length < 6) id += Math.random().toString(36).slice(2)
    return `task-${id.slice(0, 6)}`
}

const unknownTask = (taskId: string): Error =>
    new Error(`no task with id ${taskId}. Use action "list".`)

/** never rejects: the end of a promise as a value */
type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown }

const settled = <T>(promise: Promise<T>): Promise<Settled<T>> =>
    promise.then(
        (value) => ({ ok: true as const, value }),
        (error) => ({ ok: false as const, error })
    )

export class SandboxTasks {
    private readonly scripts: TaskScriptOptions
    private readonly letGoTimeoutMs: number
    /** false once a poll said that no background task runs; null: not asked yet */
    private mayRun: boolean | null = null

    constructor(private readonly options: SandboxTasksOptions) {
        this.scripts = {
            dir: (options.dir || DEFAULT_TASKS_DIR).replace(/\/+$/, ''),
            logCapBytes: options.logCapBytes,
            logKeepBytes: options.logKeepBytes,
        }
        this.letGoTimeoutMs = options.letGoTimeoutMs ?? LET_GO_TIMEOUT_MS
    }

    /** runs one helper script and gives its stdout */
    private async run(script: string): Promise<string> {
        const sandbox = await this.options.getSandbox()
        let stdout = ''
        try {
            const result = await sandbox.commands.run(script, {
                cwd: '/',
                timeoutMs: HELPER_TIMEOUT_MS,
                onStdout: (chunk: unknown) => {
                    stdout += chunkText(chunk)
                },
            })
            // a sandbox object that gives the output only in its result
            if (!stdout && typeof result?.stdout === 'string') stdout = result.stdout
        } catch (error) {
            // the scripts end with 0; an exit code here still came with their output
            if (typeof (error as { exitCode?: unknown })?.exitCode !== 'number') throw error
        }
        return stdout
    }

    private checkId(taskId: string): string {
        const id = typeof taskId === 'string' ? taskId.trim() : ''
        // an id is a part of a path in a script: nothing else may reach the shell
        if (!TASK_ID.test(id)) throw unknownTask(String(taskId))
        return id
    }

    /**
     * Runs a command of the bash tool. It answers when the command ended (its exit code),
     * when the wait ran out or run_in_background was set (exit code null and a task id:
     * the command goes on), or when the signal aborted (exit code 130, the command stopped).
     */
    async exec(command: string, options: TaskExecOptions = {}): Promise<TaskExecResult> {
        const { signal, onData } = options
        if (signal?.aborted) return { exitCode: 130, output: '' }

        const sandbox = await this.options.getSandbox()
        const id = (this.options.makeId ?? randomTaskId)()
        if (!TASK_ID.test(id)) throw new Error(`bad task id ${id}`)
        const background = options.runInBackground === true
        const output = new ResultOutput()
        let control: Control | null = null
        let stderrRest = ''

        const readControl = (text: string) => {
            stderrRest += text
            const lines = stderrRest.split('\n')
            stderrRest = lines.pop() ?? ''
            for (const line of lines) {
                // the user's output is on stdout only; other stderr lines are the login shell's
                if (!line.startsWith(`${MARK} `)) continue
                const [, kind, ...rest] = line.trim().split(' ')
                if (kind === 'exit') {
                    const code = Number.parseInt(rest[0] ?? '', 10)
                    control = { kind: 'exit', code: Number.isFinite(code) ? code : 1 }
                } else if (kind === 'detached') {
                    control = { kind: 'detached' }
                } else if (kind === 'error') {
                    control = { kind: 'error', text: rest.join(' ') }
                }
            }
        }

        const envs = this.options.getEnvs?.(sandbox)
        const handle = await sandbox.commands.run(
            launcherScript({
                options: this.scripts,
                id,
                command,
                cwd: options.cwd || this.options.defaultCwd || '/workspace',
                background,
                ...(typeof options.waitMsBeforeAsync === 'number'
                    ? {
                          letGoAfterSec:
                              (Math.max(0, options.waitMsBeforeAsync) +
                                  (this.options.letGoGraceMs ?? LET_GO_GRACE_MS)) /
                              1000,
                      }
                    : {}),
            }),
            {
                background: true,
                cwd: '/',
                // no time limit: the launcher ends by itself, with the command or when let go
                timeoutMs: 0,
                ...(envs && Object.keys(envs).length > 0 ? { envs } : {}),
                onStdout: (chunk: unknown) => {
                    const text = chunkText(chunk)
                    output.add(text)
                    onData?.(text)
                },
                onStderr: (chunk: unknown) => readControl(chunkText(chunk)),
            }
        )
        const ended = settled(
            typeof handle?.wait === 'function' ? handle.wait() : Promise.resolve(handle)
        )

        let timer: ReturnType<typeof setTimeout> | null = null
        let onAbort: (() => void) | null = null
        const waitMs = options.waitMsBeforeAsync
        const first = background
            ? 'ended'
            : await Promise.race([
                  ended.then(() => 'ended' as const),
                  new Promise<'wait'>((resolve) => {
                      if (typeof waitMs !== 'number' || !Number.isFinite(waitMs)) return
                      timer = setTimeout(() => resolve('wait'), Math.max(0, waitMs))
                  }),
                  new Promise<'abort'>((resolve) => {
                      if (!signal) return
                      onAbort = () => resolve('abort')
                      signal.addEventListener('abort', onAbort, { once: true })
                  }),
              ])
        if (timer) clearTimeout(timer)
        if (onAbort) signal?.removeEventListener('abort', onAbort)

        /** waits for the launcher's last word; false when it did not come in time */
        const launcherEnded = async (): Promise<boolean> => {
            let limit: ReturnType<typeof setTimeout> | null = null
            const result = await Promise.race([
                ended.then(() => true),
                new Promise<boolean>((resolve) => {
                    limit = setTimeout(() => resolve(false), this.letGoTimeoutMs)
                }),
            ])
            if (limit) clearTimeout(limit)
            return result
        }

        if (first === 'abort') {
            // the stop of the run or of the tool: the command and what it started end now
            await this.run(killScript(this.scripts, id)).catch((error) => {
                console.warn(`[SANDBOX TASKS] could not stop ${id}:`, (error as Error)?.message)
            })
            if (!(await launcherEnded())) {
                await Promise.resolve(handle?.kill?.()).catch(() => {
                    // Intentionally swallowed: the launcher is gone or the sandbox is
                })
            }
            return { exitCode: 130, output: output.text() }
        }

        if (first === 'wait') {
            await this.run(letGoScript(this.scripts, id)).catch((error) => {
                console.warn(
                    `[SANDBOX TASKS] could not let go of ${id}:`,
                    (error as Error)?.message
                )
            })
        }
        const gotWord = await launcherEnded()
        if (stderrRest) readControl('\n')

        const word = control as Control | null
        if (word?.kind === 'exit') return { exitCode: word.code, output: output.text() }
        if (word?.kind === 'error') throw new Error(word.text || 'the command could not start')
        if (word?.kind === 'detached') {
            this.mayRun = true
            return { exitCode: null, output: output.text(), taskId: id }
        }

        // The launcher ended with no word, or did not answer: the connection broke, or it
        // was killed. The task itself may still run: the folder in the sandbox says
        if (!gotWord) {
            await Promise.resolve(handle?.disconnect?.()).catch(() => {
                // Intentionally swallowed: nothing to disconnect from
            })
        }
        const waited = await (gotWord ? ended : Promise.resolve(null))
        let task: RawTask | null = null
        try {
            task = this.parseOne(await this.run(adoptScript(this.scripts, id)))
        } catch (error) {
            // the sandbox does not answer: the first error says more than this one
            if (waited && !waited.ok) throw waited.error
            throw error
        }
        if (!task) {
            if (waited && !waited.ok) throw waited.error
            throw new Error('the command ended and the sandbox has no result for it')
        }
        if (task.running) {
            this.mayRun = true
            return { exitCode: null, output: output.text(), taskId: id }
        }
        return { exitCode: task.exitCode ?? 1, output: output.text() }
    }

    private parseOne(stdout: string): RawTask | null {
        for (const line of stdout.split('\n')) {
            const task = parseTaskLine(line)
            if (task) return task
        }
        return null
    }

    private parseOut(stdout: string): { missed: number; text: string } {
        for (const line of stdout.split('\n')) {
            if (!line.startsWith(`${OUT} `)) continue
            const [, missed, data] = line.split(' ')
            return { missed: Number.parseInt(missed ?? '', 10) || 0, text: decode(data) }
        }
        return { missed: 0, text: '' }
    }

    /** every background task of the sandbox, the oldest first */
    async list(): Promise<BackgroundTaskInfo[]> {
        const stdout = await this.run(listScript(this.scripts))
        const tasks: RawTask[] = []
        for (const line of stdout.split('\n')) {
            const task = parseTaskLine(line)
            if (task) tasks.push(task)
        }
        // the folders come in the order of their names: the model reads them by age
        const infos = tasks
            .sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id))
            .map(toInfo)
        this.mayRun = infos.some((info) => info.status === 'running')
        return infos
    }

    /** the state of one task and the end of its output */
    async status(taskId: string): Promise<TaskStatusResult> {
        const id = this.checkId(taskId)
        const stdout = await this.run(statusScript(this.scripts, id))
        const task = this.parseOne(stdout)
        if (!task) throw unknownTask(taskId)
        return { ...toInfo(task), output: this.parseOut(stdout).text }
    }

    /** the output since the last read; with a filter, only the lines that match it */
    async readOutput(taskId: string, filter?: string): Promise<TaskOutputResult> {
        const id = this.checkId(taskId)
        let regex: RegExp | undefined
        if (filter) {
            try {
                regex = new RegExp(filter)
            } catch (error) {
                // before the read: a bad filter must not move the read position
                throw new Error(`invalid filter regex: ${(error as Error).message}`)
            }
        }
        const stdout = await this.run(readScript(this.scripts, id))
        const task = this.parseOne(stdout)
        if (!task) throw unknownTask(taskId)
        const { missed, text } = this.parseOut(stdout)
        const info = toInfo(task)
        const output = regex
            ? text
                  .split(/\r?\n/)
                  .filter((line) => regex.test(line))
                  .join('\n')
            : text
        return {
            status: info.status,
            ...(info.exitCode !== undefined ? { exitCode: info.exitCode } : {}),
            output,
            ...(missed > 0 ? { missedChars: missed } : {}),
        }
    }

    /** stops a task and everything it started. True when it is stopped (or was over already) */
    async kill(taskId: string): Promise<boolean> {
        const id = this.checkId(taskId)
        const task = this.parseOne(await this.run(killScript(this.scripts, id)))
        if (!task) throw unknownTask(taskId)
        return !task.running
    }

    /**
     * The background tasks that ended since the last call, each one time. `force` asks
     * the sandbox also when this worker knows of no running task (the start of a run:
     * a task may have ended between two runs, or the worker is new).
     */
    async takeFinished(options: { force?: boolean } = {}): Promise<FinishedTask[]> {
        if (!options.force && this.mayRun === false) return []
        const stdout = await this.run(pollScript(this.scripts))
        const finished: FinishedTask[] = []
        let last: FinishedTask | null = null
        for (const line of stdout.split('\n')) {
            const task = parseTaskLine(line)
            if (task) {
                last = { ...toInfo(task), output: '' }
                finished.push(last)
            } else if (line.startsWith(`${OUT} `) && last) {
                last.output = decode(line.split(' ')[2])
            } else if (line.startsWith(`${MARK} running `)) {
                this.mayRun = (Number.parseInt(line.split(' ')[2] ?? '', 10) || 0) > 0
            }
        }
        return finished
    }

    /** the notes for the model about tasks that ended; [] when there are none, or on an error */
    async takeNotifications(options: { force?: boolean } = {}): Promise<string[]> {
        try {
            return (await this.takeFinished(options)).map(formatTaskNotification)
        } catch (error) {
            // a note that cannot be read now must not fail the turn: the model can ask
            console.warn(
                '[SANDBOX TASKS] could not read the finished tasks:',
                (error as Error)?.message || error
            )
            return []
        }
    }
}

/** one signal that aborts when any of the given ones does; undefined with none */
export const anySignal = (...signals: Array<AbortSignal | undefined>): AbortSignal | undefined => {
    const real = signals.filter((signal): signal is AbortSignal => Boolean(signal))
    if (real.length <= 1) return real[0]
    const controller = new AbortController()
    for (const signal of real) {
        if (signal.aborted) {
            controller.abort()
            break
        }
        signal.addEventListener('abort', () => controller.abort(), { once: true })
    }
    return controller.signal
}

import type { ComputerSpeed } from '../computer-speed'

/** the sandbox as the benchmark uses it; the real one is an E2B computer */
export type BenchSandbox = {
    /** runs bash as `user`; a command that ends with an exit code is a result, not an error */
    exec: (
        command: string,
        options?: { timeoutMs?: number }
    ) => Promise<{ exitCode: number; output: string }>
    readBytes: (path: string) => Promise<Uint8Array>
}

/** one call of the computer tool */
export type BenchStep = {
    /** the action, or `batch` */
    action: string
    /** how many actions the call ran */
    actions: number
    /** the model call that asked for the step */
    modelMs: number
    /** from the input to a still screen: the action and the settle */
    stableMs: number
    /** the capture of the picture and its way to the worker */
    captureSendMs: number
    /** the whole tool call */
    toolMs: number
    pictureBytes: number
    /** an estimate: width x height / 750, the rule Anthropic gives for a picture */
    pictureTokens: number
    /** `import` took the picture in place of the faster program that was asked for */
    shotFallback: boolean
    /** the parts as the tool measured them */
    parts: Record<string, number>
    /** the tool answered with an error */
    failed: boolean
}

export type BenchTaskResult = {
    id: string
    passed: boolean
    /** why it did not pass */
    reason?: string
    steps: number
    /** model calls */
    turns: number
    seconds: number
    modelMs: number
    stableMs: number
    captureSendMs: number
    pictureBytes: number
    pictureTokens: number
    /** all input tokens: plain, written to the prompt cache and read from it */
    inputTokens: number
    cacheReadTokens: number
    outputTokens: number
    costUsd: number
    stepList: BenchStep[]
}

export type BenchRun = {
    version: 1
    label: string
    startedAt: string
    model: string
    provider: string
    template: string
    speed: ComputerSpeed
    costLimitUsd: number
    costUsd: number
    tasks: BenchTaskResult[]
    /** tasks that did not start: the cost limit was reached */
    notRun: string[]
}

/** one line of the run without a model */
export type PreflightResult = {
    id: string
    ok: boolean
    /** the first thing that went wrong */
    problem?: string
    setupSeconds: number
    /** the picture of the screen after the setup, when the tool could take one */
    pictureBytes: number
    captureMs: number
}

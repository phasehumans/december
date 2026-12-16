import { spawn } from 'node:child_process'

/**
 * A fake of the E2B sandbox object: `commands.run` runs the script with this machine's
 * bash, in a folder made for the test. No sandbox is started. A script that ends with a
 * code other than 0 throws an error with the code on it, as the sdk does.
 */
export const localSandbox = (home: string) => {
    const runs: Array<{ script: string; background: boolean; envs?: Record<string, string> }> = []
    const launchers: Array<{ pid: number; kill: () => void }> = []
    const sandbox = {
        commands: {
            run: async (script: string, opts: any = {}) => {
                runs.push({ script, background: opts.background === true, envs: opts.envs })
                const child = spawn('bash', ['-c', script], {
                    cwd: '/',
                    env: { PATH: process.env.PATH ?? '', HOME: home, ...(opts.envs ?? {}) },
                    stdio: ['ignore', 'pipe', 'pipe'],
                })
                let stdout = ''
                child.stdout.on('data', (data) => {
                    stdout += data.toString()
                    opts.onStdout?.(data.toString())
                })
                child.stderr.on('data', (data) => opts.onStderr?.(data.toString()))
                const done = new Promise<any>((resolve, reject) => {
                    child.on('close', (code) => {
                        if (code === 0) resolve({ exitCode: 0, stdout, stderr: '' })
                        else {
                            reject(
                                Object.assign(new Error(`exit status ${code}`), {
                                    name: 'CommandExitError',
                                    exitCode: code ?? 137,
                                })
                            )
                        }
                    })
                })
                done.catch(() => {
                    // Intentionally swallowed: the caller of wait() gets the error
                })
                if (!opts.background) return done
                const handle = {
                    pid: child.pid as number,
                    wait: () => done,
                    kill: async () => child.kill('SIGKILL'),
                    disconnect: async () => {},
                }
                launchers.push({ pid: handle.pid, kill: () => child.kill('SIGKILL') })
                return handle
            },
        },
    }
    return { sandbox, runs, launchers }
}

// the scripts use /proc, setsid -f, stat -c and base64 -w0: the tools of the sandbox image
export const canRunTaskScripts =
    process.platform === 'linux' &&
    ['setsid', 'dd', 'base64', 'stat', 'mkfifo'].every((tool) => {
        try {
            return Bun.spawnSync(['bash', '-c', `command -v ${tool}`]).exitCode === 0
        } catch {
            // Intentionally swallowed: no bash here, the tests that need it are skipped
            return false
        }
    })

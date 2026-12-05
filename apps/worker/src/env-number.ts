/**
 * A whole number above zero from the env (a timeout or a limit), or the fallback when the
 * key is empty or not such a number. The server schema (apps/server/src/env.ts) lists the
 * same keys with the same defaults.
 */
export const envInt = (name: string, fallback: number): number => {
    const value = Number(process.env[name])
    return process.env[name]?.trim() && Number.isInteger(value) && value > 0 ? value : fallback
}

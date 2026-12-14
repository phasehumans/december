import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { SECRETS_LIST_KEY, secretsAPI, type SecretSummary } from '@/features/profile/api/secrets'

// the secrets a plugin needs, checked by name against the Secrets page. a cloud session
// gives a plugin's MCP servers the secrets of its run as environment variables, so a name
// that is not on the Secrets page is empty when the server starts

export type SecretState =
    /** a secret with this name for all repositories */
    | { kind: 'set' }
    /** only for some repositories: a session in another repository runs without it */
    | { kind: 'repo'; repos: string[] }
    | { kind: 'missing' }

export const secretStateOf = (name: string, secrets: SecretSummary[]): SecretState => {
    const rows = secrets.filter((secret) => secret.name === name)
    if (rows.some((secret) => !secret.repoFullName)) return { kind: 'set' }
    if (rows.length > 0) {
        return { kind: 'repo', repos: rows.map((secret) => secret.repoFullName ?? '') }
    }
    return { kind: 'missing' }
}

/** "Set", "Set for asha/api", "Set for 2 repositories", "Not set" */
export const secretStateLabel = (state: SecretState) => {
    if (state.kind === 'set') return 'Set'
    if (state.kind === 'missing') return 'Not set'
    return state.repos.length === 1
        ? `Set for ${state.repos[0]}`
        : `Set for ${state.repos.length} repositories`
}

/** the names of `env` with no secret at all; a secret for some repositories counts */
export const missingSecrets = (env: string[], secrets: SecretSummary[]) =>
    env.filter((name) => secretStateOf(name, secrets).kind === 'missing')

/** the grey hint of a row: "Needs BRAVE_API_KEY" or "Needs 2 secrets" */
export const needsSecretsLabel = (missing: string[]) =>
    missing.length === 1 ? `Needs ${missing[0]}` : `Needs ${missing.length} secrets`

/**
 * the secrets of the account, from the same cache as the Secrets page, so a secret added
 * there or here shows at once. `ready` is false until the list is in: before that no row
 * says a secret is missing
 */
export const usePluginSecrets = () => {
    const query = useQuery({ queryKey: SECRETS_LIST_KEY, queryFn: secretsAPI.getSecrets })
    const secrets = React.useMemo(() => query.data?.secrets ?? [], [query.data])
    const ready = query.isSuccess
    const missingFor = React.useCallback(
        (env: string[]) => (ready ? missingSecrets(env, secrets) : []),
        [ready, secrets]
    )
    return { secrets, ready, missingFor }
}

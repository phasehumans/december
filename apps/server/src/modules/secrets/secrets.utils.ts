import { isRepoFullName as isSharedRepoFullName } from '@december/shared'
import { ALL_REPOSITORIES } from '@december/shared/secret-scope'

// the repository rules of a secret live in @december/shared/secret-scope: the worker reads
// secrets with the same rules when a run starts
export {
    ALL_REPOSITORIES,
    pickSecretsForRepository,
    toSessionRepoFullName,
    toStoredRepo,
} from '@december/shared/secret-scope'

/**
 * `owner/name`. A GitLab path can have more parts (`group/team/name`). A part of dots
 * only is refused: it would point at another path of the git host.
 */
export function isRepoFullName(value: string): boolean {
    return isSharedRepoFullName(value)
}

/** the repository as the api gives it: `owner/name`, or null for "all repositories" */
export function toApiRepo(stored: string): string | null {
    return stored === ALL_REPOSITORIES ? null : stored
}

import { BUILT_IN_MARKETPLACE as SHARED_MARKETPLACE } from '@december/shared'

import type { MarketplaceManifest } from './types'

export { BUILT_IN_MARKETPLACE_NAME } from '@december/shared'

/** the built-in marketplace; it lives in @december/shared so the web lists the same plugins */
export const BUILT_IN_MARKETPLACE: MarketplaceManifest = {
    ...SHARED_MARKETPLACE,
    plugins: SHARED_MARKETPLACE.plugins.map(({ skills, remote, ...plugin }) => ({
        ...plugin,
        ...(skills ? { skillNames: skills.map((skill) => skill.name) } : {}),
        // its skills are in the repository of their author, at a commit we looked at
        ...(remote
            ? {
                  source: { source: 'github' as const, repo: remote.repo, sha: remote.sha },
                  skills: remote.skills,
              }
            : {}),
    })),
}

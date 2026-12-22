import { getGitProvider } from '@december/shared/git'
import { z } from 'zod'

import { gitRefSchema, repoUrlSchema } from '../session/session.schema'

export const machineParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

/** the repository and branch of a prompt that is typed, and what will pay for its run */
export const warmMachineSchema = z
    .object({
        repoUrl: repoUrlSchema.max(500),
        provider: z.enum(['GITHUB', 'GITLAB']),
        branch: gitRefSchema.optional(),
        billingSource: z.enum(['CREDITS', 'OWN_KEY']).optional(),
        /** the provider of the user's own key, with billingSource OWN_KEY */
        keyProvider: z.string().trim().min(1).max(64).optional(),
    })
    .strict()
    .refine(({ repoUrl, provider }) => getGitProvider(provider).parseRepoUrl(repoUrl) !== null, {
        message: 'not a repository of this provider',
        path: ['repoUrl'],
    })

import { isRepoFullName } from '@december/shared'
import {
    MAX_SETUP_COMMANDS,
    MAX_SETUP_COMMAND_CHARS,
    isOneLine,
    readSuggestedSetup,
} from '@december/shared/repository-setup'
import { z } from 'zod'

const ONE_LINE_MESSAGE = 'a command is one line'

const commandSchema = z
    .string()
    .trim()
    .min(1, 'a command cannot be empty')
    .max(MAX_SETUP_COMMAND_CHARS)
    .refine(isOneLine, ONE_LINE_MESSAGE)

/** a command the agent is told; an empty text is none */
const toldCommandSchema = z
    .string()
    .trim()
    .max(MAX_SETUP_COMMAND_CHARS)
    .refine(isOneLine, ONE_LINE_MESSAGE)
    .transform((value) => value || null)
    .nullable()
    .default(null)

const setupRefSchema = z
    .object({
        provider: z.enum(['GITHUB', 'GITLAB']),
        repoFullName: z.string().trim().refine(isRepoFullName, 'use owner/name'),
    })
    .strict()

/** a GitLab path can have more than two parts (group/team/name), a GitHub one cannot */
const isPathOfProvider = (ref: { provider: string; repoFullName: string }) =>
    ref.provider === 'GITLAB' || ref.repoFullName.split('/').length === 2

const pathIssue = { message: 'use owner/name', path: ['repoFullName'] }

/** the repository of a setup: its host and `owner/name` */
export const repositorySetupQuerySchema = setupRefSchema.refine(isPathOfProvider, pathIssue)

export const saveRepositorySetupSchema = setupRefSchema
    .extend({
        commands: z.array(commandSchema).max(MAX_SETUP_COMMANDS),
        testCommand: toldCommandSchema,
        lintCommand: toldCommandSchema,
        typecheckCommand: toldCommandSchema,
        devCommand: toldCommandSchema,
    })
    .strict()
    .refine(isPathOfProvider, pathIssue)

const sessionIdSchema = z.string().uuid('Invalid session ID')

export const suggestionQuerySchema = z.object({ sessionId: sessionIdSchema }).strict()

/** the user's answer to the commands the agent suggested; Save sends the ones of the card */
export const answerSuggestionSchema = z.discriminatedUnion('accepted', [
    z.object({ sessionId: sessionIdSchema, accepted: z.literal(false) }).strict(),
    z
        .object({
            sessionId: sessionIdSchema,
            accepted: z.literal(true),
            setup: z.unknown().transform((value, ctx) => {
                const read = readSuggestedSetup(value)
                if ('setup' in read) return read.setup
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: read.error })
                return z.NEVER
            }),
        })
        .strict(),
])

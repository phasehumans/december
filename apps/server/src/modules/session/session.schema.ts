import { DEFAULT_REASONING_LEVEL, readSessionEffort, REASONING_LEVELS } from '@december/shared'
import { z } from 'zod'

export const getSessionsSchema = z.object({
    type: z.enum(['WEB', 'SEARCH']).optional(),
    isArchived: z
        .preprocess(
            (val) => (val === 'true' ? true : val === 'false' ? false : undefined),
            z.boolean().optional()
        )
        .optional(),
    // tags joined by commas; each tag is at most 30 characters
    tags: z.string().max(500).optional(),
    // one repository: owner/name, or a name alone for that name under any owner (#641)
    repoName: z.string().trim().min(1).max(200).optional(),
    sortBy: z.enum(['updatedAt', 'createdAt']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    // a search reads every message of the user: keep it short
    search: z.string().trim().max(200).optional(),
    searchIn: z.enum(['title', 'all']).optional(),
    page: z.preprocess(
        (val) => (val !== undefined && val !== '' ? Number(val) : undefined),
        z.number().int().min(1).optional()
    ),
    limit: z.preprocess(
        (val) => (val !== undefined && val !== '' ? Number(val) : undefined),
        z.number().int().min(1).max(100).optional()
    ),
    // 'running': the agent works, or the computer is on. 'active': the agent works
    // (PROVISIONING or RUNNING). anything else is a 400, not a 500
    vmStatus: z
        .enum(['running', 'active', 'PROVISIONING', 'RUNNING', 'STOPPED', 'FAILED'])
        .optional(),
    hasPr: z
        .preprocess((val) => (val === 'true' ? true : undefined), z.boolean().optional())
        .optional(),
    pinnedFirst: z
        .preprocess((val) => (val === 'true' ? true : undefined), z.boolean().optional())
        .optional(),
    needsAnswer: z
        .preprocess((val) => (val === 'true' ? true : undefined), z.boolean().optional())
        .optional(),
})

export const getSessionFacetsSchema = z.object({
    // only the repositories and tags of sessions that opened a pull request
    hasPr: z
        .preprocess((val) => (val === 'true' ? true : undefined), z.boolean().optional())
        .optional(),
})

const PULL_REQUEST_STATE_VALUES = ['open', 'draft', 'merged', 'closed'] as const

export const getPullRequestsSchema = z.object({
    // one state or several, comma separated: state=merged,closed
    state: z
        .preprocess(
            (val) =>
                typeof val === 'string' && val.trim()
                    ? val
                          .split(',')
                          .map((item) => item.trim())
                          .filter(Boolean)
                    : undefined,
            z.array(z.enum(PULL_REQUEST_STATE_VALUES)).max(4).optional()
        )
        .optional(),
    isArchived: z
        .preprocess(
            (val) => (val === 'true' ? true : val === 'false' ? false : undefined),
            z.boolean().optional()
        )
        .optional(),
    repo: z.string().trim().min(1).max(200).optional(),
    tag: z.string().trim().min(1).max(30).optional(),
    search: z.string().trim().max(200).optional(),
    sortBy: z.enum(['updatedAt', 'createdAt', 'prOpenedAt', 'prUpdatedAt']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    page: z.preprocess(
        (val) => (val !== undefined && val !== '' ? Number(val) : undefined),
        z.number().int().min(1).optional()
    ),
    limit: z.preprocess(
        (val) => (val !== undefined && val !== '' ? Number(val) : undefined),
        z.number().int().min(1).max(100).optional()
    ),
    // the nextCursor of the page before: the next page starts after its last row
    cursor: z.string().min(1).max(600).optional(),
})

export const smartSearchSessionsSchema = z.object({
    q: z.string().trim().min(3).max(200),
})

/** what the model must return; anything else falls back to plain search */
export const smartSearchFiltersSchema = z.object({
    topic: z
        .array(
            z
                .string()
                .trim()
                .min(1)
                .max(40)
                .transform((word) => word.toLowerCase())
        )
        .max(5)
        .default([]),
    updatedWithinDays: z.number().int().min(1).max(366).nullable().default(null),
    repo: z.string().trim().min(1).max(100).nullable().default(null),
    running: z.boolean().default(false),
    archived: z.boolean().default(false),
    sort: z.enum(['newest', 'oldest']).default('newest'),
})

// a git branch or ref name: no spaces, no leading dash (a git option) and none of the
// characters git refuses or a shell reads. the worker quotes it as well
export const gitRefSchema = z
    .string()
    .max(100)
    .regex(/^(?!-)[^\s~^:?*[\\;$`|&<>(){}'"!]+$/, 'not a valid branch name')

/**
 * The reasoning level of a session. A page from before levels sends a speed: fast reads as
 * low and deep as high.
 */
export const sessionEffortSchema = z
    .enum([...REASONING_LEVELS, 'fast', 'deep'])
    .transform((value) => readSessionEffort(value) ?? DEFAULT_REASONING_LEVEL)

/** the repository link of a session */
export const repoUrlSchema = z
    .string()
    .url()
    .refine((value) => /^https?:\/\//i.test(value), 'repoUrl must be an http(s) link')

export const createSessionSchema = z.object({
    title: z.string().max(100).optional(),
    type: z.enum(['WEB', 'SEARCH']).optional(),
    prompt: z.string().min(1, 'prompt is required').optional(),
    projectId: z.string().uuid().optional(),
    repoUrl: repoUrlSchema.optional(),
    branch: gitRefSchema.optional(),
    gitRef: gitRefSchema.optional(),
    issueNumber: z.number().int().positive().optional(),
    billingSource: z.enum(['CREDITS', 'OWN_KEY']).optional(),
    provider: z.string().trim().max(64).optional(),
    model: z.string().trim().max(200).optional(),
    // session configuration; a field left out takes the user's default
    planFirst: z.boolean().optional(),
    effort: sessionEffortSchema.optional(),
    openPullRequest: z.boolean().optional(),
    // plugins and mcp servers switched off for this session only (the + menu)
    disabledPlugins: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    disabledMcps: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
})

export const getSessionByIdSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

/** GET /session/:id?messageLimit=0 is the light read (header, menu, status): no chat */
export const getSessionQuerySchema = z.object({
    messageLimit: z.coerce.number().int().min(0).max(1000).optional(),
})

export const renameSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})
export const renameSessionBodySchema = z.object({
    // spaces alone are not a title: the row would show no name
    title: z.string().trim().min(1, 'title is required').max(100),
})

export const archiveSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const unarchiveSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const pinSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const unpinSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

// the + menu switches of an open session, saved as soon as one changes (P2-a)
export const saveSessionSwitchesParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const saveSessionSwitchesBodySchema = z.object({
    disabledPlugins: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    disabledMcps: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
})

export const unarchiveSessionsBodySchema = z.object({
    sessionIds: z.array(z.string().uuid('Invalid session ID')).min(1).max(100),
    pins: z
        .array(
            z.object({
                sessionId: z.string().uuid('Invalid session ID'),
                pinnedAt: z.coerce.date(),
            })
        )
        .max(100)
        .optional(),
})

export const updateSessionTagsParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})
export const updateSessionTagsBodySchema = z.object({
    // the list filter sends tags joined by commas, so a tag cannot hold one
    tags: z
        .array(
            z
                .string()
                // the list filter trims each tag, so a saved tag is trimmed too, else the
                // filter never finds it
                .trim()
                .min(1, 'A tag cannot be empty')
                .max(30)
                .regex(/^[^,]*$/, 'A tag cannot contain a comma')
        )
        .max(1, 'Only one tag is allowed per session'),
})

// the web asks the user to type "delete" first; the server checks it too (#636)
export const deleteAllSessionsSchema = z.object({
    confirm: z.literal('delete', { message: 'type delete to confirm' }),
})

export const deleteSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const disconnectSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const previewActivityParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const stopSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const proxyPreviewParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
    port: z
        .preprocess(
            (val) => (val !== undefined && val !== null ? Number(val) : 3000),
            z.number().int().min(1).max(65535)
        )
        .default(3000),
})

export const streamSearchResponseParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const streamSearchResponseBodySchema = z.object({
    prompt: z.string().min(1, 'prompt is required'),
    messageHistory: z
        .array(
            z.object({
                role: z.preprocess(
                    (val) => (typeof val === 'string' ? val.toLowerCase() : val),
                    z.enum(['user', 'assistant', 'system'])
                ),
                content: z.string().optional().default(''),
            })
        )
        .optional(),
})

export const getSessionDiffParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const getSessionFileContentParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

/** the most lines one range read returns (#659) */
const MAX_FILE_RANGE_LINES = 500

const lineNumberSchema = z
    .string()
    .regex(/^[1-9]\d{0,8}$/, 'use a line number from 1')
    .transform(Number)

export const getSessionFileContentQuerySchema = z
    .object({
        path: z.string().min(1, 'path is required'),
        /** 1: the whole picture in base64 (the Editor's image view, FL1) */
        raw: z.enum(['0', '1']).optional(),
        /** only these lines, both ends included (#659) */
        from: lineNumberSchema.optional(),
        to: lineNumberSchema.optional(),
    })
    .superRefine(({ raw, from, to }, ctx) => {
        if (from === undefined && to === undefined) return
        const refuse = (message: string) =>
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message })
        if (from === undefined || to === undefined) return refuse('send both from and to')
        if (raw === '1') return refuse('a picture has no lines')
        if (from > to) return refuse('to cannot be before from')
        if (to - from + 1 > MAX_FILE_RANGE_LINES) {
            refuse(`at most ${MAX_FILE_RANGE_LINES} lines at once`)
        }
    })

export const saveSessionFileParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const saveSessionFileBodySchema = z.object({
    path: z.string().min(1, 'path is required').max(1024, 'path is too long'),
    content: z.string({ error: 'content is required' }),
    /** a new file ("Put back" in the Editor): refused (409) when the path is taken */
    create: z.boolean().optional(),
    /** the new file is a program (git's mode 100755) */
    executable: z.boolean().optional(),
})

export const deleteSessionFileParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const deleteSessionFileQuerySchema = z.object({
    path: z.string().min(1, 'path is required').max(1024, 'path is too long'),
})

export const renameSessionFileParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const renameSessionFileBodySchema = z.object({
    from: z.string().min(1, 'from is required').max(1024, 'from is too long'),
    to: z.string().min(1, 'to is required').max(1024, 'to is too long'),
})

export const sessionFolderParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

/** New folder in the Explorer (FL3) */
export const createSessionFolderBodySchema = z.object({
    path: z.string().min(1, 'path is required').max(1024, 'path is too long'),
})

/** Delete on a folder in the Explorer (FL3) */
export const deleteSessionFolderQuerySchema = z.object({
    path: z.string().min(1, 'path is required').max(1024, 'path is too long'),
})

export const formatSessionFileParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

/** Format document (LS4): the text of the tab, formatted by the file's extension */
export const formatSessionFileBodySchema = z.object({
    path: z.string().min(1, 'path is required').max(1024, 'path is too long'),
    content: z.string({ error: 'content is required' }),
})

export const getSessionPullRequestsParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const createSessionPullRequestParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

// Start without repo and Retry push (repo + git flow)
export const sessionRepoParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const getSessionPreviewPortParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const submitQuestionAnswerParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const submitQuestionAnswerBodySchema = z.object({
    questionId: z.string().optional(),
    answer: z.union([z.string(), z.array(z.string())]),
})

export const getPendingQuestionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const getSessionDesktopViewportParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

// a page of messages: older than a sequence, at most 100 at once
export const getSessionMessagesQuerySchema = z.object({
    beforeSequence: z.preprocess(
        (val) => (val !== undefined && val !== '' ? Number(val) : undefined),
        z.number().int().min(0).optional()
    ),
    limit: z.preprocess(
        (val) => (val !== undefined && val !== '' ? Number(val) : undefined),
        z.number().int().min(1).max(100).default(50)
    ),
})

export const resumeSessionParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const browserStepsParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const browserStepsQuerySchema = z.object({
    limit: z.preprocess(
        (val) => (val !== undefined && val !== '' ? Number(val) : undefined),
        z.number().int().min(1).max(300).default(50)
    ),
})

export const browserStepParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
    stepId: z.string().regex(/^[a-z0-9-]{1,40}$/, 'Invalid step id'),
})

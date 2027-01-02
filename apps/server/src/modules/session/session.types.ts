import type {
    AppPort,
    SessionEffort,
    SessionRunConfig,
    SessionSwitches,
    SpendLimitKind,
} from '@december/shared'

export type StoredSessionFile = {
    path: string
    key: string
    contentType?: string
    size: number
}

export type SessionFilters = {
    type?: 'WEB' | 'SEARCH'
    isArchived?: boolean
    tags?: string[]
    sortBy?: 'updatedAt' | 'createdAt'
    sortOrder?: 'asc' | 'desc'
    search?: string
    searchIn?: 'title' | 'all'
    /** title contains any of these words (AI search filters) */
    titleAny?: string[]
    updatedAfter?: Date
    /** one repository, matched without case: `owner/name`, or a name alone (any owner) */
    repoName?: string
    page?: number
    limit?: number
    vmStatus?: string
    /** only sessions that opened a pull request */
    hasPr?: boolean
    /** pinned sessions first (newest pin first), then the asked sort */
    pinnedFirst?: boolean
    /** only sessions where the agent waits for an answer */
    needsAnswer?: boolean
}

/** prUpdatedAt: the last change of the pull request on the host */
export type PullRequestSortBy = 'updatedAt' | 'createdAt' | 'prOpenedAt' | 'prUpdatedAt'

/**
 * where the last page ended: the sort values and the id of its last row. the next page
 * starts after it, so a row that moves while the user scrolls is not shown twice or skipped
 */
export type PullRequestCursor = {
    sortBy: PullRequestSortBy
    sortOrder: 'asc' | 'desc'
    /** ISO date of the sort column; null when the row has none (it sorts last) */
    value: string | null
    /** ISO date of the column that orders rows with the same or no value, when there is one */
    fallback: string | null
    id: string
}

export type PullRequestFilters = {
    /** the states to keep; 'open' also matches a row with no saved state */
    states?: Array<'open' | 'draft' | 'merged' | 'closed'>
    /** not sent: an open or draft pull request of an archived session is left out */
    isArchived?: boolean
    /** owner/name, or a name alone */
    repo?: string
    tag?: string
    search?: string
    sortBy?: PullRequestSortBy
    sortOrder?: 'asc' | 'desc'
    page?: number
    limit?: number
    /** the next page after this cursor; page is not used then */
    cursor?: PullRequestCursor
}

export type GetPullRequests = {
    userId: string
    filters: PullRequestFilters
}

export type RefreshStalePullRequests = {
    userId: string
}

/** sessions whose pull request state was just written, for the merged or closed notice */
export type NotifyPullRequestEnded = {
    sessions: { id: string; userId: string | null; previousState: string | null }[]
    state: 'open' | 'draft' | 'merged' | 'closed'
    number: number
    repoOwner: string
    repoName: string
    title?: string | null
}

export type ApplyPullRequestEvent = {
    gitProvider: 'GITHUB' | 'GITLAB'
    /** the host's id of the repository; rows that saved one match only by it */
    repoId?: string
    repoOwner: string
    repoName: string
    number: number
    state: 'open' | 'draft' | 'merged' | 'closed'
    title?: string
    additions?: number
    deletions?: number
    openedAt?: string | null
    mergedAt?: string | null
    closedAt?: string | null
    /** the last change of the pull request on the host */
    updatedAt?: string | null
    /** the head commit of the pull request; a new one clears the state of its checks */
    headSha?: string
}

/** the state of the checks on the head commit of a pull request (#672) */
export type PullRequestChecksState = 'pending' | 'passing' | 'failing'

/** one check suite of the head commit: its state, and when the host gave it (epoch ms) */
export type CheckSuiteState = {
    state: PullRequestChecksState
    at: number
}

/** Session.prChecksDetail: what Session.prChecks is made from */
export type PullRequestChecksDetail = {
    /** the pull request the checks are of: a later pull request of the session starts new */
    number: number
    /** the head commit the suites ran on */
    sha: string
    /** when this commit became the head, as far as the server knows (epoch ms) */
    at: number
    suites: Record<string, CheckSuiteState>
}

/** the columns of a session that keep the checks of its pull request */
export type PullRequestChecksRow = {
    prNumber: number | null
    prChecks: string | null
    prChecksDetail: unknown
}

/** a check suite started or finished on one pull request */
export type PullRequestCheckEvent = {
    number: number
    headSha: string
    suiteId: string
    state: PullRequestChecksState
    /** when the suite got this state on the host (epoch ms) */
    at: number
}

/** the server learnt the head commit of a pull request */
export type PullRequestHeadCommit = {
    number: number
    sha: string
    /** when the host saw the commit (epoch ms) */
    at: number
}

/** a check suite started or finished on the head commit of these pull requests (#672) */
export type ApplyPullRequestChecks = {
    gitProvider: 'GITHUB' | 'GITLAB'
    /** the host's id of the repository; rows that saved one match only by it */
    repoId?: string
    repoOwner: string
    repoName: string
    numbers: number[]
    headSha: string
    suiteId: string
    state: PullRequestChecksState
    /** when the suite got this state on the host; now when the event has no time */
    at?: string | null
}

/** sessions whose saved checks state just changed */
export type AnnounceChecksChange = {
    sessions: { id: string; userId: string }[]
}

export type GetUserSessions = {
    userId: string
    filters?: SessionFilters
}

export type CreateSession = {
    userId: string
    title?: string
    type?: 'WEB' | 'SEARCH'
    prompt?: string
    projectId?: string
    repoUrl?: string
    branch?: string
    gitRef?: string
    issueNumber?: number
    maxConcurrentSessions?: number
    billingSource?: 'CREDITS' | 'OWN_KEY'
    provider?: string
    model?: string
    planFirst?: boolean
    effort?: SessionEffort
    openPullRequest?: boolean
    disabledPlugins?: string[]
    disabledMcps?: string[]
    /** the web's new session: ask GitHub if December can see the repo and branch first */
    checkRepo?: boolean
    /** the web's new session at $0 may get the free plan; never GitHub, reviews or the CLI */
    allowFreePlan?: boolean
    /** the IP of the request, for the free plan limit per IP */
    ipAddress?: string
}

export type ResolveTurnConfig = {
    /** empty for a socket that is not signed in: the default config is used */
    userId?: string
    sessionId: string
    billingSource: 'CREDITS' | 'OWN_KEY'
    /** on December credits a Claude model (another provider is refused), else the key's model */
    model?: string
    provider?: string
    /** sent with a message: changes the session for this turn and the next ones */
    planFirst?: boolean
    effort?: SessionEffort
    /** the + menu switches; a list sent with a message replaces the saved one */
    disabledPlugins?: string[]
    disabledMcps?: string[]
}

export type RecordUserPrompt = {
    userId?: string
    sessionId: string
    prompt: string
    /** the line comments of a review sent from the Changes tab, kept on the message */
    review?: ReviewBlock | null
    /** what went with the prompt and is not in its text, kept on the message */
    sentWith?: SentWithBlock | null
}

/** one comment of a review from the Changes tab: a file, its lines and the text */
export type ReviewComment = {
    path: string
    /** the new-file lines (old-file lines for a deleted line); none for a whole file */
    startLine?: number
    endLine?: number
    side?: 'old' | 'new'
    /** the code the comment is about, as the diff showed it */
    quote?: string
    text: string
}

/** the review block of a user message: the chat shows it as a card */
export type ReviewBlock = {
    type: 'review'
    comments: ReviewComment[]
    note?: string
}

/**
 * The attached sessions (their ids) and the picked skills of a user message. The chat reads
 * them after a reload, so "Try again" sends the same message (#716)
 */
export type SentWithBlock = {
    type: 'sent_with'
    sessions?: string[]
    skills?: string[]
}

/** the sessions a prompt mentions with @session: (picked in the + menu or the @ menu) */
export type DescribeMentionedSessions = {
    userId?: string
    /** the session the prompt is sent to: it is never described to itself */
    sessionId: string
    mentionIds: string[]
}

/** what the agent is told about one mentioned session */
export type MentionedSession = {
    title: string | null
    repo: string | null
    branch: string | null
    prUrl: string | null
    firstPrompt: string | null
    lastReply: string | null
    /** the latest /compact summary of the session (S1-A) */
    summary?: string | null
    /** with no summary: the last replies, oldest first (S1-A) */
    recentReplies?: string[]
    /** the files the session changed, from the diff of its last run (S1-A) */
    changedFiles?: ChangedFile[]
    /** files changed past the ones listed */
    moreChangedFiles?: number
}

/** one file of a diff, with the lines added and removed */
export type ChangedFile = {
    path: string
    added: number
    removed: number
}

export type ToPromptWithMentions = {
    prompt: string
    sessions: MentionedSession[]
}

/** what a new prompt does (#637): start a run, reach the running agent, or wait in the web */
export type PromptRoute = 'run' | 'steer' | 'queued'

/** the account preference `messageWhileWorking` */
export type MessageWhileWorking = 'queue' | 'send'

export type DecidePromptRoute = {
    runActive: boolean
    mode: MessageWhileWorking
}

export type RoutePrompt = {
    userId?: string
    sessionId: string
}

/** what a prompt does, and the id of the run it claimed when it starts one */
export type RoutedPrompt = {
    route: PromptRoute
    runId: string | null
}

/** `run`: the run ended in between, and this message claimed a new one */
export type SteeringDelivery =
    | { delivery: 'steered'; runId: null }
    | { delivery: 'run'; runId: string }

/** a message for the running agent, as the worker reads it (run-steering.ts) */
export type SteeringMessage = {
    prompt: string
    userMessageSequence?: number
    attachments?: unknown[]
    skills?: string[]
    clientMessageId?: string
}

export type DeliverSteering = {
    sessionId: string
    message: SteeringMessage
}

export type ClaimSessionRun = {
    sessionId: string
}

export type ReleaseRun = {
    sessionId: string
    /** the run that was claimed and not queued */
    runId: string
}

export type GetUserRunDefaults = {
    userId: string
}

/** a session whose run state changed (R2) */
export type SessionStatusChange = {
    sessionId: string
}

/** the user-level `session_status` socket event: the run state of one session (R2) */
export type SessionStatusEvent = {
    sessionId: string
    vmStatus: string
    /** the computer of the session: the lists show "Computer on" */
    sandboxStatus: string | null
    needsAnswer: boolean
    /** the checks of the session's pull request, so open lists follow them (#672) */
    prChecks: PullRequestChecksState | null
}

/** the event and the user whose tabs get it */
export type RelayedSessionStatus = {
    userId: string
    status: SessionStatusEvent
}

export type MarkRunAccepted = {
    sessionId: string
    /** the run the server claimed for this session */
    runId: string
}

export type ResolveOwnKeyModel = {
    userId: string
    provider?: string
    model?: string
}

export type ResolveOwnKeyTurnModel = {
    userId: string
    sessionId: string
    provider?: string
    model?: string
}

/** the model of a session on the user's own key. empty when the request named none */
export type OwnKeyModel = {
    provider?: string
    model?: string
}

export type ToWalletTurnModel = {
    /** the model sent with the request */
    model?: string
    /** the model saved on the session */
    savedModel?: unknown
}

export type WalletTurnModel = {
    model: string
    provider: string
}

export type TurnConfig = SessionRunConfig &
    SessionSwitches & {
        model?: string
        provider?: string
    }

export type GetSession = {
    userId: string
    sessionId: string
    /** 0: the session without its chat; n: the newest n messages; left out: every message */
    messageLimit?: number
}

export type RenameSession = {
    userId: string
    sessionId: string
    title: string
}

export type ArchiveSession = {
    userId: string
    sessionId: string
}

export type UnarchiveSession = {
    userId: string
    sessionId: string
}

export type PinSession = {
    userId: string
    sessionId: string
}

/** the + menu switches of an open session; a list left out keeps its saved value */
export type SaveSessionSwitches = {
    userId: string
    sessionId: string
    disabledPlugins?: string[]
    disabledMcps?: string[]
}

export type UnpinSession = {
    userId: string
    sessionId: string
}

export type ArchiveMergedSessions = {
    userId: string
}

/** a pin that archive removed, so an undo can put it back in its old place */
export type RemovedPin = {
    sessionId: string
    pinnedAt: Date
}

export type UnarchiveSessions = {
    userId: string
    sessionIds: string[]
    /** pins to bring back with the undo, from archive merged or from the list row */
    pins?: RemovedPin[]
}

export type GetSessionCounts = {
    userId: string
}

export type SessionCounts = {
    /** the agent works, or only the computer is on: what the Running filter lists */
    running: number
    /** the agent asked a question and waits */
    needsAnswer: number
    /** the agent works or waits for an answer, each session once (Home Recent count) */
    needsYou: number
    openPullRequests: number
    merged: number
}

/** the repository filter of the list, split: owner is null for a name alone */
export type RepoFilter = {
    owner: string | null
    name: string
}

export type GetSessionFacets = {
    userId: string
    /** only sessions that opened a pull request (the Pull requests page) */
    hasPr?: boolean
}

/** the user's repositories (`owner/name` when the owner is known) and tags, for the menus */
export type SessionFacets = {
    repos: string[]
    tags: string[]
}

/** one spelling of a repository on the user's sessions, as the facets query reads it */
export type SessionFacetRepoRow = {
    githubRepoOwner: string | null
    githubRepoName: string | null
    /** only for an old row that has no saved name */
    repoUrl: string | null
    /** how many sessions have this spelling */
    sessions: number
}

export type SessionFacetRows = {
    repos: SessionFacetRepoRow[]
    tags: string[]
}

export type UpdateSessionTags = {
    userId: string
    sessionId: string
    tags: string[]
}

export type GetSessionMessages = {
    userId: string
    sessionId: string
    beforeSequence?: number
    limit?: number
}

export type DeleteSession = {
    userId: string
    sessionId: string
}

export type DeleteAllSessions = {
    userId: string
}

export type StopAllSessions = {
    userId: string
}

export type SessionComputer = {
    id: string
    vmId: string | null
    sandboxStatus: string | null
    vmStatus?: string | null
}

export type DeleteSessionComputers = {
    sessions: SessionComputer[]
}

export type DeleteIdleComputers = {
    // computers with no activity since this date go
    before: Date
    // how many one sweep queues
    limit?: number
}

export type SweepStrayComputers = {
    now?: Date
    // the env tag to sweep; this server's own by default
    tag?: string
}

export type PurgeExpiredSessions = {
    // sessions archived before this date go
    before: Date
    // how many sessions one batch takes
    batchSize?: number
}

export type QueueSandboxStops = {
    sessions: Array<{ id: string; vmId: string | null; sandboxStatus: string | null }>
}

export type EndSessionRuns = {
    sessionIds: string[]
}

export type DisconnectSession = {
    userId: string
    sessionId: string
}

export type TouchPreviewActivity = {
    sessionId: string
}

export type RecordPreviewActivity = {
    userId: string
    sessionId: string
}

export type ProxyPreview = {
    userId: string
    sessionId: string
    port: number
    reqPath?: string
}

export type SmartSearchSessions = {
    userId: string
    query: string
    signal?: AbortSignal
}

/** filters the model returns for a typed description, checked by smartSearchFiltersSchema */
export type SmartSearchFilters = {
    topic: string[]
    updatedWithinDays: number | null
    repo: string | null
    running: boolean
    archived: boolean
    sort: 'newest' | 'oldest'
}

export type BuildSmartSearchPrompt = {
    today: Date
    repoNames: string[]
}

export type StreamSearchResponse = {
    userId: string
    sessionId: string
    prompt: string
    messageHistory?: Array<{
        role: 'user' | 'assistant' | 'system'
        content: string
    }>
    res: import('express').Response
    signal?: AbortSignal
}

export type GetSessionDiff = {
    userId: string
    sessionId: string
}

export type RequestDiffRefresh = {
    sessionId: string
}

export type GetSessionFileContent = {
    userId: string
    sessionId: string
    path: string
}

export type GetSessionFileLines = GetSessionFileContent & {
    /** 1-based, both ends included */
    from: number
    to: number
}

export type SaveSessionFile = {
    userId: string
    sessionId: string
    path: string
    content: string
    /** a new file: refused when the path is taken */
    create?: boolean
    /** the new file is a program */
    executable?: boolean
}

/** the owner's session a file write goes to */
export type FindWritableMachine = {
    userId: string
    sessionId: string
    /** the 409 message when the machine is paused; the default asks to resume to save */
    pausedMessage?: string
}

export type DeleteSessionFile = {
    userId: string
    sessionId: string
    path: string
}

export type RenameSessionFile = {
    userId: string
    sessionId: string
    from: string
    to: string
}

/** a folder of the workspace for New folder and Delete in the Explorer (FL3) */
export type SessionFolderRequest = {
    userId: string
    sessionId: string
    path: string
}

/** a picture of the workspace for the Editor's image view (FL1) */
export type GetSessionPicture = {
    userId: string
    sessionId: string
    path: string
}

/** a picture of the workspace; size is in bytes */
export interface WorkspacePicture {
    path: string
    size: number
    mime: string
    base64: string
}

/** what the picture script printed */
export type WorkspacePictureRead =
    | { kind: 'missing' }
    | { kind: 'tooBig'; size: number }
    | { kind: 'picture'; size: number; base64: string }

/** the text of an Editor tab to format with the project's formatter (LS4) */
export type FormatSessionFile = {
    userId: string
    sessionId: string
    path: string
    content: string
}

export type FormatterName = 'prettier' | 'ruff' | 'black' | 'gofmt' | 'rustfmt'

/** the formatted text; the file itself is not written */
export interface FormattedWorkspaceFile {
    path: string
    content: string
    formatter: FormatterName
}

/** what the format script printed */
export type FormatOutput =
    | { kind: 'none' }
    | { kind: 'broken' }
    | { kind: 'formatted'; formatter: FormatterName; content: string }
    | { kind: 'failed'; formatter: FormatterName; message: string }

/** the file the Explorer renamed, both paths relative to /workspace */
export interface RenamedWorkspaceFile {
    from: string
    to: string
}

/** the file the Editor tab saved; size is in bytes */
export interface SavedWorkspaceFile {
    path: string
    size: number
}

export type ParseWorkspaceFileRead = {
    path: string
    stdout: string
}

/** one file of the session workspace for the file viewer; size is in bytes */
export interface WorkspaceFileContent {
    path: string
    content: string
    binary: boolean
    truncated: boolean
    size?: number
}

/** some lines of a workspace file (#659); fewer than asked for when the file ends first */
export interface WorkspaceFileLines {
    path: string
    from: number
    lines: string[]
    /** the lines of the whole file */
    lineCount: number
    binary: boolean
}

export type ParseWorkspaceFileLines = {
    path: string
    from: number
    to: number
    stdout: string
}

export type GetSessionPullRequests = {
    userId: string
    sessionId: string
}

export type ReadSessionPullRequest = {
    session: SavedPullRequestRow & { id: string }
}

/** GET /session/:id/pull-requests */
export type SessionPullRequests = {
    /** the newest pull request (the pr* fields of the session), or null */
    pullRequest: SessionPullRequest | null
    /** every pull request of the session, newest first; the first is `pullRequest` */
    pullRequests: SessionPullRequest[]
    pushedBranch: string | null
    /** a run is going whose end opens a pull request ("Opens when this run ends") */
    pullRequestAsked: boolean
    /** the session has a GitHub or GitLab repository */
    hasRepository: boolean
}

/** one SessionPullRequest row as the list reads it */
export type SessionPullRequestRow = {
    number: number
    gitProvider: 'GITHUB' | 'GITLAB'
    url: string | null
    title: string | null
    state: string | null
    headRef: string | null
    baseRef: string | null
    openedAt: Date | null
    hostUpdatedAt: Date | null
    additions: number | null
    deletions: number | null
    changedFiles: number | null
}

export type ToRowPullRequest = {
    row: SessionPullRequestRow
    /** the session title, for a row with no title */
    sessionTitle: string | null
}

export type MergeSessionPullRequests = {
    rows: SessionPullRequestRow[]
    newest: SessionPullRequest | null
    sessionTitle: string | null
}

export type IsPullRequestAsked = {
    config: unknown
    hasRepository: boolean
    vmStatus: string
    pullRequests: SessionPullRequest[]
}

export type ResolvePullRequestUserToken = {
    userId: string
    gitProvider: 'GITHUB' | 'GITLAB'
    /** the repo owner: picks the GitHub App installation on that account */
    owner?: string
    /** the repo name: with it, an account with a new name on GitHub is still found */
    name?: string
}

/** "Create pull request": opens the pull request of the branch a run already pushed */
export type CreateSessionPullRequest = {
    userId: string
    sessionId: string
}

export type CreatedSessionPullRequest = {
    pullRequest: SessionPullRequest
    /** false: the session already had this pull request, nothing was opened */
    created: boolean
}

export type SavedPullRequestRow = {
    gitProvider: 'GITHUB' | 'GITLAB'
    title: string | null
    branch: string | null
    prNumber: number | null
    prUrl: string | null
    prState: string | null
    prTitle: string | null
    prBranch: string | null
    prAdditions: number | null
    prDeletions: number | null
    prOpenedAt: Date | null
    prUpdatedAt: Date | null
    prCheckedAt: Date | null
}

// what the worker caches after a run, or what the session row saved. a field that is not
// known is left out, so the web shows nothing for it instead of a guess
export type SessionPullRequest = {
    prNumber?: number
    /** the host of the repository, so the web names GitHub or GitLab */
    gitProvider?: 'GITHUB' | 'GITLAB'
    url?: string
    title: string
    state: string
    headRef: string
    baseRef?: string
    diffSummary?: {
        /** left out when the host does not count lines (GitLab) */
        additions?: number
        deletions?: number
        changedFiles?: number
    }
    ciStatus?: 'passing' | 'pending' | 'failed'
    createdAt?: string
    updatedAt?: string
}

export interface GetSessionPreviewPort {
    userId: string
    sessionId: string
}

export interface SessionPreviewPortResult {
    sessionId: string
    port: number | null
    ports: number[]
    previewUrl: string | null
    /** G4: the ports listening now, then the ones seen before that are not listening now */
    apps: AppPort[]
}

export interface SubmitQuestionAnswer {
    userId: string
    sessionId: string
    questionId?: string
    answer: string | string[]
}

export interface MarkQuestionAsked {
    sessionId: string
    // the agent's first question, shown in the inbox item
    question?: string
}

export interface ClearPendingQuestion {
    userId: string
    sessionId: string
}

/** a socket event names a session: the id comes from the client, so it can be anything */
export interface OwnsSession {
    userId?: string | null
    sessionId: unknown
}

export interface GetPendingQuestion {
    userId: string
    sessionId: string
}

export interface GetSessionDesktopViewport {
    userId: string
    sessionId: string
}

export interface SessionDesktopViewportResult {
    viewport: {
        url?: string
        title?: string
        action?: string
        screenshot?: string
        screenshotPath?: string
        consoleErrors?: string[]
        networkErrors?: string[]
        timestamp?: number
    } | null
}

/** the Resume button of the Computer and Terminal tabs: wakes a paused computer */
export type ResumeSession = {
    userId: string
    sessionId: string
}

export type ResumeSessionResult = {
    sessionId: string
    sandboxStatus: 'STARTING' | 'RUNNING'
}

/** what the terminal can do now, from the saved sandbox state */
export type TerminalStatus = 'none' | 'starting' | 'paused' | 'ready'

export type GetTerminalStatus = {
    userId: string
    sessionId: string
}

export type GetBrowserSteps = {
    userId: string
    sessionId: string
    /** the newest this many, default 50, at most 300 */
    limit?: number
}

export type GetBrowserStepShot = {
    userId: string
    sessionId: string
    stepId: string
}

/** one browser or computer step of the agent, newest last (the worker writes them) */
export type BrowserStep = {
    id: string
    action: string
    label: string
    url: string
    title: string
    at: number
    /** the tool call of the step: a chat row finds its picture by it (DT4-A) */
    toolCallId: string | null
    /** the pointer of a computer step, in screen pixels */
    x: number | null
    y: number | null
    hasPicture: boolean
}

/** one event of a run, relayed from the worker by socket.ts (#636) */
export type HandleRunEvent = {
    sessionId: string
    event: {
        type?: string
        error?: unknown
        balanceInCents?: unknown
        /** on AgentEnd: the run failed (the worker sent an AgentError before it) */
        failed?: unknown
        /** on AgentEnd: the run was stopped (#637), with the reason ('user' | 'limit' | 'credits') */
        stopped?: unknown
        reason?: unknown
        /** on AgentEnd: the run waits for the user ('step_limit' | 'question', ST1-B, ST6-B) */
        waiting?: unknown
        /** on AgentEnd: the worker shut down and handed the run to another one (ST5-B) */
        handedOff?: unknown
        /** on SpendLimitReached (#638): the limit the charge or the start reached */
        kind?: unknown
    }
}

// spend limits (#638)
export type PauseAtLimit = {
    sessionId: string
}

export type AnswerLimitQuestion = {
    userId: string
    sessionId: string
    /** the id of the question card. an answer to another card is not for the limit question */
    questionId?: string
    answer: string | string[]
}

/** what a held run adds to the run of a new prompt (the held text is in the history) */
export type HeldRunParts = {
    attachments: unknown[]
    skills: string[]
}

export type MergeHeldRun = {
    /** the held run that the new prompt replaces, or null */
    heldRun: HeldRunParts | null
    /** the files and skills of the new prompt */
    attachments: unknown[]
    skills: string[]
}

export type ContinueAtLimit = {
    userId: string
    sessionId: string
    kind: SpendLimitKind
    /** the run that was held before it started; none when a running session was paused */
    heldRun: Record<string, unknown> | null
}

export type PromptAtLimit = {
    /** empty for a socket that is not signed in */
    userId?: string
    sessionId: string
    billingSource: 'CREDITS' | 'OWN_KEY'
}

export type InvalidateRecentSessions = {
    userId: string
}

/** what the limit question is made from */
export type ToLimitQuestionPrompt = {
    sessionId: string
    kind: SpendLimitKind
    limitCents: number
}

/** the limit question, in the shape of the agent's question (AskQuestionPrompt) */
export type LimitQuestionPrompt = {
    type: 'AskQuestionPrompt'
    source: 'spend-limit'
    kind: SpendLimitKind
    sessionId: string
    questionId: string
    questions: Array<{ question: string; options: string[] }>
}

export type IsUserWatchingSession = {
    sessionId: string
    userId: string
}

export type NotifySessionOwner = {
    owner: { id: string; userId: string; title: string | null }
    kind:
        | 'SESSION_FINISHED'
        | 'SESSION_NEEDS_INPUT'
        | 'SESSION_FAILED'
        | 'LOW_CREDITS'
        | 'SPEND_LIMIT'
    detail?: string
}

/** who asks for the stop of a run (#637): the user (stop button) or a spend limit */
export type RunStopReason = 'user' | 'limit' | 'credits'

export type RequestRunStop = {
    sessionId: string
    /** the owner of the session */
    userId: string
    reason: RunStopReason
}

export type StopSession = {
    userId: string
    sessionId: string
}

/**
 * The state the stop leads to. The worker saves it a moment later, when the run has ended
 * and the sandbox is paused.
 */
export type StopSessionResult = {
    sessionId: string
    vmStatus: string
    sandboxStatus: string | null
}

export type GetRunningSandboxes = {
    userId: string
}

/** one row of the "running now" list of the sandbox settings (#637) */
export type RunningSandbox = {
    sessionId: string
    title: string | null
    /** `owner/name`, null for a session with no repository */
    repoFullName: string | null
    /** when the sandbox last started or resumed; the start of the session when not saved */
    startedAt: Date
    /** the session's cost so far on december credits */
    costInCents: number
    sandboxStatus: 'STARTING' | 'RUNNING'
    /** the agent works now: the idle time does not run while it does */
    working: boolean
    /** when the idle sweep pauses it if nothing happens before; null while the agent works */
    stopsAt: Date | null
}

export type StopRunningSandboxes = {
    userId: string
}

/** a GitHub repo as one user's token sees it (repo + git flow, S2) */
export type ReadGithubRepo = {
    owner: string
    name: string
    /** null asks with no token: a public repo still answers */
    token: string | null
}

/**
 * GitHub's answer about a repo or a branch. `unknown`: GitHub is down, rate limited or
 * unreachable, so the caller does not block on it
 */
export type GithubRepoRead =
    | { state: 'found'; defaultBranch: string | null }
    | { state: 'missing' }
    | { state: 'unknown' }

export type ReadGithubBranch = ReadGithubRepo & { branch: string }

export type GithubBranchRead = { state: 'found' } | { state: 'missing' } | { state: 'unknown' }

export type CheckRepoAccess = {
    userId: string
    owner: string
    name: string
    branch?: string
}

export type ClearSessionRepo = {
    userId: string
    sessionId: string
}

export type QueuePushWork = {
    userId: string
    sessionId: string
}

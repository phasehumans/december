import { BashTool } from './bash'
import { BrowserTool } from './browser'
import { BrowserActionTool } from './browser_action'
import { defaultDeferredRegistry } from './deferred-registry'
import { EditFileTool } from './edit'
import { EditDiffTool } from './edit_diff'
import { ManageTaskTool } from './manage_task'
import { ReadFileTool } from './read'
import { SearchToolsTool } from './search_tools'
import { UpdatePlanTool } from './update_plan'
import { WebFetchTool } from './web_fetch'
import { WebSearchTool } from './web_search'
import { EnterWorktreeTool, ExitWorktreeTool } from './worktree'
import { WriteFileTool } from './write'

export * from './worktree'

export * from './bash'
export * from './bash-operations'
export * from './read'
export * from './view_image'
export * from './write'
export * from './ls'
export * from './edit'
export * from './edit_diff'
export * from './find'
export * from './grep'
export * from './ask_question'
export * from './manage_task'
export * from './update_plan'
export * from './browser'
export * from './browser_action'
export * from './web_search'
export * from './web_fetch'
export * from './diff_preview'
export * from './fuzzy_patch'
export * from './deferred-registry'
export * from './search_tools'
export * from './code_intelligence'
export * from './mcp'
export * from './plugins'
export * from './snapshot'
export * from './file-mutation-queue'
export { Type, type Static } from '@sinclair/typebox'

export const FOUNDATIONAL_TOOLS = [ReadFileTool, WriteFileTool, EditFileTool, BashTool]

// search_tools is the only way the agent can activate DEFERRED_TOOLS and non-eager MCP tools.
// manage_task is always loaded: the bash tool moves a long command to the background and
// tells the model to read it with manage_task, so the model must have it at that moment.
// web_search and web_fetch are always loaded too: the model reads docs and error pages
// with them, and a tool it must find first is a tool it does not use.
export const CORE_TOOLS = [
    ReadFileTool,
    WriteFileTool,
    EditFileTool,
    BashTool,
    ManageTaskTool,
    WebSearchTool,
    WebFetchTool,
    SearchToolsTool,
    UpdatePlanTool,
]

export const DEFERRED_TOOLS = [BrowserTool, BrowserActionTool, EditDiffTool]

// Pre-register standard deferred tools in defaultDeferredRegistry
defaultDeferredRegistry.register(BrowserTool, {
    category: 'web',
    keywords: ['browser', 'render', 'html', 'scrape', 'page', 'url', 'browse', 'webpage'],
})
defaultDeferredRegistry.register(BrowserActionTool, {
    category: 'web',
    keywords: [
        'browser_action',
        'click',
        'type',
        'screenshot',
        'dom',
        'test',
        'input',
        'form',
        'ui',
        'localhost',
    ],
})
defaultDeferredRegistry.register(EnterWorktreeTool, {
    category: 'git',
    keywords: [
        'worktree',
        'enter_worktree',
        'isolated',
        'sandbox',
        'branch',
        'safe',
        'speculative',
        'refactor',
    ],
})
defaultDeferredRegistry.register(ExitWorktreeTool, {
    category: 'git',
    keywords: ['worktree', 'exit_worktree', 'cleanup', 'keep', 'merge', 'discard', 'restore'],
})
defaultDeferredRegistry.register(EditDiffTool, {
    category: 'editor',
    keywords: ['edit_diff', 'diff', 'patch', 'unified_diff'],
})

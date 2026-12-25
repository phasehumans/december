export interface SkillMetadata {
    name: string
    description: string
    argumentHint?: string
    license?: string
    tags?: string[]
    model?: {
        recommended?: string
        temperature?: number
    }
    disable?: boolean
    dependencies?: {
        bins?: string[]
        skills?: string[]
    }
    allowedTools?: string[]
    /** `disable-model-invocation: true`: only the user starts it, so the agent does not see it */
    userOnly?: boolean
    /** `context: fork`: it runs in a subagent. Any other skill is read into the chat */
    context?: 'fork'
}

export type SkillOrigin =
    | 'workspace'
    | 'declared'
    | 'workspace-plugin'
    | 'global'
    | 'global-plugin'
    | 'builtin'
    /** saved on the December account, read from the terminal's copy of it */
    | 'account'

export interface DiscoveredSkill {
    name: string
    metadata: SkillMetadata
    directoryPath: string
    /** Absolute path to SKILL.md. Empty for a skill that is not a file on this machine */
    entryFilePath: string
    /** The text after the front matter, for a skill that is not a file on this machine */
    content?: string
    origin: SkillOrigin
    scripts: string[]
    references: string[]
    examples?: string[]
    resources?: string[]
    /** Folder name of the plugin that ships this skill, when it comes from a plugin */
    pluginId?: string
    /** False when the skill or its plugin is turned off. Only set by discovery. */
    enabled?: boolean
}

export interface SkillsConfigEntry {
    path: string
    include_only?: string[]
    exclude?: string[]
}

export interface SkillsConfigFile {
    inherits?: SkillsConfigEntry[]
    entries?: SkillsConfigEntry[]
}

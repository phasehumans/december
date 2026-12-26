// the browser sign-in (oauth) of a plugin's hosted mcp server (#671)

import type { PendingMcpSignIn } from '@december/tools/mcp-oauth'

export interface PluginSignInRef {
    userId: string
    /** the name of an installed plugin */
    plugin: string
}

export interface SignInCallback {
    userId: string
    state: string
    /** null when the user pressed "deny" */
    code: string | null
    /** the `iss` of the callback, when the server sends one */
    issuer?: string
}

/** how the callback ended, and the plugin page to go back to */
export interface SignInOutcome {
    /** null when the sign-in is not known: it is too old, or another account started it */
    plugin: string | null
    isDone: boolean
}

export interface ServerUrls {
    userId: string
    serverUrls: string[]
}

/** a started sign-in, kept encrypted until the browser comes back */
export interface StartedSignIn {
    userId: string
    plugin: string
    pending: PendingMcpSignIn
}

export type SignInState = 'signed_in' | 'signed_out' | 'ended'

/** the sign-in of a plugin as the web shows it: never a token */
export interface PublicSignIn {
    state: SignInState
    /** the email or name, when the server gave one */
    account: string | null
}

export interface SignInRow {
    serverUrl: string
    account: string | null
    endedAt: Date | null
}

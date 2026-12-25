import { isSandboxSecretName, maskSecretValues } from '@december/shared'

import { isSensitiveEnvKey } from '../env-sanitizer'

/**
 * A `$NAME` that the browser types from the environment of the user (a test sign-in).
 * The names follow the secrets of December Cloud. A key, a token or a secret of a service
 * never goes into a page, also when the user says yes: a page can send it away.
 */

/** the names of the credentials of a service: AWS_SECRET_ACCESS_KEY, NPM_TOKEN, JWT_SECRET */
const SERVICE_CREDENTIAL = /_(KEY|TOKEN|SECRET)$/i

/** why the browser does not type this name, or undefined when it may */
export const typedSecretProblem = (name: string): string | undefined => {
    if (!isSandboxSecretName(name)) {
        return `$${name} is a system name. December does not type it into a page.`
    }
    if (isSensitiveEnvKey(name) || SERVICE_CREDENTIAL.test(name)) {
        return `$${name} is a key, a token or a secret by its name. December does not type it into a page. Use another variable for a test sign-in.`
    }
    return undefined
}

/** the site of a page for a question: the origin, or the address of a local file */
export const pageLabelOf = (url: string | undefined): string | undefined => {
    if (!url) return undefined
    try {
        const { origin } = new URL(url)
        return origin === 'null' ? url.split(/[?#]/)[0] : origin
    } catch {
        // Intentionally swallowed: an address that does not parse is shown as it is
        return url
    }
}

/**
 * The text with each typed value written as its `$NAME`, also in the form a URL has it.
 * A page can print what it got (a console error, a failed request with the form values).
 */
export const maskTypedSecrets = (text: string, typed: Map<string, string>): string => {
    if (!text || typed.size === 0) return text
    const values = Object.fromEntries(typed)
    const encoded = Object.fromEntries(
        [...typed]
            .map(([name, value]) => [name, encodeURIComponent(value)] as const)
            .filter(([name, value]) => value !== typed.get(name))
    )
    return maskSecretValues(maskSecretValues(text, values), encoded)
}

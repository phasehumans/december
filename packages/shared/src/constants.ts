export const DEFAULT_DEV_WEB_URL = 'http://localhost:2000'
export const DEFAULT_PROD_WEB_URL = 'https://trydecember.com'

export const CHANGELOG_URL = `${DEFAULT_PROD_WEB_URL}/docs/changelog`

export const DEFAULT_DEV_APP_URL = 'http://localhost:3000'
export const DEFAULT_PROD_APP_URL = 'https://app.trydecember.com'

export const DEFAULT_DEV_SERVER_URL = 'http://localhost:4000'
export const DEFAULT_PROD_SERVER_URL = 'https://api.trydecember.com'

export type EnvironmentMode = 'development' | 'test' | 'production'

export const getWebUrl = (env?: string): string =>
    process.env.WEB_URL ||
    (env === 'production' || process.env.NODE_ENV === 'production'
        ? DEFAULT_PROD_WEB_URL
        : DEFAULT_DEV_WEB_URL)

export const getAppUrl = (env?: string): string =>
    process.env.APP_URL ||
    (env === 'production' || process.env.NODE_ENV === 'production'
        ? DEFAULT_PROD_APP_URL
        : DEFAULT_DEV_APP_URL)

export const getServerUrl = (env?: string): string =>
    process.env.SERVER_URL ||
    (env === 'production' || process.env.NODE_ENV === 'production'
        ? DEFAULT_PROD_SERVER_URL
        : DEFAULT_DEV_SERVER_URL)

export const getApiV1Url = (env?: string): string => `${getServerUrl(env)}/api/v1`

// the git author of the commits the agent makes in a sandbox
export const AGENT_GIT_NAME = 'December Agent'
export const AGENT_GIT_EMAIL = 'agent@trydecember.com'

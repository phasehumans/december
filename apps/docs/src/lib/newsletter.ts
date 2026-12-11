/**
 * Buttondown account that collects blog subscribers and emails new posts (it can read /rss.xml).
 * Empty: the subscribe form under each post is not shown.
 */
export const BUTTONDOWN_USERNAME = 'phasehumans'

export const buttondownSubscribeUrl = (username: string) =>
    `https://buttondown.com/api/emails/embed-subscribe/${encodeURIComponent(username)}`

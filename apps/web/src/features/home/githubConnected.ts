/**
 * "GitHub is connected" shows once on Home, right after the user comes back from GitHub.
 * The browser leaves the page for that, so a mark in sessionStorage carries it across.
 */
const STARTED_KEY = 'december:github-connect-started'

/** a Connect GitHub link on Home was pressed */
export const markGithubConnectStarted = () => {
    try {
        window.sessionStorage.setItem(STARTED_KEY, '1')
    } catch {
        // storage is blocked: the line does not show, the connect still works
    }
}

export const hasGithubConnectStarted = (): boolean => {
    try {
        return window.sessionStorage.getItem(STARTED_KEY) === '1'
    } catch {
        // storage is blocked: nothing was marked
        return false
    }
}

export const clearGithubConnectStarted = () => {
    try {
        window.sessionStorage.removeItem(STARTED_KEY)
    } catch {
        // storage is blocked: nothing to clear
    }
}

/** opens the Repositories list of the + menu of the Home box */
const OPEN_REPO_LIST_EVENT = 'december:open-repo-list'
/** a repository was picked for the Home box, from any list */
const REPO_PICKED_EVENT = 'december:repo-picked'

const listen = (name: string) => (listener: () => void) => {
    window.addEventListener(name, listener)
    return () => window.removeEventListener(name, listener)
}

export const openRepoList = () => window.dispatchEvent(new Event(OPEN_REPO_LIST_EVENT))
export const onOpenRepoList = listen(OPEN_REPO_LIST_EVENT)
export const announceRepoPicked = () => window.dispatchEvent(new Event(REPO_PICKED_EVENT))
export const onRepoPicked = listen(REPO_PICKED_EVENT)

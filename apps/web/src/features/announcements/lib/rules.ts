/** the card opens this long after Home loads (W2-A), as the Super Crew card did */
export const ANNOUNCEMENT_DELAY_MS = 3000

/** the picture is drawn at 306 x 167; upload it at about twice that */
export const ANNOUNCEMENT_PICTURE_SIZE = { width: 680, height: 372 }

interface OpenInput {
    isAuthenticated: boolean
    isHome: boolean
    /** phones never get the card (M1-A) */
    isPhone: boolean
    /** the Super Crew card is open from the sidebar: never two cards in the corner */
    isSuperCrewOpen: boolean
    /** closed or clicked in this visit: the next one waits for the next visit to Home (Q1-A) */
    isDone: boolean
    /** a card with a picture waits until the picture is loaded (or failed), so it opens once */
    isPictureSettled: boolean
}

export const shouldOpenAnnouncement = (input: OpenInput) => {
    const { isAuthenticated, isHome, isPhone, isSuperCrewOpen, isDone, isPictureSettled } = input
    return isAuthenticated && isHome && !isPhone && !isSuperCrewOpen && !isDone && isPictureSettled
}

/** "/settings/models" opens in the app; an https link opens in a new tab */
export const isInAppLink = (url: string) => url.startsWith('/') && !url.startsWith('//')

/**
 * A link value that opens no page: the card shows the command that installs the CLI and the
 * button copies it. The same word as in apps/server/src/modules/announcement/announcement.utils.ts
 */
export const CLI_INSTALL_ACTION = 'cli-install'

export const isCliInstallAction = (url: string) => url.trim() === CLI_INSTALL_ACTION

/** the card stays this long after the copy, so the person sees "Copied" */
export const COPIED_CLOSE_MS = 1200

import React from 'react'

export type TabTitleMark = 'working' | 'finished' | 'needs-answer' | null

const MARKS: Record<Exclude<TabTitleMark, null>, string> = {
    working: '●',
    finished: '✓',
    'needs-answer': '?',
}

/** the text of the browser tab for a session (WK6-B): one mark, then the session's name */
export const sessionTabTitle = (title: string, mark: TabTitleMark): string =>
    mark ? `${MARKS[mark]} ${title}` : title

/** needs answer wins over working, as in the lists; "finished" shows only with no other state */
export const tabTitleMark = (state: {
    isWorking: boolean
    needsAnswer: boolean
    finishedAway: boolean
}): TabTitleMark => {
    if (state.needsAnswer) return 'needs-answer'
    if (state.isWorking) return 'working'
    return state.finishedAway ? 'finished' : null
}

/**
 * WK6-B: the browser tab of an open session reads the session's name, with a mark for
 * what the session does: a dot while December works, a question mark while it waits for
 * an answer, and a check when the work finished while the tab was not in view. The check
 * goes when the tab is in view again. Leaving the session brings the app's title back.
 */
export const useSessionTabTitle = ({
    title,
    isWorking,
    needsAnswer,
}: {
    title: string | null | undefined
    isWorking: boolean
    needsAnswer: boolean
}) => {
    const [finishedAway, setFinishedAway] = React.useState(false)
    const wasWorkingRef = React.useRef(isWorking)

    React.useEffect(() => {
        if (wasWorkingRef.current && !isWorking && document.hidden) setFinishedAway(true)
        if (isWorking) setFinishedAway(false)
        wasWorkingRef.current = isWorking
    }, [isWorking])

    React.useEffect(() => {
        const onVisibility = () => {
            if (!document.hidden) setFinishedAway(false)
        }
        document.addEventListener('visibilitychange', onVisibility)
        return () => document.removeEventListener('visibilitychange', onVisibility)
    }, [])

    // the app's own title, as the page had it when the session opened
    const appTitleRef = React.useRef<string | null>(null)
    React.useEffect(() => {
        appTitleRef.current = document.title
        return () => {
            if (appTitleRef.current !== null) document.title = appTitleRef.current
        }
    }, [])

    React.useEffect(() => {
        const name = title?.trim()
        if (!name) return
        document.title = sessionTabTitle(
            name,
            tabTitleMark({ isWorking, needsAnswer, finishedAway })
        )
    }, [title, isWorking, needsAnswer, finishedAway])
}

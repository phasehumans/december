/**
 * Asks the open session's chat to send a prompt, or its prompt box to take a picture, from
 * outside the chat (the "Test the app" button, the Computer tab's Select area). Each call
 * returns false when no chat of that session took it.
 */

const SEND_PROMPT_EVENT = 'december:send-prompt'
const ADD_TO_PROMPT_EVENT = 'december:add-to-prompt'

interface SendPromptDetail {
    sessionId: string
    text: string
}

interface AddToPromptDetail {
    sessionId: string
    file: File
    /** goes after what is already typed */
    text: string
}

/**
 * CU14-A + DV1-B: the prompt of the "Test the app" button. The agent tests in the
 * computer's Chromium and records it (the computer tool's start_recording/stop_recording)
 */
export const TEST_APP_PROMPT =
    'Test this change on the computer. Start the app if it is not running and open it in Chrome on the desktop. Start a screen recording with the computer tool, click through what changed, then stop the recording. Take screenshots of what you check and share them with the recording.'

/** RC12-A: the words that go with a picture of the screen */
export const SCREEN_AREA_TEXT = 'On the screen: '

/**
 * The file name of that picture. The extension stays: the checks here and on the server read
 * the file type from it. Two pictures may share the name: chips go by their place in the
 * list, stored files by id, and the worker numbers the second one
 */
export const SCREEN_AREA_FILE_NAME = 'screen selection.png'

/** what a file's chip says. the server stores the picture above as "screen_selection.png" */
export const attachmentLabel = (name: string): string =>
    /^screen[ _]selection\.png$/.test(name) ? 'screen selection' : name

const attachmentKeys = new WeakMap<File, string>()
let attachmentKeyCount = 0

/**
 * One React key for each attached file, the same for as long as the file is in the box. A
 * chip fades in when it is added (A6): with its place in the list as the key, the chips after
 * a removed one would fade in again
 */
export const attachmentKey = (file: File): string => {
    let key = attachmentKeys.get(file)
    if (!key) {
        attachmentKeyCount += 1
        key = `file-${attachmentKeyCount}`
        attachmentKeys.set(file, key)
    }
    return key
}

const dispatch = <T>(name: string, detail: T): boolean => {
    if (typeof window === 'undefined') return false
    const event = new CustomEvent<T>(name, { detail, cancelable: true })
    // the listener calls preventDefault when it takes the request
    return !window.dispatchEvent(event)
}

const listen = <T extends { sessionId: string }>(
    name: string,
    sessionId: string | null | undefined,
    handle: (detail: T) => void
) => {
    if (typeof window === 'undefined' || !sessionId) return () => {}
    const listener = (event: Event) => {
        const detail = (event as CustomEvent<T>).detail
        if (!detail || detail.sessionId !== sessionId) return
        event.preventDefault()
        handle(detail)
    }
    window.addEventListener(name, listener)
    return () => window.removeEventListener(name, listener)
}

export const requestPromptSend = (sessionId: string, text: string): boolean =>
    dispatch<SendPromptDetail>(SEND_PROMPT_EVENT, { sessionId, text })

/** the chat side: sends the text of a request for `sessionId`. Returns the unsubscribe */
export const onPromptSendRequest = (
    sessionId: string | null | undefined,
    send: (text: string) => void
) => listen<SendPromptDetail>(SEND_PROMPT_EVENT, sessionId, (detail) => send(detail.text))

export const requestAddToPrompt = (sessionId: string, file: File, text: string): boolean =>
    dispatch<AddToPromptDetail>(ADD_TO_PROMPT_EVENT, { sessionId, file, text })

/** the prompt box side: takes the file and the words of a request for `sessionId` */
export const onAddToPromptRequest = (
    sessionId: string | null | undefined,
    add: (file: File, text: string) => void
) =>
    listen<AddToPromptDetail>(ADD_TO_PROMPT_EVENT, sessionId, (detail) =>
        add(detail.file, detail.text)
    )

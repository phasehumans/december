import React from 'react'

import { appendChatNotice, chatNoticeOfEvent } from '@/features/chat/lib/chatNotices'
import { screenEvents } from '@/features/preview/lib/computerScreen'

/** the notice rows of the open session as they happen (the ChatNotice agent event) */
export const useChatNotices = (sessionId: string | null | undefined) => {
    React.useEffect(() => {
        if (!sessionId) return
        return screenEvents.listen(sessionId, (event) => {
            const notice = chatNoticeOfEvent(sessionId, event)
            if (notice) appendChatNotice(sessionId, notice)
        })
    }, [sessionId])
}

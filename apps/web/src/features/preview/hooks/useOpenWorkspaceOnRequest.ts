import React from 'react'

import {
    onWorkspaceTabRequest,
    peekWorkspaceTabRequest,
} from '@/features/preview/lib/workspaceTabRequest'
import { readIsPhone } from '@/shared/lib/useIsPhone'

/**
 * On a desktop, a request for a workspace tab (Review, a file row, a plan row, the plan
 * strip, /diff) opens the workspace panel when it is closed. The panel then mounts and
 * takes the request, which waits until then.
 */
export const useOpenWorkspaceOnRequest = (isCollapsed: boolean, open: () => void) => {
    React.useEffect(() => {
        if (!isCollapsed) return
        const openForRequest = () => {
            if (!peekWorkspaceTabRequest() || readIsPhone()) return
            open()
        }
        openForRequest()
        return onWorkspaceTabRequest(openForRequest)
    }, [isCollapsed, open])
}

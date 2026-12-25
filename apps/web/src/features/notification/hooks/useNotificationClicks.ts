import React from 'react'
import { useNavigate } from 'react-router-dom'

import { isLinkOnScreen, openAppLink } from '../lib/openSession'

import { useAppStore } from '@/app/store'
import { isInstalledApp } from '@/shared/lib/installApp'
import { readIsPhone } from '@/shared/lib/useIsPhone'

type WorkerMessage = { type?: string; path?: string }

/**
 * The page's side of a notification tap (apps/web/assets/push-sw.js). The worker asks which
 * page shows the session. Only the installed phone app moves to it: it has one window. A
 * browser tab or a desktop window stays where the user left it.
 */
export const useNotificationClicks = () => {
    const navigate = useNavigate()

    React.useEffect(() => {
        const worker = navigator.serviceWorker
        if (!worker?.addEventListener) return

        const onMessage = (event: MessageEvent<WorkerMessage>) => {
            const { type, path } = event.data ?? {}
            if (!path?.startsWith('/')) return
            if (type === 'december:ask-path') {
                event.ports[0]?.postMessage({
                    isOpen: isLinkOnScreen(path),
                    canMove: isInstalledApp() && readIsPhone(),
                })
            } else if (type === 'december:open-path') {
                useAppStore.getState().setIsMobileSidebarOpen(false)
                openAppLink(path, navigate)
            }
        }

        worker.addEventListener('message', onMessage)
        return () => worker.removeEventListener('message', onMessage)
    }, [navigate])
}

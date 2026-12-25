import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { useAppStore } from '@/app/store'
import { profileAPI } from '@/features/profile/api/profile'
import { useBrowserPush } from '@/features/profile/hooks/useBrowserPush'
import { NoticeStrip } from '@/shared/components/ui/NoticeStrip'
import { isInstalledApp, isIos } from '@/shared/lib/installApp'
import { useIsPhone } from '@/shared/lib/useIsPhone'

const SEEN_KEY = 'december:push-nudge-seen'

const hasSeen = () => {
    try {
        return window.localStorage.getItem(SEEN_KEY) === '1'
    } catch {
        // no storage: it could not be shown only once, so it is not shown
        return true
    }
}

const markSeen = () => {
    try {
        window.localStorage.setItem(SEEN_KEY, '1')
    } catch {
        // Intentionally swallowed: hasSeen is true without storage, so this does not run
    }
}

/** true during the first run in this browser, until that run ends (W8-A) */
export const useIsNudgeRun = (sessionId: string | null | undefined, isRunning: boolean) => {
    const [nudgedId, setNudgedId] = React.useState<string | null>(null)
    React.useEffect(() => {
        if (!sessionId || !isRunning) setNudgedId(null)
        else if (!hasSeen()) setNudgedId(sessionId)
    }, [sessionId, isRunning])
    return isRunning && Boolean(sessionId) && nudgedId === sessionId
}

/** "Get told when it finishes" over the prompt box, one time */
export const PushNudge: React.FC = () => {
    const queryClient = useQueryClient()
    const push = useBrowserPush()
    const isPhone = useIsPhone()
    const openMobileSheet = useAppStore((s) => s.openMobileSheet)
    const { data: profile } = useQuery({ queryKey: ['profile'], queryFn: profileAPI.getProfile })

    // an iPhone has push in the installed app only
    const needsInstall = push.state === 'unsupported' && isIos() && !isInstalledApp() && isPhone
    const isShown =
        profile !== undefined &&
        profile.notifyLevel !== 'NONE' &&
        (push.state === 'off' || needsInstall)
    React.useEffect(() => {
        if (isShown) markSeen()
    }, [isShown])

    if (!isShown) return null

    const turnOn = async () => {
        if (needsInstall) return openMobileSheet('install')
        if (!(await push.turnOn())) return
        // "Important" leaves out a finished session, which is what this line promises
        if (profile.notifyLevel === 'ALL') return
        try {
            await profileAPI.updateNotifications({ notifyLevel: 'ALL' })
        } catch (error) {
            // push is on; questions and failures still come
            console.warn('[push] could not turn on messages for finished sessions', error)
        }
        void queryClient.invalidateQueries({ queryKey: ['profile'] })
    }

    return (
        <NoticeStrip
            testId="push-nudge"
            label={push.error ?? 'Get told when it finishes'}
            action={needsInstall ? 'Install app' : 'Turn on'}
            onAction={() => void turnOn()}
            disabled={push.isPending}
        />
    )
}

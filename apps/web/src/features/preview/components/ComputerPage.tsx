import React from 'react'
import { useParams } from 'react-router-dom'

import { DesktopWorkspace } from './DesktopWorkspace'

import { NotFoundPage, SessionNotFoundPage } from '@/features/errors/components/NotFoundPage'
import { useSessionMachine } from '@/features/preview/hooks/useSessionMachine'
import { ApiError } from '@/shared/api/client'
import { LogoLoader } from '@/shared/components/ui/LogoLoader'

/**
 * RC8-A: the Computer of one session alone in a browser tab (/sessions/:id/computer), at
 * full window, with the same bar. The owner check is the server's: a stranger's session or a
 * signed out visitor gets nothing.
 */
export const ComputerPage: React.FC = () => {
    const { id } = useParams<{ id: string }>()
    const sessionId = id ?? null
    const machine = useSessionMachine(sessionId)
    const { error, isLoading } = machine.query

    React.useEffect(() => {
        document.title = machine.session?.title ? `${machine.session.title} · Computer` : 'Computer'
    }, [machine.session?.title])

    React.useEffect(() => {
        if (error instanceof ApiError && error.status === 401) {
            const back = encodeURIComponent(window.location.pathname)
            window.location.replace(`/login?redirect=${back}`)
        }
    }, [error])

    if (!sessionId) {
        return (
            <div className="fixed inset-0 bg-[#141414] font-sans">
                <NotFoundPage onGoHome={() => window.location.assign('/')} />
            </div>
        )
    }
    if (isLoading) return <LogoLoader />
    if (error) {
        return (
            <div className="fixed inset-0 bg-[#141414] font-sans">
                <SessionNotFoundPage onGoToSessions={() => window.location.assign('/sessions')} />
            </div>
        )
    }

    return (
        <div className="fixed inset-0 flex flex-col bg-[#191919] font-sans">
            <DesktopWorkspace
                popout
                sessionId={sessionId}
                projectId={sessionId}
                isVisible
                machineStatus={machine.status}
                onResume={() => void machine.resume()}
                isResuming={machine.isResuming}
            />
        </div>
    )
}

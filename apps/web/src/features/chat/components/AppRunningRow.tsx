import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { ROW } from './StepRows'

import { useAppStore } from '@/app/store'
import { previewUrlForPort, usePreviewPorts } from '@/features/preview/hooks/usePreviewPorts'
import { appPortsOf, appPortUrl } from '@/features/preview/lib/computerScreen'
import { machineStatusOf } from '@/features/preview/lib/machineStatus'
import { sessionAPI } from '@/features/sessions/api/session'

/** more apps than this are in the Computer tab's menu only */
const MAX_PORTS = 3

/** the ports of the session's app that listen now, lowest first */
export const runningAppPorts = (
    apps: unknown,
    ports: { port: number | null; ports: number[] } | null
): number[] =>
    appPortsOf(apps, ports ? [ports.port, ...ports.ports] : [])
        .filter((app) => app.running)
        .map((app) => app.port)

/** the link that opens one port of the app in the user's own browser */
export const appLinkOf = (sessionId: string, base: string | null, port: number): string =>
    appPortUrl(base, port) ?? previewUrlForPort(sessionId, base, port)

/**
 * LH1-E: a row in the chat while the session's app runs: a green dot, "App running on
 * :3000 · Open ↗". Open shows the app in a new tab of the user's own browser. The ports are
 * the ones the Computer tab knows (the read of the session's ports and the live event), so
 * there is no row when nothing runs. The server keeps the last ports it saw while the computer
 * is off, so the row also waits for a computer that is on.
 */
export const AppRunningRow: React.FC<{ sessionId?: string | null }> = ({ sessionId }) => {
    const { ports, apps } = usePreviewPorts(sessionId)
    const sessionLink = useAppStore((state) => state.previewSession?.previewUrl ?? null)
    // the session the workspace has read. it is read again when the computer starts or stops
    const { data: session } = useQuery({
        queryKey: ['session', sessionId],
        queryFn: () => (sessionId ? sessionAPI.getSession(sessionId) : null),
        enabled: Boolean(sessionId),
    })
    const running = React.useMemo(() => runningAppPorts(apps, ports), [apps, ports])
    if (!sessionId || running.length === 0 || machineStatusOf(session) !== 'ready') return null
    const base = ports?.previewUrl ?? sessionLink
    return (
        <>
            {running.slice(0, MAX_PORTS).map((port) => (
                <div key={port} data-testid="app-running-row" className={`${ROW} pl-1`}>
                    <span
                        aria-hidden="true"
                        className="h-[6px] w-[6px] shrink-0 rounded-full bg-[#4ADE80]"
                    />
                    <span className="truncate">
                        App running on <span className="font-mono text-[12.5px]">:{port}</span>
                        <span className="text-[#5E5D5C]"> · </span>
                        <a
                            href={appLinkOf(sessionId, base, port)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-[#EDEDEF] hover:text-white"
                        >
                            Open ↗
                        </a>
                    </span>
                </div>
            ))}
        </>
    )
}

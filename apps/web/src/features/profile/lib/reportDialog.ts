import { create } from 'zustand'

import type { ReportedError } from '@/features/chat/lib/reportIssue'

/**
 * The Report session dialog opened from Report on an error card (E-B), with that error
 * attached. The workspace mounts one copy (ReportSessionDialog) that reads this store; the
 * ⋯ menus keep their own copy.
 */
interface ReportDialogState {
    open: boolean
    sessionId: string | null
    error: ReportedError | null
    show: (options: { sessionId: string; error?: ReportedError | null }) => void
    close: () => void
}

export const useReportDialog = create<ReportDialogState>()((set) => ({
    open: false,
    sessionId: null,
    error: null,
    show: ({ sessionId, error }) => set({ open: true, sessionId, error: error ?? null }),
    close: () => set({ open: false }),
}))

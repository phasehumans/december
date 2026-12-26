import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import React, { useState, useEffect } from 'react'

import {
    REPORT_REASONS,
    cleanReportText,
    issueUrl,
    type ReportReason,
    type ReportedError,
} from '@/features/chat/lib/reportIssue'
import {
    FormError,
    ModalActions,
    inputClass,
} from '@/features/connections/components/ConnectionsUi'
import { profileAPI } from '@/features/profile/api/profile'
import { useReportDialog } from '@/features/profile/lib/reportDialog'
import { sessionAPI } from '@/features/sessions/api/session'
import { CheckBoxMark } from '@/shared/components/ui/CheckBoxMark'
import { Modal, ModalSheetContext } from '@/shared/components/ui/Modal'
import { cn } from '@/shared/lib/utils'

interface ProfileFeedbackModalProps {
    isOpen: boolean
    onClose: () => void
    /** report: "Report session", sent with the session. feedback is the default */
    kind?: 'feedback' | 'report'
    /** the session it is sent from (the workspace menu); a report needs one */
    sessionId?: string | null
    /** a report from an error card: the error, attached until the user drops it */
    error?: ReportedError | null
}

const COPY = {
    feedback: {
        title: 'Send feedback',
        description: 'Tell us what went well or what to fix.',
        placeholder: 'Your feedback…',
        thanks: 'Sent.',
    },
    report: {
        title: 'Report session',
        description: 'Tell us what went wrong.',
        placeholder: 'What went wrong…',
        thanks: 'We will look at this session.',
    },
} as const

// how long "Thanks for the feedback" / "Report sent" shows before the dialog closes
const FEEDBACK_THANKS_MS = 2200
const REPORT_SENT_MS = 2000

/** the header of the dialog keeps a gap under it; with no body it would sit too low */
const NoBody: React.FC = () => {
    const asSheet = React.useContext(ModalSheetContext)
    return asSheet ? null : <div aria-hidden="true" className="-mt-4.5" />
}

/** the error as the server saves it: set fields only, its text cleaned */
const errorPayload = (
    error: ReportedError,
    repo: { owner?: string | null; name?: string | null }
) => {
    const text = error.text ? cleanReportText(error.text, { repo }) : ''
    return {
        title: error.title,
        ...(error.code ? { code: error.code } : {}),
        ...(error.provider ? { provider: error.provider } : {}),
        ...(error.providerName ? { providerName: error.providerName } : {}),
        ...(text ? { text } : {}),
    }
}

export const ProfileFeedbackModal: React.FC<ProfileFeedbackModalProps> = ({
    isOpen,
    onClose,
    kind = 'feedback',
    sessionId,
    error = null,
}) => {
    const copy = COPY[kind]
    const isReport = kind === 'report'
    const [feedback, setFeedback] = useState('')
    const [reason, setReason] = useState<ReportReason | null>(null)
    const [attached, setAttached] = useState<ReportedError | null>(null)
    const [openIssue, setOpenIssue] = useState(false)
    const [issueOpened, setIssueOpened] = useState(false)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [showThankYou, setShowThankYou] = useState(false)
    // E1: the send failed. one red line above the buttons
    const [sendError, setSendError] = useState<string | null>(null)

    // a report reads the session for the issue: its model, and its repository to cut out
    const { data: session } = useQuery({
        queryKey: ['session', sessionId],
        queryFn: () => (sessionId ? sessionAPI.getSession(sessionId) : null),
        enabled: isOpen && isReport && Boolean(sessionId),
        staleTime: 5000,
    })

    // opened from an error card: the error is attached and Error is picked
    useEffect(() => {
        if (!isOpen) return
        setReason(error ? 'error' : null)
        setAttached(error)
    }, [isOpen, error])

    useEffect(() => {
        if (isOpen) {
            document.body.classList.add('feedback-modal-open')
        } else {
            document.body.classList.remove('feedback-modal-open')
        }
        return () => {
            document.body.classList.remove('feedback-modal-open')
        }
    }, [isOpen])

    const note = feedback.trim()
    // a report may go with only a reason or the error; feedback needs words
    const canSend = isReport ? Boolean(note || reason || attached) : Boolean(note)

    const reset = () => {
        setFeedback('')
        setReason(null)
        setAttached(null)
        setOpenIssue(false)
        setIssueOpened(false)
        setShowThankYou(false)
        setSendError(null)
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!canSend || isSubmitting) return

        const repo = { owner: session?.githubRepoOwner, name: session?.githubRepoName }
        // the issue page opens here, in the click, so the browser allows the new tab
        const withIssue = isReport && openIssue
        if (withIssue) {
            window.open(
                issueUrl({
                    error: attached,
                    reason,
                    note,
                    providerName: attached?.providerName ?? null,
                    model: session?.config?.model ?? null,
                    at: new Date(),
                    repo,
                }),
                '_blank',
                'noopener'
            )
        }

        setIsSubmitting(true)
        setSendError(null)
        try {
            await profileAPI.submitFeedback({
                rating: null,
                feedback: note,
                kind: isReport ? 'report' : 'feedback',
                ...(sessionId ? { sessionId } : {}),
                ...(isReport && reason ? { reason } : {}),
                ...(isReport && attached ? { error: errorPayload(attached, repo) } : {}),
            })
        } catch {
            setIsSubmitting(false)
            setSendError('Could not send. Try again.')
            return
        }
        setIsSubmitting(false)
        setIssueOpened(withIssue)
        setShowThankYou(true)

        setTimeout(
            () => {
                onClose()
                // Reset state after transition finishes
                setTimeout(reset, 200)
            },
            isReport ? REPORT_SENT_MS : FEEDBACK_THANKS_MS
        )
    }

    const handleClose = () => {
        if (!isSubmitting) {
            onClose()
            // Reset state in case they close it
            reset()
        }
    }

    const sentTitle = isReport ? 'Report sent' : 'Thanks for the feedback'
    const sentLine = isReport
        ? `${copy.thanks}${issueOpened ? ' The GitHub issue opened in a new tab.' : ''}`
        : copy.thanks

    const textarea = (
        <textarea
            value={feedback}
            // the server takes at most 5000 characters
            maxLength={5000}
            onChange={(e) => setFeedback(e.target.value)}
            // E10: the field of the other dialogs
            className={cn(inputClass, 'resize-none leading-relaxed h-[110px]')}
            placeholder={copy.placeholder}
            disabled={isSubmitting}
        />
    )

    // the footer of every dialog (L4): Cancel and Send, a spinner while it sends
    const actions = (leading?: React.ReactNode) => (
        <ModalActions
            onCancel={handleClose}
            submitLabel="Send"
            submitDisabled={!canSend}
            isPending={isSubmitting}
            leading={leading}
        />
    )

    const reportForm = (
        <form onSubmit={handleSubmit} className="flex flex-col">
            <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="What went wrong">
                {REPORT_REASONS.map((item) => {
                    const on = reason === item.id
                    return (
                        <button
                            key={item.id}
                            type="button"
                            aria-pressed={on}
                            disabled={isSubmitting}
                            onClick={() => setReason(on ? null : item.id)}
                            className={cn(
                                'rounded-full border px-2.5 py-[3px] text-[12.5px] transition-colors cursor-pointer',
                                on
                                    ? 'border-[#EDEDED] bg-[#EDEDED] text-[#141414]'
                                    : 'border-[#2E2D2C] text-[#B9B8B7] hover:text-[#EDEDEF] hover:border-[#3A3938]'
                            )}
                        >
                            {item.label}
                        </button>
                    )
                })}
            </div>
            {textarea}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
                <span className="inline-flex items-center rounded-[6px] bg-[#2A2928] px-2 py-0.5 text-[12.5px] font-medium text-[#E8E8E8]">
                    This session
                </span>
                {attached && (
                    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-[6px] bg-[#2A2928] px-2 py-0.5 text-[12.5px] font-medium text-[#E8E8E8]">
                        <span className="truncate">Error: {attached.title}</span>
                        <button
                            type="button"
                            aria-label="Remove the error"
                            disabled={isSubmitting}
                            onClick={() => setAttached(null)}
                            className="shrink-0 text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer"
                        >
                            <X className="w-3 h-3" strokeWidth={2} />
                        </button>
                    </span>
                )}
            </div>
            <button
                type="button"
                role="checkbox"
                aria-checked={openIssue}
                disabled={isSubmitting}
                onClick={() => setOpenIssue((value) => !value)}
                className="mt-3 flex w-fit items-center gap-2 text-[13px] text-[#CBCACA] hover:text-[#EDEDEF] cursor-pointer"
            >
                <CheckBoxMark checked={openIssue} />
                Also open a GitHub issue
            </button>
            <div className="mt-4 flex flex-col gap-3">
                <FormError>{sendError}</FormError>
                {actions()}
            </div>
        </form>
    )

    const feedbackForm = (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {textarea}

            <FormError>{sendError}</FormError>

            {actions(
                <a
                    href="https://github.com/phasehumans/december/issues/new/choose"
                    target="_blank"
                    rel="noopener noreferrer"
                    // A27: the one look of the small link under a main button, blue
                    className="text-[12.5px] font-medium text-[#87B2F4] hover:underline cursor-pointer"
                >
                    Open a GitHub issue
                </a>
            )}
        </form>
    )

    return (
        <Modal
            isOpen={isOpen}
            onClose={handleClose}
            title={showThankYou ? sentTitle : copy.title}
            description={showThankYou ? sentLine : copy.description}
            variant="premium"
            showLogo={false}
            sheetOnPhone
            // feedback: 400px so "Open a GitHub issue", Cancel and Send fit on one row
            maxWidth={isReport ? undefined : 'max-w-[400px]'}
        >
            {showThankYou ? <NoBody /> : isReport ? reportForm : feedbackForm}
        </Modal>
    )
}

/**
 * The Report session dialog that Report on an error card opens (useReportDialog). The
 * workspace mounts one.
 */
export const ReportSessionDialog: React.FC = () => {
    const open = useReportDialog((state) => state.open)
    const sessionId = useReportDialog((state) => state.sessionId)
    const error = useReportDialog((state) => state.error)
    const close = useReportDialog((state) => state.close)
    // leaving the workspace closes it, so it does not open again on the next visit
    useEffect(() => () => useReportDialog.getState().close(), [])
    return (
        <ProfileFeedbackModal
            isOpen={open}
            onClose={close}
            kind="report"
            sessionId={sessionId}
            error={error}
        />
    )
}

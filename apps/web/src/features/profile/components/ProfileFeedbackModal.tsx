import { Smile } from 'lucide-react'
import React, { useState, useEffect } from 'react'

import { profileAPI } from '@/features/profile/api/profile'
import { Modal } from '@/shared/components/ui/Modal'

interface ProfileFeedbackModalProps {
    isOpen: boolean
    onClose: () => void
    /** report: "Report session", sent with the session. feedback is the default */
    kind?: 'feedback' | 'report'
    /** the session it is sent from (the workspace menu); a report needs one */
    sessionId?: string | null
}

const COPY = {
    feedback: {
        title: 'Send feedback',
        description: 'Tell us what went well or what to fix.',
        placeholder: 'Your feedback...',
        thanks: 'Your feedback helps us make December better.',
    },
    report: {
        title: 'Report session',
        description: 'Tell us what went wrong. We get the session with your report.',
        placeholder: 'What went wrong...',
        thanks: 'We will look at this session.',
    },
} as const

export const ProfileFeedbackModal: React.FC<ProfileFeedbackModalProps> = ({
    isOpen,
    onClose,
    kind = 'feedback',
    sessionId,
}) => {
    const copy = COPY[kind]
    const [feedback, setFeedback] = useState('')
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [showThankYou, setShowThankYou] = useState(false)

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

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!feedback.trim()) return

        setIsSubmitting(true)
        try {
            await profileAPI.submitFeedback({
                rating: null,
                feedback: feedback.trim(),
                kind: kind === 'report' ? 'report' : 'feedback',
                ...(sessionId ? { sessionId } : {}),
            })
        } catch {
            setIsSubmitting(false)
            return
        }
        setIsSubmitting(false)
        setShowThankYou(true)

        // Show thank you message for 2.2 seconds, then close modal
        setTimeout(() => {
            onClose()
            // Reset state after transition finishes
            setTimeout(() => {
                setFeedback('')
                setShowThankYou(false)
            }, 200)
        }, 2200)
    }

    const handleClose = () => {
        if (!isSubmitting) {
            onClose()
            // Reset state in case they close it
            setFeedback('')
            setShowThankYou(false)
        }
    }

    return (
        <Modal
            isOpen={isOpen}
            onClose={handleClose}
            title={showThankYou ? 'Thank you' : copy.title}
            description={showThankYou ? copy.thanks : copy.description}
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            {showThankYou ? (
                <div className="flex flex-col items-center justify-center py-6 text-center animate-in fade-in duration-300">
                    <div className="w-12 h-12 rounded-xl bg-white/[0.03] border border-white/[0.08] flex items-center justify-center text-[#D6D5C9] mb-3 shadow-lg shadow-black/20">
                        <Smile className="w-5 h-5 text-white" strokeWidth={1.5} />
                    </div>
                    <p className="text-[13px] text-[#8F8E8D] leading-relaxed">
                        We appreciate you taking the time to share your thoughts.
                    </p>
                </div>
            ) : (
                <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                    <textarea
                        value={feedback}
                        // the server takes at most 5000 characters
                        maxLength={5000}
                        onChange={(e) => setFeedback(e.target.value)}
                        className="w-full bg-white/[0.03] border border-[#2B2A27] hover:border-[#383736] rounded-lg p-3.5 text-[13px] text-white outline-none resize-none h-[110px] transition-[border-color,box-shadow] duration-200 placeholder:text-[#4A4948]"
                        placeholder={copy.placeholder}
                        disabled={isSubmitting}
                    />

                    <div className="flex items-center justify-between mt-1 gap-4">
                        <div
                            className={
                                kind === 'report' ? 'invisible' : 'text-[13px] text-[#7B7A79]'
                            }
                        >
                            Want to report an issue or request a feature?{' '}
                            <a
                                href="https://github.com/phasehumans/december/issues/new/choose"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#D6D5C9] underline hover:text-white transition-colors font-medium"
                            >
                                Open GitHub Issue
                            </a>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center gap-2.5 shrink-0">
                            <button
                                type="submit"
                                disabled={isSubmitting || !feedback.trim()}
                                className="bg-white text-black hover:bg-neutral-200 active:scale-95 transition-[transform,background-color,border-color,color] duration-200 text-[13px] font-medium px-4 py-2 rounded-lg focus:outline-none disabled:opacity-40 disabled:pointer-events-none flex items-center justify-center min-w-[90px]"
                            >
                                {isSubmitting ? (
                                    <div className="flex items-center gap-1.5 justify-center">
                                        <span className="w-3.5 h-3.5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                                        <span>Submitting...</span>
                                    </div>
                                ) : (
                                    'Submit'
                                )}
                            </button>
                        </div>
                    </div>
                </form>
            )}
        </Modal>
    )
}

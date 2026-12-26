import { Check } from 'lucide-react'
import React, { useState } from 'react'

import { getSharedSocket } from '@/features/generation/api/generation'
import { sessionAPI } from '@/features/sessions/api/session'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

export interface QuestionItem {
    question: string
    options: string[]
    is_multi_select?: boolean
}

export interface InteractiveQuestionCardProps {
    sessionId: string
    questionId?: string
    questions: QuestionItem[]
    onAnswerSubmitted?: (answer: string | string[]) => void
    disabled?: boolean
    initialAnswer?: string | string[]
    /** a small grey line over the first question (Spend limit); none for the agent's questions */
    title?: string
    /**
     * sends the answer in place of the socket and the API: a parked question (ST6-B), whose
     * run ended, is answered with a normal message that starts the next run
     */
    onSubmitAnswer?: (answer: string | string[]) => void
}

/** the words of an answer: the picked options, with no "(Recommended)" mark */
export const formatQuestionAnswer = (answer: string | string[]): string =>
    (Array.isArray(answer) ? answer : [answer])
        .map((a) => String(a).replace(/^\(Recommended\)\s*/, ''))
        .join(', ')

export const InteractiveQuestionCard: React.FC<InteractiveQuestionCardProps> = ({
    sessionId,
    questionId,
    questions,
    onAnswerSubmitted,
    disabled = false,
    initialAnswer,
    title,
    onSubmitAnswer,
}) => {
    const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string[]>>({})
    const [submittedAnswer, setSubmittedAnswer] = useState<string | string[] | null>(
        initialAnswer || null
    )
    const [isSubmitting, setIsSubmitting] = useState(false)
    // review C2: the answer did not reach the server; the options stay
    const [sendError, setSendError] = useState<string | null>(null)

    const isAnswered = Boolean(submittedAnswer) || disabled

    const handleOptionClick = async (qIdx: number, option: string, isMulti?: boolean) => {
        if (isAnswered || isSubmitting) return

        if (isMulti) {
            const current = selectedAnswers[qIdx] || []
            const exists = current.includes(option)
            const updated = exists ? current.filter((o) => o !== option) : [...current, option]
            setSelectedAnswers((prev) => ({ ...prev, [qIdx]: updated }))
            return
        }

        // Single select: immediate selection and submission
        setSelectedAnswers((prev) => ({ ...prev, [qIdx]: [option] }))
        await submitFinalAnswer(option)
    }

    const submitFinalAnswer = async (answerPayload: string | string[]) => {
        setIsSubmitting(true)
        setSendError(null)
        if (onSubmitAnswer) {
            onSubmitAnswer(answerPayload)
            setSubmittedAnswer(answerPayload)
            onAnswerSubmitted?.(answerPayload)
            setIsSubmitting(false)
            return
        }
        try {
            // 1. Submit via WebSocket if connected
            try {
                const socket = getSharedSocket()
                if (socket && socket.connected) {
                    socket.emit('QUESTION_ANSWER', {
                        sessionId,
                        questionId,
                        answer: answerPayload,
                    })
                }
            } catch {
                // Intentionally swallowed: Socket unavailable fallback
            }

            // 2. Submit via HTTP API for guaranteed delivery. The server takes the same
            // answer two times (socket, then HTTP), so a refusal here is a real failure:
            // the card stays open and says so (review C2)
            try {
                await sessionAPI.submitQuestionAnswer({
                    sessionId,
                    questionId,
                    answer: answerPayload,
                })
            } catch (error) {
                console.warn('[InteractiveQuestionCard] could not send the answer', error)
                // one option was picked and sent at once: it is not picked any more
                if (!Array.isArray(answerPayload)) setSelectedAnswers({})
                setSendError('Could not send the answer. Try again.')
                return
            }

            setSubmittedAnswer(answerPayload)
            onAnswerSubmitted?.(answerPayload)
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleMultiSubmit = async (qIdx: number) => {
        const selected = selectedAnswers[qIdx] || []
        if (selected.length === 0 || isAnswered || isSubmitting) return
        await submitFinalAnswer(selected)
    }

    const isPicked = (rawOpt: string, cleanLabel: string, qIdx: number) => {
        if ((selectedAnswers[qIdx] || []).includes(rawOpt)) return true
        if (!isAnswered || !submittedAnswer) return false
        return Array.isArray(submittedAnswer)
            ? submittedAnswer.includes(rawOpt) || submittedAnswer.includes(cleanLabel)
            : submittedAnswer === rawOpt || submittedAnswer === cleanLabel
    }

    // the same quiet card as the error card in the chat: grey box, the question as the title
    return (
        <div
            data-question-card
            className="flex flex-col gap-3 rounded-[10px] border border-[#2A2928] bg-[#181818] px-3 py-2.5 font-sans"
        >
            {questions.map((q, qIdx) => {
                const isMulti = Boolean(q.is_multi_select)
                const picked = selectedAnswers[qIdx] || []

                return (
                    <div key={qIdx} className="flex flex-col gap-[3px]">
                        {title && qIdx === 0 && (
                            <div className="text-[12.5px] leading-[1.5] text-[#7B7A79]">
                                {title}
                            </div>
                        )}
                        <div
                            className={cn(
                                'text-[13.5px] font-medium leading-[1.5] break-words',
                                isAnswered ? 'text-[#8E8D8C]' : 'text-[#EDEDED]'
                            )}
                        >
                            {q.question}
                        </div>

                        {isAnswered && submittedAnswer ? (
                            <div className="flex items-center gap-1.5 text-[13px] leading-[1.55] text-[#D6D5D4] break-words">
                                <Check
                                    className="w-3.5 h-3.5 shrink-0 text-[#8E8D8C]"
                                    strokeWidth={2}
                                />
                                <span className="min-w-0">
                                    {formatQuestionAnswer(submittedAnswer)}
                                </span>
                            </div>
                        ) : (
                            <div
                                role={isMulti ? 'group' : 'radiogroup'}
                                className="mt-[5px] -mx-1.5 flex flex-col gap-[1px]"
                            >
                                {q.options.map((rawOpt, optIdx) => {
                                    const isRecommended = rawOpt.startsWith('(Recommended)')
                                    const cleanLabel = rawOpt.replace(/^\(Recommended\)\s*/, '')
                                    const isSelected = isPicked(rawOpt, cleanLabel, qIdx)

                                    return (
                                        <button
                                            key={optIdx}
                                            type="button"
                                            disabled={isAnswered || isSubmitting}
                                            aria-pressed={isSelected}
                                            onClick={() => handleOptionClick(qIdx, rawOpt, isMulti)}
                                            className={cn(
                                                // MO5: the row gives under a press
                                                // review C3: a long option wraps, its number stays on the first line
                                                'btn-press group flex w-full min-w-0 items-start gap-2.5 rounded-[8px] px-1.5 py-[5px] text-left max-md:min-h-9',
                                                isSelected
                                                    ? 'bg-[#232323]'
                                                    : 'hover:bg-[#202020] active:bg-[#202020]',
                                                isSubmitting
                                                    ? 'cursor-default opacity-60'
                                                    : 'cursor-pointer'
                                            )}
                                        >
                                            <span
                                                aria-hidden
                                                className={cn(
                                                    'mt-px flex w-[18px] h-[18px] shrink-0 items-center justify-center text-[11.5px] tabular-nums transition-colors',
                                                    isMulti
                                                        ? cn(
                                                              'rounded-[5px] border',
                                                              isSelected
                                                                  ? 'border-[#EDEDED] bg-[#EDEDED] text-[#141414]'
                                                                  : 'border-[#3A3938] text-transparent'
                                                          )
                                                        : cn(
                                                              'rounded-[5px] border border-[#333333]',
                                                              isSelected
                                                                  ? 'text-[#EDEDED]'
                                                                  : 'text-[#7B7A79] group-hover:text-[#C4C3C2]'
                                                          )
                                                )}
                                            >
                                                {isMulti ? (
                                                    <Check className="w-3 h-3" strokeWidth={3} />
                                                ) : (
                                                    optIdx + 1
                                                )}
                                            </span>
                                            <span
                                                className={cn(
                                                    'min-w-0 flex-1 break-words text-[13px] leading-[1.55]',
                                                    isSelected ? 'text-[#EDEDED]' : 'text-[#D6D5D4]'
                                                )}
                                            >
                                                {cleanLabel}
                                            </span>
                                            {isRecommended && (
                                                <span className="shrink-0 text-[12px] leading-[20px] text-[#7B7A79]">
                                                    Recommended
                                                </span>
                                            )}
                                        </button>
                                    )
                                })}
                            </div>
                        )}

                        {isMulti && !isAnswered && (
                            <div className="mt-[7px] flex items-center gap-2">
                                <button
                                    type="button"
                                    disabled={picked.length === 0 || isSubmitting}
                                    onClick={() => handleMultiSubmit(qIdx)}
                                    className={cn(
                                        primaryButtonClass,
                                        'btn-press shrink-0 border border-[#EDEDED] disabled:opacity-50'
                                    )}
                                >
                                    {isSubmitting ? 'Sending…' : 'Submit'}
                                </button>
                                {picked.length > 0 && (
                                    <span className="text-[12.5px] text-[#7B7A79]">
                                        {picked.length} selected
                                    </span>
                                )}
                            </div>
                        )}
                    </div>
                )
            })}
            {sendError && !isAnswered && (
                <span role="alert" className="text-[12px] leading-[1.5] text-[#F87171]">
                    {sendError}
                </span>
            )}
        </div>
    )
}

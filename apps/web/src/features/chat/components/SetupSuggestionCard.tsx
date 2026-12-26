import { TOLD_COMMAND_KEYS } from '@december/shared/repository-setup'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import type { SuggestedSetup } from '@december/shared/repository-setup'

import { repositorySetupAPI } from '@/features/profile/api/repositorySetup'
import { ButtonSpinner } from '@/shared/components/ui/ButtonSpinner'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

const PRIMARY = cn(primaryButtonClass, 'btn-press shrink-0 border border-[#EDEDED]')
// the secondary button of the chat cards (SECONDARY in ErrorCard)
const SECONDARY =
    'btn-press shrink-0 rounded-[8px] border border-[#333333] bg-[#1E1E1E] px-2.5 py-1 text-[12px] font-medium text-[#EDEDEF] hover:bg-[#252525] cursor-pointer disabled:cursor-default disabled:opacity-50'

const LABELS = {
    testCommand: 'Test',
    lintCommand: 'Lint',
    typecheckCommand: 'Type check',
    devCommand: 'Dev server',
} as const

const isEmptySetup = (setup: SuggestedSetup) =>
    setup.commands.length === 0 && TOLD_COMMAND_KEYS.every((key) => !setup[key])

const isSameSetup = (a: SuggestedSetup, b: SuggestedSetup) =>
    a.commands.join('\n') === b.commands.join('\n') &&
    TOLD_COMMAND_KEYS.every((key) => a[key] === b[key])

const answerLabel = (suggestion: SuggestedSetup, saved: SuggestedSetup): string => {
    if (isSameSetup(suggestion, saved)) return 'Saved'
    return isEmptySetup(saved) ? 'Not saved' : 'Another setup is saved'
}

/**
 * #692: the commands the agent suggests on the first run of a repository. Save keeps exactly
 * the commands shown here, as the Setup dialog in Settings > Repositories does. The answer
 * is for the repository, so the card of another session shows it too.
 */
export const SetupSuggestionCard: React.FC<{ sessionId: string; suggestion: SuggestedSetup }> = ({
    sessionId,
    suggestion,
}) => {
    const queryClient = useQueryClient()
    const queryKey = ['setup-suggestion', sessionId]
    const { data: state, isError } = useQuery({
        queryKey,
        queryFn: () => repositorySetupAPI.getSuggestion(sessionId),
    })
    const [isPending, setIsPending] = React.useState(false)
    // review C10: Save says "Saving…" with the spinner while its own request runs
    const [isSaving, setIsSaving] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)

    const answer = async (setup: SuggestedSetup | null) => {
        if (isPending) return
        setIsPending(true)
        setIsSaving(setup !== null)
        setError(null)
        try {
            const next = await repositorySetupAPI.answerSuggestion(sessionId, setup)
            queryClient.setQueryData(queryKey, next)
        } catch (cause) {
            setError(
                cause instanceof Error && cause.message
                    ? cause.message
                    : 'Something went wrong. Try again.'
            )
        } finally {
            setIsPending(false)
            setIsSaving(false)
        }
    }

    const rows = [
        { label: 'Setup', text: suggestion.commands.join('\n') },
        ...TOLD_COMMAND_KEYS.map((key) => ({ label: LABELS[key], text: suggestion[key] ?? '' })),
    ].filter((row) => row.text)

    return (
        <div
            data-setup-suggestion-card
            className="my-1 flex flex-col gap-[3px] rounded-[10px] border border-[#2A2928] bg-[#181818] px-3 py-2.5 font-sans"
        >
            <div className="text-[13.5px] font-medium leading-[1.5] text-[#EDEDED]">
                Save these commands for this repository?
            </div>
            <dl className="mt-1 flex flex-col gap-1">
                {rows.map(({ label, text }) => (
                    <div key={label} className="flex min-w-0 gap-3 leading-[1.55]">
                        <dt className="w-[76px] shrink-0 text-[13px] text-[#8E8D8C]">{label}</dt>
                        <dd className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-[12.5px] text-[#D6D5D4] [overflow-wrap:anywhere]">
                            {text}
                        </dd>
                    </div>
                ))}
            </dl>
            {state?.answered ? (
                <div className="mt-[7px] text-[12.5px] text-[#8E8D8C]">
                    {answerLabel(suggestion, state.setup)}
                </div>
            ) : (
                <div className="mt-[7px] flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => void answer(suggestion)}
                        // the answer waits for what the user decided before; the server checks too
                        disabled={isPending || (!state && !isError)}
                        aria-busy={isSaving}
                        className={PRIMARY}
                    >
                        {isSaving ? (
                            <>
                                <ButtonSpinner />
                                Saving…
                            </>
                        ) : (
                            'Save'
                        )}
                    </button>
                    <button
                        type="button"
                        onClick={() => void answer(null)}
                        disabled={isPending || (!state && !isError)}
                        className={SECONDARY}
                    >
                        No thanks
                    </button>
                    {error && <span className="text-[12.5px] text-[#8E8D8C]">{error}</span>}
                </div>
            )}
        </div>
    )
}

import React from 'react'

import { computerCardButtonClass } from './computer/cardButtonClass'

import { useComputerMachine } from '@/features/preview/hooks/useComputerMachine'
import { cn } from '@/shared/lib/utils'

/**
 * T15: "Start computer" under "No computer yet" in the Editor and Terminal tabs. The same
 * button and the same start as the Computer tab. A start the server refuses says why in
 * the red line under the button.
 */
export const StartComputerButton: React.FC<{ sessionId?: string | null }> = ({ sessionId }) => {
    const machine = useComputerMachine({ sessionId, machineStatus: 'none' })
    if (!sessionId) return null
    return (
        <>
            <button
                type="button"
                onClick={() => void machine.start()}
                disabled={machine.phase !== 'idle'}
                className={cn(computerCardButtonClass, 'mt-0')}
            >
                Start computer
            </button>
            {machine.refusal && (
                <p role="alert" className="max-w-[320px] text-[12.5px] text-[#F87171]">
                    {machine.refusal.text}
                </p>
            )}
        </>
    )
}

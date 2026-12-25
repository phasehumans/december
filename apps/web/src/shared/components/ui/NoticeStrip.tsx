import React from 'react'

interface NoticeStripProps {
    label: React.ReactNode
    action: string
    onAction: () => void
    disabled?: boolean
    testId?: string
}

/** one grey line over the prompt box, with one action (low credits, the push nudge) */
export const NoticeStrip: React.FC<NoticeStripProps> = ({
    label,
    action,
    onAction,
    disabled,
    testId,
}) => (
    <div
        data-testid={testId}
        // R3: a menu of the box opens over this line, so the line steps aside for it
        className="[*:has([data-prompt-box]_[data-prompt-menu])>&]:invisible -mb-[18px] flex items-center justify-between gap-3 rounded-t-[17px] border border-[#262626] bg-[#171717] px-5 pt-[5px] pb-[23px] text-[12px] leading-4 font-medium text-[#7B7A79] font-sans"
    >
        <span className="truncate">{label}</span>
        <button
            type="button"
            onClick={onAction}
            disabled={disabled}
            className="shrink-0 text-[#D6D5D4] hover:text-white transition-colors cursor-pointer outline-none disabled:opacity-50 disabled:cursor-default"
        >
            {action}
        </button>
    </div>
)

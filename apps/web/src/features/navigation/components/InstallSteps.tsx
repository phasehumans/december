import { MoreVertical, PlusSquare, Share, type LucideIcon } from 'lucide-react'
import React from 'react'

import { isIos, isShareInMenu } from '@/shared/lib/installApp'

/** the user adds December to the home screen from the browser menu (W2-A) */
export const InstallSteps: React.FC = () => {
    const steps: { text: string; icon?: LucideIcon }[] = isIos()
        ? [
              { text: isShareInMenu() ? 'Tap ⋯, then Share' : 'Tap Share', icon: Share },
              { text: 'Tap Add to Home Screen', icon: PlusSquare },
              { text: 'Open December and sign in' },
          ]
        : [
              { text: 'Tap ⋮', icon: MoreVertical },
              // Chrome names it one or the other (W7-2)
              { text: 'Tap Install app or Add to Home screen', icon: PlusSquare },
              { text: 'Open December' },
          ]
    return (
        <ol className="flex flex-col pb-3">
            {steps.map(({ text, icon: StepIcon }, index) => (
                <li
                    key={text}
                    className="flex items-center gap-3 h-[46px] px-2.5 text-[14px] font-medium text-[#D6D5D4]"
                >
                    <span className="w-5 h-5 shrink-0 rounded-full bg-[#2A2A2A] flex items-center justify-center text-[11.5px] text-[#A3A2A1]">
                        {index + 1}
                    </span>
                    <span className="flex-1 min-w-0">{text}</span>
                    {StepIcon && (
                        <StepIcon
                            className="w-[18px] h-[18px] shrink-0 text-[#8F8E8D]"
                            strokeWidth={1.7}
                            aria-hidden="true"
                        />
                    )}
                </li>
            ))}
        </ol>
    )
}

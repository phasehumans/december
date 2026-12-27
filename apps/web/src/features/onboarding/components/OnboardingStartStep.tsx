import { Check, Copy } from 'lucide-react'
import React from 'react'

import { OnboardingPicture } from './OnboardingPicture'
import { OnboardingTerminalMock } from './OnboardingTerminalMock'
import { OnboardingWebMock } from './OnboardingWebMock'

import { authPrimaryButtonClass } from '@/features/auth/components/authModalStyles'
import { CLI_INSTALL_COMMAND } from '@/shared/lib/cliInstallCommand'

const COPIED_MS = 1500

const cardClass =
    'flex flex-col min-w-0 overflow-hidden rounded-md border border-[#2A2A2A] bg-[#181818]'

// one card above the other (phones): the heading says enough, so the line under it is left out
const textClass = 'hidden md:block text-xs text-[#8F8E8D] leading-relaxed'

// on phones the picture is lower, so both cards fit on one screen
const pictureClass = 'h-[150px] sm:h-auto sm:aspect-[16/10] border-b border-[#2A2A2A]'

/** a one-line box with a copy button, as high as the button of the other card */
const CopyBox: React.FC<{ text: string; label: string }> = ({ text, label }) => {
    const [copied, setCopied] = React.useState(false)
    const textRef = React.useRef<HTMLElement | null>(null)

    React.useEffect(() => {
        if (!copied) return
        const timer = window.setTimeout(() => setCopied(false), COPIED_MS)
        return () => window.clearTimeout(timer)
    }, [copied])

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(text)
            setCopied(true)
        } catch {
            // Clipboard can be blocked: select the text so the user can copy it by hand
            const node = textRef.current
            const selection = window.getSelection()
            if (node && selection) {
                const range = document.createRange()
                range.selectNodeContents(node)
                selection.removeAllRanges()
                selection.addRange(range)
            }
        }
    }

    return (
        <div className="mt-auto flex items-center justify-between gap-2 h-10 sm:h-9 px-2.5 rounded-md border border-[#2A2A2A] min-w-0">
            <code ref={textRef} className="font-mono text-[11px] text-[#d6d6d6] truncate">
                {text}
            </code>
            <button
                type="button"
                onClick={handleCopy}
                className="shrink-0 text-[#737373] hover:text-white transition-colors cursor-pointer"
                aria-label={copied ? 'Copied' : label}
                title={copied ? 'Copied' : 'Copy'}
            >
                {copied ? <Check size={13} className="text-[#EDEDED]" /> : <Copy size={13} />}
            </button>
        </div>
    )
}

interface OnboardingStartStepProps {
    isFinishing: boolean
    onContinueWithWeb: () => void
}

export const OnboardingStartStep: React.FC<OnboardingStartStepProps> = ({
    isFinishing,
    onContinueWithWeb,
}) => {
    return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-w-[440px] md:max-w-none mx-auto">
            <div className={cardClass}>
                <OnboardingPicture dither="cli" className={pictureClass}>
                    <OnboardingTerminalMock />
                </OnboardingPicture>
                <div className="flex flex-col flex-1 gap-2.5 p-3.5">
                    <span className="text-[13.5px] font-medium text-white">December CLI</span>
                    <p className={textClass}>
                        Runs in any terminal. Can use your ChatGPT or Copilot plan.
                    </p>
                    <CopyBox text={CLI_INSTALL_COMMAND} label="Copy install command" />
                </div>
            </div>

            <div className={`${cardClass} order-first md:order-none`}>
                <OnboardingPicture dither="web" className={pictureClass}>
                    <OnboardingWebMock />
                </OnboardingPicture>
                <div className="flex flex-col flex-1 gap-2.5 p-3.5">
                    <span className="text-[13.5px] font-medium text-white">
                        December on the web
                    </span>
                    <p className={textClass}>
                        Nothing to install. Live preview, diffs and terminal in one place.
                    </p>
                    <button
                        type="button"
                        onClick={onContinueWithWeb}
                        disabled={isFinishing}
                        className={`${authPrimaryButtonClass} mt-auto`}
                    >
                        Continue with web
                    </button>
                </div>
            </div>
        </div>
    )
}

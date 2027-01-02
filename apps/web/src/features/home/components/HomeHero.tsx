import React, { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { HomeHeader } from './HomeHeader'
import { HomeStatusStrip } from './HomeStatusStrip'
import { HomeTabs } from './HomeTabs'
import PromptInput from './PromptInput'

import type { HomeHeroProps } from '@/features/home/types'

import { useAppStore } from '@/app/store'
import { OutOfCreditsModal } from '@/features/billing/components/OutOfCreditsModal'
import { useBillingOverview } from '@/features/billing/hooks/useBillingData'
import { newSessionGate } from '@/features/billing/lib/creditsBlock'
import { splitMentions } from '@/features/chat/lib/promptMentions'
import { onRestoreHomePrompt, restoreHomePrompt } from '@/features/home/draft'
import { MobileInboxButton, MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import { useSwipeUpToOpenMenu } from '@/features/navigation/hooks/useSwipeUpToOpenMenu'
import { Icons } from '@/shared/components/ui/Icons'

export const HomeHero: React.FC<HomeHeroProps> = ({
    onPromptSubmit,
    onOpenAuth,
    onOpenProject,
    onResetImportState: _onResetImportState,
}) => {
    // one shallow selector: this re-renders when one of these changes, not on every store write
    const {
        isGenerating,
        isAuthenticated,
        activeProjectId: projectId,
        importState,
        showOutOfCreditsModal,
        setShowOutOfCreditsModal,
    } = useAppStore(
        useShallow((s) => ({
            isGenerating: s.isGenerating,
            isAuthenticated: s.isAuthenticated,
            activeProjectId: s.activeProjectId,
            importState: s.importState,
            showOutOfCreditsModal: s.showOutOfCreditsModal,
            setShowOutOfCreditsModal: s.setShowOutOfCreditsModal,
        }))
    )
    const { data: overview } = useBillingOverview(Boolean(isAuthenticated))
    // a slash command that opened another page leaves the text here for the way back
    const [prompt, setPrompt] = React.useState('')
    const [showUpgradeModal, setShowUpgradeModal] = useState(false)

    // phones: a swipe up on this screen opens the menu sheet
    const mainRef = React.useRef<HTMLElement | null>(null)
    useSwipeUpToOpenMenu(mainRef)

    useEffect(() => {
        const handleNewSession = () => {
            setPrompt('')
            const textarea = document.getElementById(
                'home-prompt-textarea'
            ) as HTMLTextAreaElement | null
            if (textarea) {
                textarea.value = ''
            }
            textarea?.focus()
        }
        window.addEventListener('december:new-session', handleNewSession)
        return () => window.removeEventListener('december:new-session', handleNewSession)
    }, [])

    // R3-A: a prompt that got the out of credits card stays in the box
    useEffect(() => {
        return onRestoreHomePrompt(({ prompt }) =>
            setPrompt(splitMentions(prompt, { fromBox: true }).text)
        )
    }, [])

    return (
        <main
            ref={mainRef}
            id="main-scroll-container"
            className="h-full min-h-0 overflow-hidden md:overflow-y-auto no-scrollbar scroll-smooth relative flex flex-col"
        >
            <HomeHeader isAuthenticated={isAuthenticated} onOpenAuth={onOpenAuth} />
            <MobileTopBar
                hasInboxButton
                right={<MobileInboxButton />}
                className="absolute top-0 inset-x-0 z-50 bg-transparent"
            />

            <div className="flex flex-col items-center justify-start pt-[19vh] md:pt-[calc(26vh/var(--zoom))] h-full flex-1 gap-6 max-w-4xl mx-auto px-4 w-full shrink-0 relative">
                {/* hidden original logo to preserve exact vertical layout flow */}
                <div
                    className="flex flex-col items-center gap-3 text-center relative -left-[8px] opacity-0 pointer-events-none select-none"
                    aria-hidden="true"
                >
                    <div className="flex items-center gap-2.5">
                        <Icons.DecemberLogo
                            className="w-7 h-7 md:w-9 md:h-9 text-white"
                            strokeWidth={1}
                        />
                        <h1 className="text-[24px] md:text-[32px] font-sans font-medium tracking-[-0.025em] text-[#D6D5D4]">
                            December
                        </h1>
                    </div>
                </div>
                {/* -mt-2 matches the 8px the box grew, so it grows upward and the strip and tabs stay put */}
                <div className="w-full max-w-[638px] px-2 md:px-0 relative -top-[1px] md:-left-[4px] -mt-2">
                    <div className="absolute bottom-[calc(100%+10px)] left-2 md:left-0 right-2 md:right-0 z-10 flex justify-between items-end">
                        <div className="flex items-center gap-2 select-none mb-1 ml-1.5 md:ml-2 group cursor-default">
                            <Icons.DecemberLogo
                                className="w-[22px] h-[22px] md:w-[26px] md:h-[26px] text-white"
                                strokeWidth={1}
                            />
                            <h2 className="text-[20px] md:text-[23px] font-sans font-normal tracking-[-0.025em] text-white flex items-center gap-1.5 leading-none">
                                December <span className="text-[#87B2F4]">Agent</span>
                            </h2>
                        </div>
                    </div>
                    {/* above the strip and the tabs, so the menus of the box open over them */}
                    <div className="relative z-10">
                        <PromptInput
                            value={prompt}
                            onChange={setPrompt}
                            onSubmit={(submittedPrompt, options) => {
                                // own-key runs are paid by the user's provider, so an empty
                                // wallet is fine. B1: a new session needs the start minimum;
                                // under it, a free plan may still run (the server decides)
                                if (
                                    isAuthenticated &&
                                    newSessionGate({ source: options?.billingSource, overview }) ===
                                        'blocked'
                                ) {
                                    setShowOutOfCreditsModal(true)
                                    // the box empties after a send: the text comes back (R3-A)
                                    setTimeout(
                                        () =>
                                            restoreHomePrompt(
                                                submittedPrompt,
                                                options?.runConfig?.sessionMentions
                                            ),
                                        0
                                    )
                                    return
                                }
                                onPromptSubmit(submittedPrompt, options)
                            }}
                            isLoading={isGenerating}
                            onUpload={() => {}}
                            isAuthenticated={isAuthenticated}
                            onOpenAuth={onOpenAuth}
                            mode="agent"
                            acceptPrefill
                        />
                    </div>
                    {isAuthenticated && (
                        <>
                            <HomeStatusStrip />
                            <HomeTabs onOpenProject={onOpenProject} />
                        </>
                    )}
                </div>
            </div>

            {/* phones: the handle of the menu sheet, shows that a swipe up opens it */}
            <div
                data-testid="home-sheet-handle"
                aria-hidden="true"
                // A22: above the place where an iPhone draws its own home bar
                className="md:hidden fixed bottom-[calc(6px+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-10 h-1 w-9 rounded-full bg-[#333333] pointer-events-none"
            />

            <OutOfCreditsModal
                isOpen={showOutOfCreditsModal || showUpgradeModal}
                onClose={() => {
                    setShowOutOfCreditsModal(false)
                    setShowUpgradeModal(false)
                }}
            />
        </main>
    )
}

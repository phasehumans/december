import { ArrowLeft, ArrowRight, Lock, RotateCw } from 'lucide-react'
import React from 'react'

import webAppShot from '../../../../../docs/public/illustrations/web-app.webp'

import { Icons } from '@/shared/components/ui/Icons'

// The browser window of the landing page (apps/docs WebWindowMock.astro), for the web card on the
// onboarding start step. Both show the same real screenshot of Home (1100 x 540 at 3x). The window
// is laid out at real size on a 760 x 475 stage, then scaled to the panel.

export const OnboardingWebMock: React.FC = () => (
    <div
        className="absolute inset-0 overflow-hidden"
        role="img"
        aria-label="December running in a web browser"
    >
        <div
            className="absolute left-0 top-0 w-[760px] h-[475px] origin-top-left select-none font-sans leading-normal"
            style={{ transform: 'scale(tan(atan2(100cqw, 760px)))' }}
        >
            <div className="absolute left-[74px] top-[61px] w-[1100px] h-[620px] flex flex-col overflow-hidden rounded-[12px] border border-[#3a3a3a] bg-[#141414] shadow-[0_20px_60px_rgba(15,23,42,0.25)]">
                {/* Tab strip */}
                <div className="flex items-end h-[40px] shrink-0 bg-[#0e0e0e] pl-[16px]">
                    <span className="self-center flex gap-[8px]">
                        <span className="w-[12px] h-[12px] rounded-full bg-[#ff5f57]" />
                        <span className="w-[12px] h-[12px] rounded-full bg-[#febc2e]" />
                        <span className="w-[12px] h-[12px] rounded-full bg-[#28c840]" />
                    </span>
                    <div className="ml-[22px] flex items-center gap-[8px] w-[230px] h-[32px] px-[12px] rounded-t-[9px] bg-[#232323] text-[12px] text-[#e5e5e5]">
                        <Icons.DecemberLogo className="w-[15px] h-[15px] text-white" />
                        <span className="truncate">December</span>
                        <span className="ml-auto text-[#8a8a8a] text-[14px]">×</span>
                    </div>
                    <span className="self-center ml-[12px] text-[16px] text-[#8a8a8a]">+</span>
                </div>

                {/* Address bar */}
                <div className="flex items-center gap-[14px] h-[40px] shrink-0 bg-[#232323] px-[14px] text-[#9a9a9a] border-b border-black/40">
                    <ArrowLeft className="w-[16px] h-[16px]" />
                    <ArrowRight className="w-[16px] h-[16px] opacity-40" />
                    <RotateCw className="w-[15px] h-[15px]" />
                    <div className="flex-1 flex items-center gap-[8px] h-[28px] rounded-full bg-[#171717] px-[14px] text-[13px] text-[#d4d4d4]">
                        <Lock className="w-[12px] h-[12px] text-[#9a9a9a]" />
                        app.trydecember.com
                    </div>
                </div>

                <img
                    src={webAppShot}
                    width={1100}
                    height={540}
                    alt=""
                    draggable={false}
                    className="block w-[1100px] h-[540px] max-w-none"
                />
            </div>
        </div>
    </div>
)

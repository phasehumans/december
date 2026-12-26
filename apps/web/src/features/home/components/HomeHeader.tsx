import { ArrowUpRight } from 'lucide-react'
import React from 'react'

import { Icons } from '@/shared/components/ui/Icons'
import { Tooltip } from '@/shared/components/ui/Tooltip'

interface HomeHeaderProps {
    isAuthenticated?: boolean
    onOpenAuth?: () => void
}

// the docs site, for signed-in and signed-out visitors alike
const DOCS_URL = 'https://trydecember.com/docs/'

export const HomeHeader: React.FC<HomeHeaderProps> = () => {
    return (
        <div className="absolute top-0 left-0 w-full h-11 px-4 md:px-6 z-50 flex justify-between items-center pointer-events-none">
            <div className="flex-1 pointer-events-auto flex items-center justify-start pl-2 md:pl-0">
                <a
                    href={DOCS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hidden md:flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#1F1F1F] hover:bg-[#252525] active:bg-[#252525] text-[12px] transition-colors font-medium text-[#8F8E8D] hover:text-[#E8E8E8]"
                >
                    <span>Docs</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
            </div>

            {/* right icons (desktop only, phones use the mobile top bar) */}
            <div className="hidden md:flex flex-1 items-center justify-end pointer-events-auto">
                <div className="flex items-center gap-0">
                    <Tooltip content="GitHub" position="bottom" align="end">
                        <a
                            href="https://github.com/phasehumans"
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="GitHub"
                            className="flex items-center justify-center w-7 h-7 rounded-full text-textMuted hover:text-textMain hover:bg-[#252525] active:bg-[#252525] transition-colors outline-none"
                        >
                            <Icons.Github className="w-5 h-5" />
                        </a>
                    </Tooltip>
                </div>
            </div>
        </div>
    )
}

import { ArrowLeft, ArrowRight, Lock, RotateCw } from 'lucide-react'
import React from 'react'

import { Icons } from '@/shared/components/ui/Icons'

// A GitHub issue in a browser window drawn in HTML, for the GitHub card on the onboarding start step.
// Same mock as the landing page (apps/docs GithubWindowMock.astro): a person writes
// `@trydecember <task>` in a comment, December adds an eyes reaction, links a pull request that
// closes the issue, and replies with the pull request and the session, as the GitHub App does
// (apps/worker/src/github-run.ts). The page uses the colors and sizes of GitHub's dark theme at
// 80% zoom, then a 680 x 425 stage is scaled down to the panel width, so the card shows only the
// top-left part of the window. Place it inside a panel that has the Tailwind `@container` class.
// `stage` works as in the other onboarding mocks: smaller = bigger text. The window keeps the same
// 13% left and 17% top background margin.

// GitHub's own icons (Octicons, 16 px grid)
const octicon = {
    mark: 'M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z',
    issueOpened:
        'M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z',
    pullRequest:
        'M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z',
    kebab: 'M8 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM1.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm13 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z',
}

const Octicon: React.FC<{ path: string; className?: string }> = ({ path, className }) => (
    <svg className={className} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d={path} />
    </svg>
)

const repo = 'acme/web'
const issueTitle = 'Add rate limiting to login'
const issueNumber = 412
const pullNumber = 413

// GitHub's dark theme
const muted = 'text-[#9198a1]'
const border = 'border-[#3d444d]'
const label = `inline-flex items-center h-[20px] px-[7px] rounded-full border ${border} text-[12px] font-medium ${muted}`
const commentHead = `flex items-center gap-[6px] h-[40px] px-[16px] rounded-t-[6px] border-b ${border} bg-[#151b23]`

const DecemberAvatar: React.FC<{ size: number; logo: number; radius: number }> = ({
    size,
    logo,
    radius,
}) => (
    <span
        className={`flex items-center justify-center shrink-0 border ${border} bg-[#0b0b0c]`}
        style={{ width: size, height: size, borderRadius: radius }}
    >
        <Icons.DecemberLogo className="text-white" style={{ width: logo, height: logo }} />
    </span>
)

interface OnboardingGithubMockProps {
    stage?: number
}

export const OnboardingGithubMock: React.FC<OnboardingGithubMockProps> = ({ stage = 680 }) => (
    <div
        className="absolute inset-0 overflow-hidden"
        role="img"
        aria-label="A GitHub issue: a comment asks December for a change, and December replies with a pull request"
    >
        <div
            className="absolute left-0 top-0 origin-top-left select-none leading-normal"
            style={{
                width: stage,
                height: stage * 0.625,
                transform: `scale(tan(atan2(100cqw, ${stage}px)))`,
            }}
        >
            <div
                style={{
                    left: Math.round(stage * 0.13),
                    top: Math.round(stage * 0.625 * 0.17),
                }}
                className="absolute w-[1100px] h-[620px] flex flex-col overflow-hidden rounded-[12px] border border-[#3a3a3a] bg-[#0d1117] shadow-[0_20px_60px_rgba(15,23,42,0.25)]"
            >
                {/* Tab strip */}
                <div className="flex items-end h-[40px] shrink-0 bg-[#0e0e0e] pl-[16px] font-sans">
                    <span className="self-center flex gap-[8px]">
                        <span className="w-[12px] h-[12px] rounded-full bg-[#ff5f57]" />
                        <span className="w-[12px] h-[12px] rounded-full bg-[#febc2e]" />
                        <span className="w-[12px] h-[12px] rounded-full bg-[#28c840]" />
                    </span>
                    <div className="ml-[22px] flex items-center gap-[8px] w-[230px] h-[32px] px-[12px] rounded-t-[9px] bg-[#232323] text-[12px] text-[#e5e5e5]">
                        <Octicon
                            path={octicon.mark}
                            className="w-[15px] h-[15px] shrink-0 text-white"
                        />
                        <span className="truncate">
                            {issueTitle} · Issue #{issueNumber} · {repo}
                        </span>
                        <span className="ml-auto text-[#8a8a8a] text-[14px]">×</span>
                    </div>
                    <span className="self-center ml-[12px] text-[16px] text-[#8a8a8a]">+</span>
                </div>

                {/* Address bar */}
                <div className="flex items-center gap-[14px] h-[40px] shrink-0 bg-[#232323] px-[14px] text-[#9a9a9a] border-b border-black/40 font-sans">
                    <ArrowLeft className="w-[16px] h-[16px]" />
                    <ArrowRight className="w-[16px] h-[16px] opacity-40" />
                    <RotateCw className="w-[15px] h-[15px]" />
                    <div className="flex-1 flex items-center gap-[8px] h-[28px] rounded-full bg-[#171717] px-[14px] text-[13px] text-[#d4d4d4]">
                        <Lock className="w-[12px] h-[12px] text-[#9a9a9a]" />
                        github.com/{repo}/issues/{issueNumber}
                    </div>
                </div>

                {/* The GitHub page at 80% zoom, in the font stack of github.com */}
                <div className="relative flex-1 min-h-0 overflow-hidden bg-[#0d1117]">
                    <div
                        className="absolute left-0 top-0 w-[1375px] origin-top-left scale-[0.8] flex flex-col text-[14px] leading-[1.5] text-[#f0f6fc]"
                        style={{
                            fontFamily:
                                "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif",
                        }}
                    >
                        {/* The bar GitHub pins to the top after a scroll */}
                        <div
                            className={`flex items-center gap-[10px] h-[56px] shrink-0 px-[32px] border-b ${border}`}
                        >
                            <span className="inline-flex items-center gap-[5px] h-[28px] px-[10px] rounded-full bg-[#238636] text-[13px] font-medium text-white">
                                <Octicon path={octicon.issueOpened} className="w-[16px] h-[16px]" />
                                Open
                            </span>
                            <span className="font-semibold">{issueTitle}</span>
                            <span className={muted}>#{issueNumber}</span>
                        </div>

                        <div className="relative w-[716px] px-[32px] pt-[16px] box-content">
                            {/* the line that joins the items */}
                            <span className="absolute left-[104px] top-0 h-[600px] w-[2px] bg-[#3d444d]" />

                            {/* The comment that starts the run */}
                            <div className="relative flex gap-[16px]">
                                <span className="w-[40px] h-[40px] shrink-0 rounded-full bg-[#2d333b]" />
                                <div
                                    className={`flex-1 min-w-0 rounded-[6px] border ${border} bg-[#0d1117]`}
                                >
                                    <div className={commentHead}>
                                        <span className="font-semibold">you</span>
                                        <span className={muted}>commented 6 minutes ago</span>
                                        <span className="ml-auto flex items-center gap-[10px]">
                                            <span className={label}>Owner</span>
                                            <Octicon
                                                path={octicon.kebab}
                                                className={`w-[16px] h-[16px] ${muted}`}
                                            />
                                        </span>
                                    </div>
                                    <div className="px-[16px] pt-[14px] pb-[12px]">
                                        <p>
                                            <span className="font-semibold">@trydecember</span> add
                                            this, 5 tries per minute for each IP
                                        </p>
                                        <span
                                            className={`mt-[12px] inline-flex items-center gap-[5px] h-[26px] px-[9px] rounded-full border ${border} text-[12px] ${muted}`}
                                        >
                                            <span className="text-[14px] leading-none">👀</span>1
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {/* The pull request, linked to the issue */}
                            <div className="relative flex items-start gap-[12px] mt-[16px] ml-[57px]">
                                <span
                                    className={`flex items-center justify-center w-[32px] h-[32px] shrink-0 rounded-full bg-[#212830] border-2 border-[#0d1117] ${muted}`}
                                >
                                    <Octicon
                                        path={octicon.pullRequest}
                                        className="w-[16px] h-[16px]"
                                    />
                                </span>
                                <div className="min-w-0 pt-[5px]">
                                    <p className={`flex items-center gap-[6px] ${muted}`}>
                                        <DecemberAvatar size={20} logo={13} radius={5} />
                                        <span className="font-semibold text-[#f0f6fc]">
                                            trydecember
                                        </span>
                                        <span className={label}>bot</span>
                                        <span>
                                            linked a pull request that will close this issue
                                        </span>
                                    </p>
                                    <p className="flex items-center gap-[8px] mt-[10px]">
                                        <Octicon
                                            path={octicon.pullRequest}
                                            className="w-[16px] h-[16px] text-[#3fb950]"
                                        />
                                        <span className="font-semibold">{issueTitle}</span>
                                        <span className={muted}>#{pullNumber}</span>
                                    </p>
                                </div>
                            </div>

                            {/* The reply of the December GitHub App */}
                            <div className="relative flex gap-[16px] mt-[16px]">
                                <DecemberAvatar size={40} logo={26} radius={6} />
                                <div
                                    className={`flex-1 min-w-0 rounded-[6px] border ${border} bg-[#0d1117]`}
                                >
                                    <div className={commentHead}>
                                        <span className="font-semibold">trydecember</span>
                                        <span className={label}>bot</span>
                                        <span className={muted}>commented 2 minutes ago</span>
                                    </div>
                                    <p className="px-[16px] py-[14px]">
                                        December opened{' '}
                                        <span className="text-[#4493f8]">#{pullNumber}</span>.{' '}
                                        <span className="text-[#4493f8]">Session</span>
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>
)

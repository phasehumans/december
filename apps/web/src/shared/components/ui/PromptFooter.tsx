import { ATTACHMENT_ACCEPT } from '@december/shared/attachments'
import {
    Folder,
    Lock,
    Paperclip,
    Puzzle,
    Shapes,
    SlidersHorizontal,
    SquareSlash,
} from 'lucide-react'
import React, { useRef, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { BottomSheet, SheetHeader } from './BottomSheet'
import { Icons } from './Icons'
import { Spinner } from './Spinner'

import type { BillingSource, ReasoningLevel } from '@/features/home/model-selection'
import type { SlashCommand } from '@/features/home/slash/commands'
import type { GithubRepo } from '@/features/profile/api/profile'
import type { BackendSession } from '@/features/sessions/api/session'

import { CascadeMenu, type CascadeItem } from '@/features/home/components/CascadeMenu'
import {
    ModelConfigRow,
    ModelControl,
    PhoneModelText,
    SourceConfigRow,
    SourceSwitch,
    useModelsLevel,
} from '@/features/home/components/ModelControl'
import {
    CommandSideList,
    McpSessionList,
    PluginSessionList,
    RepoSideList,
    SecretSideList,
    SessionSideList,
    SkillSideList,
    SoonTag,
} from '@/features/home/components/PromptMenus'
import { onOpenRepoList } from '@/features/home/githubConnected'
import { cssRect, viewportSize } from '@/shared/lib/pageZoom'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { useVoiceToText } from '@/shared/lib/useVoiceToText'
import { cn } from '@/shared/lib/utils'

interface PromptFooterProps {
    onUpload: () => void
    /** the files picked with "Upload attachment" */
    onFiles?: (files: File[]) => void
    onSubmit: () => void
    hasInput: boolean
    isLoading: boolean
    /** a session takes a new message while December works (#637): send stays on */
    sendWhileLoading?: boolean
    /** stops the run. the stop button shows while December works */
    onStop?: () => void
    /** the stop was sent and the run has not ended yet: the button waits */
    isStopping?: boolean
    /** the files of a send are stored now: Send waits with its spinner (review C1) */
    isUploading?: boolean
    onVoiceTranscript?: (text: string) => void
    onVoiceStateChange?: (isListening: boolean) => void
    /** the browser turned the microphone off, with its error code (review C5) */
    onVoiceError?: (error: string) => void
    isAuthenticated?: boolean
    onOpenAuth?: () => void
    /** types "@repos:" and so on into the box. used when a row has no pick handler */
    onOptionSelect?: (trigger: string) => void
    mode?: 'agent' | 'chat'
    /** the open session (chat mode): its own plugin and MCP switches, left out of Sessions */
    sessionId?: string
    selectedModel?: string
    selectedProvider?: string
    selectedSource?: BillingSource
    /** how much the model reasons, Low to Max */
    selectedLevel?: ReasoningLevel
    onSelectModel?: (model: string, provider?: string, source?: BillingSource) => void
    onSelectCredits?: () => void
    onSelectLevel?: (level: ReasoningLevel) => void
    /** the Commands row of the + menu for a signed-out visitor: types a slash in the box */
    onSlash?: () => void
    /** the Commands row of the + menu: the list beside it, and what a pick runs */
    slashCommands?: readonly SlashCommand[]
    onPickCommand?: (command: SlashCommand) => void
    /** picks from the lists beside the + menu */
    onPickRepo?: (repo: GithubRepo) => void
    onPickSession?: (session: BackendSession) => void
    onPickSecret?: (secret: { name: string }) => void
    onPickSkill?: (name: string) => void
}

const iconButtonClass =
    'flex items-center justify-center w-8 h-8 rounded-full text-[#8F8E8D] transition-colors hover:bg-white/[0.06] active:bg-white/[0.06] hover:text-white outline-none cursor-pointer touch-manipulation'
const tooltipClass =
    'absolute bottom-[calc(100%+6px)] z-50 hidden group-hover/btn:flex items-center gap-1.5 bg-[#1F1F1F] border border-[#282828] px-2 py-0.5 rounded-[6px] shadow-none whitespace-nowrap animate-tooltip-in pointer-events-none'
const plusIconClass = 'w-4 h-4 text-[#8F8E8D]'
/** the filled circle of + and /: smaller than the 32px tap area */
const circleClass =
    'flex items-center justify-center w-[26px] h-[26px] rounded-full bg-white/5 transition-colors'

/** a "/" drawn on the grid of the + icon (5 to 19), so the two read as a pair */
const SlashGlyph: React.FC<{ className?: string }> = ({ className }) => (
    <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        className={className}
        aria-hidden="true"
    >
        <line x1="15" y1="5" x2="9" y2="19" />
    </svg>
)

export const PromptFooter: React.FC<PromptFooterProps> = ({
    onUpload,
    onFiles,
    onSubmit,
    hasInput,
    isLoading,
    sendWhileLoading,
    onStop,
    isStopping = false,
    isUploading = false,
    onVoiceTranscript,
    onVoiceStateChange,
    onVoiceError,
    isAuthenticated,
    onOpenAuth,
    onOptionSelect,
    mode = 'agent',
    sessionId,
    selectedModel,
    selectedProvider,
    selectedSource = 'CREDITS',
    selectedLevel,
    onSelectModel,
    onSelectCredits,
    onSelectLevel,
    onSlash,
    slashCommands,
    onPickCommand,
    onPickRepo,
    onPickSession,
    onPickSecret,
    onPickSkill,
}) => {
    // during a run the send button is off, but not in a session that takes new messages.
    // review C1: it also waits, with its spinner, while the files of a send are stored
    const sendBlocked = (isLoading && !sendWhileLoading) || isUploading
    const navigate = useNavigate()
    const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false)
    const [plusMenuPosition, setPlusMenuPosition] = useState<'top' | 'bottom'>('bottom')
    /** the row whose list is open: in the phone sheet, and at the start of the desktop menu */
    const [sheetItemId, setSheetItemId] = useState<string | null>(null)
    /** phones only: the Configuration sheet (Run on, Model). /plan sets Plan first */
    const [isConfigOpen, setIsConfigOpen] = useState(false)
    /** phones: the level of the Configuration sheet. the model list is the level under it */
    const [configLevel, setConfigLevel] = useState<'root' | 'models'>('root')
    /** the level the sheet opened on: opened on the model list, back closes it */
    const [configStart, setConfigStart] = useState<'root' | 'models'>('root')
    const isPhone = useIsPhone()
    const isPhoneRef = useRef(isPhone)
    useEffect(() => {
        isPhoneRef.current = isPhone
    }, [isPhone])

    const plusRef = useRef<HTMLDivElement>(null)

    const { isListening, isSupported, toggleListening } = useVoiceToText({
        onTranscript: (text) => {
            onVoiceTranscript?.(text)
        },
        onError: onVoiceError,
    })

    useEffect(() => {
        onVoiceStateChange?.(isListening)
    }, [isListening, onVoiceStateChange])

    const fileInputRef = useRef<HTMLInputElement>(null)

    const handleUploadClick = () => {
        if (fileInputRef.current) {
            fileInputRef.current.click()
        }
        if (onUpload) {
            onUpload()
        }
    }

    const closePlusMenu = () => {
        setIsPlusMenuOpen(false)
        setSheetItemId(null)
    }

    /** runs a pick from a list beside the + menu, then closes the menu */
    const picked =
        <T,>(handler: (value: T) => void) =>
        (value: T) => {
            closePlusMenu()
            handler(value)
        }

    const openConnections = (path: string) => {
        closePlusMenu()
        navigate(path)
    }

    const modelProps = {
        isAuthenticated,
        selectedModel,
        selectedProvider,
        // the 'CREDITS' default above reads as a plain string, so the type is named again
        selectedSource: selectedSource as BillingSource,
        selectedLevel,
        onSelectModel,
        onSelectCredits,
        onSelectLevel,
    }

    // phones: the model list inside the Configuration sheet. a pick closes the sheet
    const modelsLevel = useModelsLevel(modelProps, () => setIsConfigOpen(false))
    const openConfig = (level: 'root' | 'models') => {
        setConfigLevel(level)
        setConfigStart(level)
        modelsLevel.reset()
        setIsConfigOpen(true)
    }
    /** Back in the model list: up to the keys, then up to Configuration */
    const backFromModels = () => {
        if (modelsLevel.back()) return
        setConfigLevel('root')
        setConfigStart('root')
    }
    /** the phone back swipe in the model list: as Back, but a sheet that opened on the list
     * closes from its first step (false), and does not go up to Configuration */
    const swipeBackFromModels = () => {
        if (modelsLevel.back()) return true
        if (configStart === 'models') return false
        setConfigLevel('root')
        return true
    }

    /** Configuration, the model list, the models of one key: each one is a back step */
    const configDepth =
        configLevel === 'models'
            ? 1 + (configStart === 'root' ? 1 : 0) + (modelsLevel.isKeyOpen ? 1 : 0)
            : 1

    const isSignedIn = Boolean(isAuthenticated)
    // a signed-out visitor gets no lists: any row opens sign-up
    const sideWhenSignedIn = (side: React.ReactNode) => (isSignedIn ? side : undefined)
    const run = (action: () => void) => () => {
        closePlusMenu()
        if (!isSignedIn) {
            onOpenAuth?.()
            return
        }
        action()
    }

    const allPlusItems: CascadeItem[] = [
        {
            id: 'upload',
            label: 'Upload attachment',
            icon: <Paperclip className={plusIconClass} />,
            onPick: run(handleUploadClick),
        },
        {
            id: 'repos',
            label: 'Repositories',
            icon: <Icons.Github className={plusIconClass} />,
            side: onPickRepo && sideWhenSignedIn(<RepoSideList onPick={picked(onPickRepo)} />),
            onPick: run(() => onOptionSelect?.('repos:')),
        },
        {
            id: 'sessions',
            label: 'Sessions',
            icon: <Folder className={plusIconClass} />,
            side:
                onPickSession &&
                sideWhenSignedIn(
                    <SessionSideList onPick={picked(onPickSession)} excludeId={sessionId} />
                ),
            onPick: run(() => onOptionSelect?.('sessions:')),
        },
        {
            id: 'secrets',
            label: 'Secrets',
            icon: <Lock className={plusIconClass} />,
            side:
                onPickSecret && sideWhenSignedIn(<SecretSideList onPick={picked(onPickSecret)} />),
            onPick: run(() => onOptionSelect?.('secrets:')),
        },
        ...(onSlash
            ? [
                  {
                      id: 'commands',
                      label: 'Commands',
                      // the "/" in a box: same size and line weight as the other icons
                      icon: <SquareSlash className={plusIconClass} />,
                      side:
                          slashCommands &&
                          onPickCommand &&
                          sideWhenSignedIn(
                              <CommandSideList
                                  commands={slashCommands}
                                  onPick={picked(onPickCommand)}
                              />
                          ),
                      // a signed-out visitor has no list: the row types a slash, and a pick
                      // in that menu opens sign-up
                      onPick: () => {
                          closePlusMenu()
                          onSlash()
                      },
                  },
              ]
            : []),
        {
            id: 'skills',
            label: 'Skills',
            icon: <Shapes className={plusIconClass} />,
            side:
                onPickSkill &&
                sideWhenSignedIn(
                    <SkillSideList
                        sessionId={sessionId}
                        onPick={picked(onPickSkill)}
                        onManage={() => openConnections('/settings/connections/skills')}
                    />
                ),
            onPick: run(() => undefined),
        },
        {
            id: 'plugins',
            label: 'Plugins',
            icon: <Puzzle className={plusIconClass} />,
            side: sideWhenSignedIn(
                <PluginSessionList
                    sessionId={sessionId}
                    onBrowse={() => openConnections('/settings/connections/plugins')}
                />
            ),
            onPick: run(() => undefined),
        },
        {
            id: 'mcps',
            label: 'MCPs',
            icon: <Icons.Mcp className={plusIconClass} />,
            side: sideWhenSignedIn(
                <McpSessionList
                    sessionId={sessionId}
                    onManage={() => openConnections('/settings/connections/mcps')}
                />
            ),
            onPick: run(() => undefined),
        },
    ]

    // a running session cannot change its repo. plugins and MCP servers change from the
    // next message
    const plusItems =
        mode === 'chat' ? allPlusItems.filter((item) => item.id !== 'repos') : allPlusItems

    /** with an id, the list of that row is open from the start */
    const openPlusMenu = (itemId: string | null = null) => {
        if (plusRef.current) {
            const rect = cssRect(plusRef.current)
            const spaceBelow = viewportSize().height - rect.bottom
            // the room the menu needs under the button, from its rows
            const menuHeight = plusItems.length * 32 + 24
            setPlusMenuPosition(spaceBelow < menuHeight && rect.top > spaceBelow ? 'top' : 'bottom')
        }
        setSheetItemId(itemId)
        setIsPlusMenuOpen(true)
    }

    // "Choose a repository" under the Home box opens the Repositories list
    const openPlusMenuRef = useRef(openPlusMenu)
    useEffect(() => {
        openPlusMenuRef.current = openPlusMenu
    })
    const hasRepoList = mode !== 'chat' && Boolean(onPickRepo)
    useEffect(() => {
        if (!hasRepoList) return
        return onOpenRepoList(() => openPlusMenuRef.current('repos'))
    }, [hasRepoList])

    const sheetItem = plusItems.find((item) => item.id === sheetItemId && item.side)

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            // on phones these menus are bottom sheets, which close from their own backdrop
            if (isPhoneRef.current) return
            if (plusRef.current && !plusRef.current.contains(e.target as Node)) {
                setIsPlusMenuOpen(false)
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    // 32px to see. on a touch screen the tap area is 44px tall (A8). the buttons are 2px
    // apart, so each takes 1px of that gap and no part of its neighbour
    const buttonSize = 'relative tap-area [--tap:6px] [--tap-l:1px] w-8 h-8'
    const micButton = (
        <div className="relative group/btn">
            <button
                type="button"
                aria-label={isListening ? 'Stop listening' : 'Record voice prompt'}
                onClick={() => {
                    if (!isAuthenticated) {
                        onOpenAuth?.()
                        return
                    }
                    toggleListening()
                }}
                className={cn(
                    'flex items-center justify-center rounded-full transition-colors outline-none touch-manipulation cursor-pointer [--tap-r:1px]',
                    buttonSize,
                    isListening
                        ? 'bg-white/10 text-white'
                        : 'text-[#8F8E8D] hover:bg-white/[0.06] active:bg-white/[0.06] hover:text-white'
                )}
            >
                <Icons.Microphone className="w-[14px] h-[14px] stroke-[2.5px] relative z-10" />
            </button>
            <div className="absolute bottom-[calc(100%+6px)] right-0 z-50 hidden group-hover/btn:flex items-center gap-1.5 bg-[#1F1F1F] border border-[#282828] px-2 py-0.5 rounded-[6px] shadow-none whitespace-nowrap animate-tooltip-in pointer-events-none">
                <span className="text-[12px] font-medium text-[#EDEDEF]">
                    {isListening ? 'Stop listening' : 'Record voice prompt'}
                </span>
            </div>
        </div>
    )
    // review C6: the tooltip of the app, as on the microphone, not the one of the browser
    const stopButton = (
        <div className="relative group/btn">
            <button
                type="button"
                aria-label={isStopping ? 'Stopping' : 'Stop'}
                onClick={onStop}
                disabled={isStopping}
                className={cn(
                    'flex items-center justify-center rounded-full bg-[#2A2928] text-[#D6D5D4] transition-colors duration-200 outline-none touch-manipulation',
                    isStopping
                        ? 'opacity-50 cursor-default'
                        : 'btn-press hover:bg-[#333231] cursor-pointer',
                    buttonSize
                )}
            >
                <span className="block w-2.5 h-2.5 rounded-[2px] bg-current" />
            </button>
            <div className="absolute bottom-[calc(100%+6px)] right-0 z-50 hidden group-hover/btn:flex items-center gap-1.5 bg-[#1F1F1F] border border-[#282828] px-2 py-0.5 rounded-[6px] shadow-none whitespace-nowrap animate-tooltip-in pointer-events-none">
                <span className="text-[12px] font-medium text-[#EDEDEF]">
                    {isStopping ? 'Stopping' : 'Stop'}
                </span>
            </div>
        </div>
    )
    const sendButton = (
        <div className="relative group/submitbtn">
            <button
                onClick={onSubmit}
                aria-label="Send"
                disabled={!hasInput || sendBlocked}
                className={cn(
                    'flex items-center justify-center rounded-full transition-colors duration-200 outline-none touch-manipulation',
                    buttonSize,
                    hasInput && !sendBlocked
                        ? 'btn-press bg-[#D6D5D4] text-black hover:bg-white cursor-pointer'
                        : 'bg-[#2A2928] text-[#6E6D6C] cursor-default'
                )}
            >
                {sendBlocked ? (
                    <Spinner className="text-[#8E8D8C]" />
                ) : (
                    <Icons.ArrowRight className="w-4 h-4 stroke-[2px]" />
                )}
            </button>
            <div className="absolute bottom-[calc(100%+6px)] right-0 z-50 hidden group-hover/submitbtn:flex items-center gap-1.5 bg-[#1F1F1F] border border-[#282828] px-2 py-0.5 rounded-[6px] shadow-none whitespace-nowrap animate-tooltip-in pointer-events-none">
                <span className="text-[12px] font-medium text-[#EDEDEF]">
                    {isUploading
                        ? 'Uploading…'
                        : !hasInput
                          ? 'Prompt required'
                          : sendBlocked
                            ? 'Generating…'
                            : 'Enter to send'}
                </span>
            </div>
        </div>
    )

    return (
        <div className="flex items-center justify-between gap-2 px-2.5 md:px-3 pb-3 mt-0 relative">
            <input
                type="file"
                ref={fileInputRef}
                className="hidden"
                multiple
                accept={ATTACHMENT_ACCEPT}
                onChange={(e) => {
                    // the prompt box keeps the files and checks each one
                    if (e.target.files && e.target.files.length > 0) {
                        onFiles?.(Array.from(e.target.files))
                    }
                    // reset input so the same file can be selected again
                    if (fileInputRef.current) {
                        fileInputRef.current.value = ''
                    }
                }}
            />
            <div className="flex items-center gap-1.5 min-w-0">
                <div className="flex items-center min-w-0">
                    <div className="relative group/btn" ref={plusRef}>
                        <button
                            type="button"
                            onClick={() => {
                                if (isPlusMenuOpen) closePlusMenu()
                                else openPlusMenu()
                            }}
                            aria-label="Add"
                            aria-expanded={isPlusMenuOpen}
                            className={cn(
                                iconButtonClass,
                                'group/plus hover:bg-transparent active:bg-transparent'
                            )}
                        >
                            {/* the only filled button on the left. the circle is smaller than
                                the 32px tap area, so it does not weigh more than the icons */}
                            <span
                                className={cn(
                                    circleClass,
                                    'group-hover/plus:bg-white/10 group-active/plus:bg-white/10'
                                )}
                            >
                                <Icons.Plus className="w-4 h-4 stroke-[2.5px]" />
                            </span>
                        </button>
                        {!isPlusMenuOpen && (
                            <div className={cn(tooltipClass, 'left-0')}>
                                <span className="text-[12px] font-medium text-[#EDEDEF]">Add</span>
                            </div>
                        )}

                        {isPlusMenuOpen && !isPhone && (
                            <CascadeMenu
                                items={plusItems}
                                ariaLabel="Add"
                                placement={plusMenuPosition}
                                initialOpenId={sheetItemId}
                                onClose={closePlusMenu}
                            />
                        )}
                    </div>

                    {/* the commands: types a slash and opens the slash menu. desktop only: phones
                        have the Commands row of the + menu, or a typed slash */}
                    {onSlash && !isPhone && (
                        <div className="relative group/btn">
                            <button
                                type="button"
                                aria-label="Commands"
                                onClick={() => {
                                    closePlusMenu()
                                    onSlash()
                                }}
                                className={cn(
                                    iconButtonClass,
                                    'group/slash hover:bg-transparent active:bg-transparent'
                                )}
                            >
                                {/* the same circle, size and line weight as + */}
                                <span
                                    className={cn(
                                        circleClass,
                                        'group-hover/slash:bg-white/10 group-active/slash:bg-white/10'
                                    )}
                                >
                                    <SlashGlyph className="w-4 h-4 stroke-[2.5px]" />
                                </span>
                            </button>
                            <div className={cn(tooltipClass, 'left-1/2 -translate-x-1/2')}>
                                <span className="text-[12px] font-medium text-[#EDEDEF]">
                                    Commands
                                </span>
                            </div>
                        </div>
                    )}

                    {/* phones: Run on and Model (with its level) live in this sheet.
                        desktop shows them in the footer, and /plan sets Plan first */}
                    {isPhone && (
                        <button
                            type="button"
                            aria-label="Configuration"
                            aria-expanded={isConfigOpen}
                            onClick={() => {
                                if (!isAuthenticated && onOpenAuth) {
                                    onOpenAuth()
                                    return
                                }
                                if (isConfigOpen) setIsConfigOpen(false)
                                else openConfig('root')
                            }}
                            className={cn(
                                iconButtonClass,
                                'ml-0.5',
                                isConfigOpen && 'bg-white/10 text-white'
                            )}
                        >
                            <SlidersHorizontal className="w-4 h-4" />
                        </button>
                    )}

                    {/* phones show the model as text beside the mic */}
                    {!isPhone && <ModelControl {...modelProps} />}
                </div>
            </div>

            <div className="flex items-center gap-0.5 md:gap-1.5 shrink-0">
                {isPhone ? (
                    <PhoneModelText
                        {...modelProps}
                        onOpenAuth={onOpenAuth}
                        onOpenModels={() => openConfig('models')}
                    />
                ) : (
                    <SourceSwitch {...modelProps} onOpenAuth={onOpenAuth} />
                )}
                {isSupported && micButton}
                {isLoading && onStop && stopButton}
                {sendButton}
            </div>

            {isPhone && (
                <>
                    <BottomSheet
                        isOpen={isPlusMenuOpen}
                        onClose={closePlusMenu}
                        onBack={() => {
                            if (!sheetItem) return false
                            setSheetItemId(null)
                            return true
                        }}
                        depth={sheetItem ? 2 : 1}
                        ariaLabel="Add"
                        header={
                            sheetItem ? (
                                <SheetHeader
                                    title={sheetItem.label}
                                    onBack={() => setSheetItemId(null)}
                                />
                            ) : undefined
                        }
                    >
                        <div className="flex flex-col pb-1 [&>*]:py-[7.5px] [&>*]:text-[14px]">
                            {sheetItem
                                ? sheetItem.side
                                : plusItems.map((item) => (
                                      <button
                                          key={item.id}
                                          type="button"
                                          aria-disabled={item.soon || undefined}
                                          onClick={() => {
                                              if (item.soon) return
                                              if (item.side) setSheetItemId(item.id)
                                              else item.onPick?.()
                                          }}
                                          className="flex items-center gap-3 px-3 rounded-[10px] text-left font-medium text-[#D6D5D4] outline-none w-full active:bg-[#242424]"
                                      >
                                          <span
                                              className={cn(
                                                  'flex items-center gap-3 min-w-0 flex-1',
                                                  item.soon && 'opacity-50'
                                              )}
                                          >
                                              {item.icon}
                                              <span>{item.label}</span>
                                          </span>
                                          {item.tag}
                                          {item.soon && <SoonTag />}
                                      </button>
                                  ))}
                        </div>
                    </BottomSheet>
                    <BottomSheet
                        isOpen={isConfigOpen}
                        onClose={() => setIsConfigOpen(false)}
                        onBack={() => {
                            if (configLevel !== 'models') return false
                            return swipeBackFromModels()
                        }}
                        depth={configDepth}
                        ariaLabel={configLevel === 'models' ? 'Models' : 'Configuration'}
                        header={
                            configLevel === 'models' ? (
                                <SheetHeader title={modelsLevel.title} onBack={backFromModels} />
                            ) : undefined
                        }
                    >
                        {configLevel === 'models' ? (
                            modelsLevel.content
                        ) : (
                            <div className="flex flex-col pb-1 [&>*]:py-[7.5px] [&>*]:text-[14px]">
                                <SourceConfigRow {...modelProps} onOpenAuth={onOpenAuth} />
                                <ModelConfigRow
                                    {...modelProps}
                                    onOpen={() => setConfigLevel('models')}
                                />
                            </div>
                        )}
                    </BottomSheet>
                </>
            )}
        </div>
    )
}

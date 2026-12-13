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
import { TOGGLE_VOICE_EVENT } from '@/shared/lib/appEvents'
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
    onVoiceTranscript?: (text: string) => void
    onVoiceStateChange?: (isListening: boolean) => void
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
    /**
     * the workspace box: tighter rows, no Credits | Your keys switch (it is in the model
     * menu), short model text, one button for mic, stop and send
     */
    compact?: boolean
}

const iconButtonClass =
    'flex items-center justify-center w-8 h-8 rounded-full text-[#8E8E8E] transition-all hover:bg-white/5 hover:text-white outline-none cursor-pointer touch-manipulation'
const tooltipClass =
    'absolute bottom-[calc(100%+6px)] z-50 hidden group-hover/btn:flex items-center gap-1.5 bg-[#1F1F1F] border border-[#282828] px-2.5 py-1 rounded-lg shadow-none whitespace-nowrap animate-in fade-in zoom-in-95 duration-150 pointer-events-none'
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
    onVoiceTranscript,
    onVoiceStateChange,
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
    compact = false,
}) => {
    // during a run the send button is off, but not in a session that takes new messages
    const sendBlocked = isLoading && !sendWhileLoading
    const navigate = useNavigate()
    const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false)
    const [plusMenuPosition, setPlusMenuPosition] = useState<'top' | 'bottom'>('bottom')
    /** the row whose list is open in the phone sheet */
    const [sheetItemId, setSheetItemId] = useState<string | null>(null)
    /** phones only: the Configuration sheet (Run on, Model). /plan sets Plan first */
    const [isConfigOpen, setIsConfigOpen] = useState(false)
    /** phones: the level of the Configuration sheet. the model list is the level under it */
    const [configLevel, setConfigLevel] = useState<'root' | 'models'>('root')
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
    })

    useEffect(() => {
        onVoiceStateChange?.(isListening)
    }, [isListening, onVoiceStateChange])

    // the /voice command starts and stops the microphone
    useEffect(() => {
        if (!isSupported || !isAuthenticated) return
        window.addEventListener(TOGGLE_VOICE_EVENT, toggleListening)
        return () => window.removeEventListener(TOGGLE_VOICE_EVENT, toggleListening)
    }, [isSupported, isAuthenticated, toggleListening])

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
        modelsLevel.reset()
        setIsConfigOpen(true)
    }
    /** Back in the model list: up to the keys, then up to Configuration */
    const backFromModels = () => {
        if (!modelsLevel.back()) setConfigLevel('root')
    }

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

    const buttonSize = compact ? 'w-[26px] h-[26px]' : 'w-8 h-8'
    const showStop = Boolean(isLoading && onStop && !hasInput)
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
                    'flex items-center justify-center rounded-full transition-all outline-none touch-manipulation',
                    buttonSize,
                    isListening
                        ? 'bg-white/10 text-white'
                        : 'text-[#8E8E8E] hover:bg-white/5 hover:text-white'
                )}
            >
                <Icons.Microphone className="w-[14px] h-[14px] stroke-[2.5px] relative z-10" />
            </button>
            <div className="absolute bottom-[calc(100%+6px)] right-0 z-50 hidden group-hover/btn:flex items-center gap-1.5 bg-[#1F1F1F] border border-[#282828] px-2.5 py-1 rounded-lg shadow-none whitespace-nowrap animate-in fade-in zoom-in-95 duration-150 pointer-events-none">
                <span className="text-[12px] font-medium text-[#EDEDEF]">
                    {isListening ? 'Stop listening' : 'Record voice prompt'}
                </span>
            </div>
        </div>
    )
    const stopButton = (
        <button
            type="button"
            aria-label="Stop"
            title="Stop"
            onClick={onStop}
            className={cn(
                'flex items-center justify-center rounded-full bg-[#2C2C2E] text-[#D6D5D4] hover:bg-[#3A3A3C] transition-colors duration-200 outline-none touch-manipulation',
                buttonSize
            )}
        >
            <span className="block w-2.5 h-2.5 rounded-[2px] bg-current" />
        </button>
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
                        ? 'bg-[#D6D5D4] text-black hover:bg-white'
                        : 'bg-[#2C2C2E] text-[#4A4A4A] cursor-not-allowed'
                )}
            >
                {sendBlocked ? (
                    <div className="w-4 h-4 border-2 border-neutral-500 border-t-neutral-800 rounded-full animate-spin" />
                ) : (
                    <Icons.ArrowRight
                        className={cn('stroke-[2px]', compact ? 'w-3.5 h-3.5' : 'w-4 h-4')}
                    />
                )}
            </button>
            <div className="absolute bottom-[calc(100%+6px)] right-0 z-50 hidden group-hover/submitbtn:flex items-center gap-1.5 bg-[#1F1F1F] border border-[#282828] px-2.5 py-1 rounded-lg shadow-none whitespace-nowrap animate-in fade-in zoom-in-95 duration-150 pointer-events-none">
                <span className="text-[12px] font-medium text-[#EDEDEF]">
                    {!hasInput
                        ? 'Prompt required'
                        : sendBlocked
                          ? 'Generating...'
                          : 'Enter to send'}
                </span>
            </div>
        </div>
    )

    return (
        <div
            className={cn(
                'flex items-center justify-between gap-2 mt-0 relative',
                compact ? 'px-1.5 pb-[7px]' : 'px-2.5 md:px-3 pb-3'
            )}
        >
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
                            onClick={(e) => {
                                if (!isPlusMenuOpen) {
                                    const rect = cssRect(e.currentTarget)
                                    const spaceBelow = viewportSize().height - rect.bottom
                                    // the room the menu needs under the button, from its rows
                                    const menuHeight = plusItems.length * 32 + 24
                                    if (spaceBelow < menuHeight && rect.top > spaceBelow) {
                                        setPlusMenuPosition('top')
                                    } else {
                                        setPlusMenuPosition('bottom')
                                    }
                                    setIsPlusMenuOpen(true)
                                } else {
                                    closePlusMenu()
                                }
                            }}
                            aria-label="Add"
                            aria-expanded={isPlusMenuOpen}
                            className={cn(
                                iconButtonClass,
                                compact && 'w-7 h-7',
                                'group/plus hover:bg-transparent'
                            )}
                        >
                            {/* the only filled button on the left. the circle is smaller than
                                the 32px tap area, so it does not weigh more than the icons */}
                            <span className={cn(circleClass, 'group-hover/plus:bg-white/10')}>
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
                                onClose={closePlusMenu}
                            />
                        )}
                    </div>

                    {/* the commands: types a slash and opens the slash menu, on every width */}
                    {onSlash && !(compact && isPhone) && (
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
                                    compact && 'w-7 h-7',
                                    !isPhone && 'group/slash hover:bg-transparent'
                                )}
                            >
                                {isPhone ? (
                                    // phones: the plain "/" in a box, like the other icons
                                    <SquareSlash className="w-4 h-4" />
                                ) : (
                                    // desktop: the same circle, size and line weight as +
                                    <span
                                        className={cn(circleClass, 'group-hover/slash:bg-white/10')}
                                    >
                                        <SlashGlyph className="w-4 h-4 stroke-[2.5px]" />
                                    </span>
                                )}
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
                    {isPhone && !compact && (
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
                    {!isPhone && (
                        <ModelControl {...modelProps} compact={compact} onOpenAuth={onOpenAuth} />
                    )}
                </div>
            </div>

            <div className="flex items-center gap-0.5 md:gap-1.5 shrink-0">
                {isPhone ? (
                    <PhoneModelText
                        {...modelProps}
                        onOpenAuth={onOpenAuth}
                        // the workspace box has no settings icon: the text opens Configuration
                        onOpenModels={() => openConfig(compact ? 'root' : 'models')}
                    />
                ) : (
                    !compact && <SourceSwitch {...modelProps} onOpenAuth={onOpenAuth} />
                )}
                {compact ? (
                    // PM5-C: one place for mic, stop and send. text in the box: send; an
                    // empty box while December works: stop; else the mic (kept while it listens)
                    isSupported && (isListening || (!hasInput && !showStop)) ? (
                        micButton
                    ) : showStop ? (
                        stopButton
                    ) : (
                        sendButton
                    )
                ) : (
                    <>
                        {isSupported && micButton}
                        {isLoading && onStop && stopButton}
                        {sendButton}
                    </>
                )}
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
                        <div className="flex flex-col pb-1 [&>*]:py-2.5 [&>*]:text-[14px]">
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
                            backFromModels()
                            return true
                        }}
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
                            <div className="flex flex-col pb-1 [&>*]:py-2.5 [&>*]:text-[14px]">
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

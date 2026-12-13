import {
    DEFAULT_REASONING_LEVEL,
    DEFAULT_WALLET_MODEL,
    REASONING_LABELS,
    WALLET_MODELS,
    WALLET_PROVIDER,
    walletModelLabel,
} from '@december/shared/reasoning'
import { Check, ChevronRight, KeyRound } from 'lucide-react'
import React from 'react'
import { useNavigate } from 'react-router-dom'

import { CascadeMenu, type CascadeItem } from './CascadeMenu'
import { ListSearch } from './PromptMenus'

import {
    levelsForModel,
    useModelSelection,
    type BillingSource,
    type ReasoningLevel,
} from '@/features/home/model-selection'
import { useByokList } from '@/features/profile/hooks/useByokData'
import { useBottomSheet } from '@/shared/components/ui/BottomSheet'
import { Icons } from '@/shared/components/ui/Icons'
import { cssRect, viewportSize } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

interface ModelControlProps {
    isAuthenticated?: boolean
    /** a Claude model on December credits, or the model of the user's own key */
    selectedModel?: string
    selectedProvider?: string
    selectedSource: BillingSource
    selectedLevel?: ReasoningLevel
    /** a Claude model on credits (source CREDITS), or a model of one of the user's keys */
    onSelectModel?: (model: string, provider?: string, source?: BillingSource) => void
    /** the switch to December credits */
    onSelectCredits?: () => void
    onSelectLevel?: (level: ReasoningLevel) => void
}

interface KeyGroup {
    provider: string
    name: string
    models: string[]
}

// lists longer than this get a search box
const SEARCH_FROM = 9

// no padding: the active pill touches the border. 28px segments keep the switch 30px tall
const groupClass = 'inline-flex items-center ml-1 rounded-full border border-white/5'
const tooltipClass =
    'absolute bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2 z-50 hidden group-hover/seg:flex bg-[#1F1F1F] border border-[#282828] px-2.5 py-1 rounded-lg whitespace-nowrap pointer-events-none text-[12px] font-medium text-[#EDEDEF]'
const rowClass =
    'flex items-center justify-between gap-3 px-3 py-1.5 rounded-xl text-left text-[12.5px] font-medium text-[#EDEDEF] hover:bg-[#252525] transition-colors outline-none w-full min-w-0 cursor-pointer'

const shortName = (model: string) => model.split('/').pop() || model

/** the picked model and its provider. credits with no model run the default Claude model */
const pickedModel = (props: ModelControlProps) =>
    props.selectedSource === 'OWN_KEY'
        ? { model: props.selectedModel || '', provider: props.selectedProvider || '' }
        : { model: props.selectedModel || DEFAULT_WALLET_MODEL, provider: WALLET_PROVIDER }

/** the name of the picked model: "Sonnet 5.5" on credits (no "Claude"), the model id on a key */
const modelName = (props: ModelControlProps) =>
    props.selectedSource === 'OWN_KEY'
        ? shortName(pickedModel(props).model)
        : walletModelLabel(pickedModel(props).model).replace(/^Claude /, '')

/** the levels of the picked model; none for a model with no reasoning control */
const useLevels = (props: ModelControlProps) => {
    const { model, provider } = pickedModel(props)
    return React.useMemo(() => levelsForModel(provider, model), [provider, model])
}

/** the model and its level, as the model button reads: "Sonnet 5.5 · Medium" */
const useModelText = (props: ModelControlProps) => {
    const levels = useLevels(props)
    const level = props.selectedLevel ?? DEFAULT_REASONING_LEVEL
    const name = modelName(props)
    return levels.includes(level) ? `${name} · ${REASONING_LABELS[level]}` : name
}

/** the workspace box: the model without its version, "Opus · High" (the menu has the rest) */
const shortModelText = (text: string, source: BillingSource) =>
    source === 'OWN_KEY' ? text : text.replace(/^(\S+) [\d.]+(?= ·|$)/, '$1')

/** the levels of the picked model, under its models in the model menu */
const LevelList: React.FC<ModelControlProps & { onPicked?: () => void }> = (props) => {
    const { selectedLevel = DEFAULT_REASONING_LEVEL, onSelectLevel, onPicked } = props
    const levels = useLevels(props)
    if (levels.length === 0) return null
    return (
        <div role="group" aria-label="Reasoning" className="flex flex-col">
            <div className="mx-2 my-1 border-t border-[#2A2928]" />
            <div className="px-3 pt-1 pb-0.5 text-[11.5px] font-medium text-[#8F8E8D]">
                Reasoning
            </div>
            {levels.map((level) => (
                <button
                    key={level}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selectedLevel === level}
                    onClick={() => {
                        onSelectLevel?.(level)
                        onPicked?.()
                    }}
                    className={rowClass}
                >
                    <span className="truncate">{REASONING_LABELS[level]}</span>
                    {selectedLevel === level && (
                        <Check className="w-3.5 h-3.5 text-white shrink-0" />
                    )}
                </button>
            ))}
        </div>
    )
}

/** the Claude models of December credits */
const WalletModelList: React.FC<ModelControlProps & { onPicked?: () => void }> = (props) => {
    const { onSelectModel, onPicked } = props
    const selectedModel = pickedModel(props).model
    return (
        <>
            {WALLET_MODELS.map((model) => (
                <button
                    key={model.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selectedModel === model.id}
                    onClick={() => {
                        onPicked?.()
                        onSelectModel?.(model.id, WALLET_PROVIDER, 'CREDITS')
                    }}
                    className={rowClass}
                >
                    <span className="truncate">{model.label}</span>
                    {selectedModel === model.id && (
                        <Check className="w-3.5 h-3.5 text-white shrink-0" />
                    )}
                </button>
            ))}
        </>
    )
}

/** the models of one saved key. a pick switches the run to that key */
const KeyModelList: React.FC<{
    group: KeyGroup
    selectedModel?: string
    isSelectedProvider: boolean
    onPick: (model: string) => void
}> = ({ group, selectedModel, isSelectedProvider, onPick }) => {
    const [query, setQuery] = React.useState('')
    const needle = query.trim().toLowerCase()
    const models = group.models.filter((model) => !needle || model.toLowerCase().includes(needle))

    return (
        <>
            {group.models.length >= SEARCH_FROM && (
                <ListSearch value={query} onChange={setQuery} label="Search models" />
            )}
            {models.length === 0 ? (
                <div className="px-3 py-2 text-center text-[12.5px] text-[#8F8E8D]">
                    No models found.
                </div>
            ) : (
                models.map((model) => (
                    <button
                        key={model}
                        type="button"
                        onClick={() => onPick(model)}
                        className={rowClass}
                    >
                        <span className="truncate">{model}</span>
                        {isSelectedProvider && selectedModel === model && (
                            <Check className="w-3.5 h-3.5 text-white shrink-0" />
                        )}
                    </button>
                ))
            )}
        </>
    )
}

/** the saved keys and the actions that move a run between credits and a key */
const useModelSource = (props: ModelControlProps) => {
    const { isAuthenticated, selectedSource, onSelectModel, onSelectCredits } = props
    const { data: byokData } = useByokList(Boolean(isAuthenticated))
    const lastOwnKey = useModelSelection((s) => s.lastOwnKey)

    const groups = React.useMemo<KeyGroup[]>(
        () =>
            (byokData?.credentials || []).map((credential) => ({
                provider: credential.provider,
                name:
                    byokData?.providers.find((p) => p.id === credential.provider)?.name ||
                    credential.provider,
                models: credential.models,
            })),
        [byokData]
    )
    const hasKeys = groups.length > 0
    const isOnKey = selectedSource === 'OWN_KEY' && hasKeys

    const switchToCredits = () => onSelectCredits?.()

    const switchToKey = () => {
        // the last model used on a key, when that key is still saved
        const remembered =
            lastOwnKey &&
            groups.find(
                (group) =>
                    group.provider === lastOwnKey.provider &&
                    group.models.includes(lastOwnKey.model)
            )
        if (remembered && lastOwnKey) {
            onSelectModel?.(lastOwnKey.model, lastOwnKey.provider, 'OWN_KEY')
            return
        }
        const first = byokData?.credentials[0]
        if (first) onSelectModel?.(first.defaultModel, first.provider, 'OWN_KEY')
    }

    return { groups, hasKeys, isOnKey, switchToCredits, switchToKey }
}

const segmentClass = (isActive: boolean) =>
    cn(
        'flex items-center justify-center w-8 h-7 rounded-full transition-colors outline-none cursor-pointer touch-manipulation',
        isActive ? 'bg-white/10 text-[#EDEDEF]' : 'text-[#8E8E8E] hover:text-[#EDEDEF]'
    )
/** a segment with a word in it: Credits | Your keys */
const wordSegmentClass = (isActive: boolean) =>
    cn(
        'px-2.5 h-7 rounded-full text-[12px] font-medium transition-colors outline-none cursor-pointer touch-manipulation',
        isActive ? 'bg-white/10 text-[#EDEDEF]' : 'text-[#8E8E8E] hover:text-[#EDEDEF]'
    )
const configRowClass =
    'flex items-center justify-between gap-3 px-3 rounded-xl font-medium text-[#EDEDEF] min-w-0'

/**
 * The switch between December credits and your own keys. With no key saved, the key
 * side opens the keys page.
 * - `icons` (desktop): it sits left of the mic.
 * - `words` (phones): it is the "Run on" row of Configuration.
 */
export const SourceSwitch: React.FC<
    ModelControlProps & { onOpenAuth?: () => void; variant?: 'icons' | 'words' }
> = (props) => {
    const { isAuthenticated, onOpenAuth, variant = 'icons' } = props
    const navigate = useNavigate()
    // inside a sheet, the keys page opens after the sheet has closed
    const { closeThen } = useBottomSheet()
    const { hasKeys, isOnKey, switchToCredits, switchToKey } = useModelSource(props)

    const pickCredits = () => {
        if (isOnKey) switchToCredits()
    }
    const pickKey = () => {
        if (!isAuthenticated) {
            onOpenAuth?.()
            return
        }
        if (!hasKeys) {
            closeThen(() => navigate('/settings/models'))
            return
        }
        if (!isOnKey) switchToKey()
    }

    if (variant === 'words') {
        return (
            <div
                role="radiogroup"
                aria-label="Model source"
                className={cn(groupClass, 'ml-0 shrink-0')}
            >
                <button
                    type="button"
                    role="radio"
                    aria-checked={!isOnKey}
                    aria-label="December credits"
                    onClick={pickCredits}
                    className={wordSegmentClass(!isOnKey)}
                >
                    Credits
                </button>
                <button
                    type="button"
                    role="radio"
                    aria-checked={isOnKey}
                    onClick={pickKey}
                    className={wordSegmentClass(isOnKey)}
                >
                    Your keys
                </button>
            </div>
        )
    }

    return (
        <div
            role="radiogroup"
            aria-label="Model source"
            className="inline-flex items-center rounded-full border border-white/5"
        >
            <div className="relative group/seg">
                <button
                    type="button"
                    role="radio"
                    aria-checked={!isOnKey}
                    aria-label="December credits"
                    onClick={pickCredits}
                    className={segmentClass(!isOnKey)}
                >
                    <Icons.DecemberLogo className="w-3.5 h-3.5" strokeWidth={1} />
                </button>
                <span className={tooltipClass}>December credits</span>
            </div>
            <div className="relative group/seg">
                <button
                    type="button"
                    role="radio"
                    aria-checked={isOnKey}
                    aria-label="Your keys"
                    onClick={pickKey}
                    className={segmentClass(isOnKey)}
                >
                    <KeyRound className="w-3 h-3" />
                </button>
                <span className={tooltipClass}>{hasKeys ? 'Your keys' : 'Add a key'}</span>
            </div>
        </div>
    )
}

/** credits or your keys as the first Configuration row, for phones */
export const SourceConfigRow: React.FC<ModelControlProps & { onOpenAuth?: () => void }> = (
    props
) => (
    <div className={configRowClass}>
        <span>Run on</span>
        <SourceSwitch {...props} variant="words" />
    </div>
)

/**
 * The Model row of Configuration, for phones. It reads the model and its level, and opens
 * the model list (the levels under the models), the level under Configuration in the same
 * sheet.
 */
export const ModelConfigRow: React.FC<ModelControlProps & { onOpen: () => void }> = (props) => {
    const { onOpen } = props
    const text = useModelText(props)

    return (
        <button
            type="button"
            onClick={onOpen}
            className={cn(
                configRowClass,
                'w-full text-left outline-none cursor-pointer active:bg-[#242424]'
            )}
        >
            <span>Model</span>
            <span className="flex items-center gap-1.5 min-w-0 text-[12.5px] font-normal text-[#8F8E8D]">
                <span className="truncate max-w-[180px]">{text}</span>
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
            </span>
        </button>
    )
}

/**
 * Phones: the text left of the mic. It reads the model name and opens the model list
 * with the levels under it, the level under Configuration: Back goes up to the credits /
 * keys switch.
 */
export const PhoneModelText: React.FC<
    ModelControlProps & {
        onOpenAuth?: () => void
        onOpenModels: () => void
    }
> = (props) => {
    const { isAuthenticated, onOpenAuth, onOpenModels } = props
    const text = modelName(props)

    return (
        <button
            type="button"
            aria-label="Select Model"
            onClick={() => {
                if (!isAuthenticated && onOpenAuth) {
                    onOpenAuth()
                    return
                }
                onOpenModels()
            }}
            className="flex items-center gap-1 h-8 px-2 rounded-full text-[12px] font-medium text-[#8E8E8E] active:bg-white/5 transition-colors outline-none cursor-pointer touch-manipulation min-w-0"
        >
            <span className="truncate max-w-[120px]">{text}</span>
            <Icons.ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
        </button>
    )
}

const ManageKeysRow: React.FC<{ onPick: () => void }> = ({ onPick }) => (
    <button
        type="button"
        onClick={onPick}
        className="px-3 py-1.5 rounded-xl text-left text-[12.5px] font-medium text-[#8F8E8D] hover:text-[#D6D5D4] hover:bg-[#252525] transition-colors outline-none w-full cursor-pointer"
    >
        Manage keys
    </button>
)

/**
 * The rows of the phone model list: the Claude models on credits; on a key its models
 * (with more than one key, the keys come first). The levels of the model come after.
 */
const PhoneModelsList: React.FC<
    ModelControlProps & {
        groups: KeyGroup[]
        /** the key whose models show. null for the list of keys */
        provider: string | null
        onProvider: (provider: string) => void
        onPicked: () => void
    }
> = (props) => {
    const { selectedModel, selectedProvider, onSelectModel, groups, provider } = props
    const { onProvider, onPicked } = props
    const navigate = useNavigate()
    // the keys page opens after the sheet has closed
    const { closeThen } = useBottomSheet()
    const { isOnKey } = useModelSource(props)
    const openGroup =
        groups.length === 1 ? groups[0] : groups.find((group) => group.provider === provider)
    const rows = 'flex flex-col pb-1 [&_button]:py-2.5 [&_button]:text-[14px]'

    if (!isOnKey) {
        return (
            <div className={rows}>
                <WalletModelList {...props} />
                <LevelList {...props} />
            </div>
        )
    }

    return (
        <div className={rows}>
            {openGroup ? (
                <KeyModelList
                    group={openGroup}
                    selectedModel={selectedModel}
                    isSelectedProvider={selectedProvider === openGroup.provider}
                    onPick={(model) => {
                        onPicked()
                        onSelectModel?.(model, openGroup.provider, 'OWN_KEY')
                    }}
                />
            ) : (
                groups.map((group) => (
                    <button
                        key={group.provider}
                        type="button"
                        onClick={() => onProvider(group.provider)}
                        className={rowClass}
                    >
                        <span className="truncate">{group.name}</span>
                        <span className="shrink-0 text-[12px] font-normal text-[#8F8E8D]">
                            {group.models.length} {group.models.length === 1 ? 'model' : 'models'}
                        </span>
                    </button>
                ))
            )}
            {openGroup && <LevelList {...props} />}
            <ManageKeysRow onPick={() => closeThen(() => navigate('/settings/models'))} />
        </div>
    )
}

/**
 * Phones: the model list as a level of the Configuration sheet, with the levels of the
 * model under it. On credits it lists the Claude models. On a key with more than one key
 * the keys come first, and a key opens its models. `onPicked` runs when a model is picked.
 */
export const useModelsLevel = (props: ModelControlProps, onPicked: () => void) => {
    const { groups, isOnKey } = useModelSource(props)
    const [provider, setProvider] = React.useState<string | null>(null)
    // the key that is open, when the list has a step for the keys
    const openGroup =
        isOnKey && groups.length > 1
            ? groups.find((group) => group.provider === provider)
            : undefined

    return {
        title: openGroup ? openGroup.name : 'Model',
        /** up one step inside the list. false when the list is at its first step */
        back: () => {
            if (!openGroup) return false
            setProvider(null)
            return true
        },
        /** the first step again, for the next time the list opens */
        reset: () => setProvider(null),
        content: (
            <PhoneModelsList
                {...props}
                groups={groups}
                provider={openGroup ? provider : null}
                onProvider={setProvider}
                onPicked={onPicked}
            />
        ),
    }
}

/**
 * The model button of the prompt box on desktop. It reads the model and its level. On
 * December credits its menu lists the Claude models; on your keys it lists your keys,
 * and the models of a key open beside it. The levels of the model come after the models.
 * The credits / keys switch is `SourceSwitch`, next to the mic. Phones use
 * `PhoneModelText` and the Configuration sheet in its place.
 */
export const ModelControl: React.FC<
    ModelControlProps & {
        /**
         * the workspace box (PM3-B, PM6-B): plain short text with no pill edge, and
         * Credits | Your keys at the top of the menu in place of the footer switch
         */
        compact?: boolean
        onOpenAuth?: () => void
    }
> = (props) => {
    const { selectedModel, selectedProvider, onSelectModel, compact = false, onOpenAuth } = props
    const navigate = useNavigate()
    const { groups, isOnKey } = useModelSource(props)
    const fullText = useModelText(props)
    const text = compact ? shortModelText(fullText, props.selectedSource) : fullText
    const [isMenuOpen, setIsMenuOpen] = React.useState(false)
    const [menuPlacement, setMenuPlacement] = React.useState<'top' | 'bottom'>('bottom')
    const menuRef = React.useRef<HTMLDivElement>(null)

    const closeMenu = React.useCallback(() => setIsMenuOpen(false), [])

    React.useEffect(() => {
        if (!isMenuOpen) return
        const onMouseDown = (event: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) closeMenu()
        }
        document.addEventListener('mousedown', onMouseDown)
        return () => document.removeEventListener('mousedown', onMouseDown)
    }, [isMenuOpen, closeMenu])

    const modelList = (group: KeyGroup) => (
        <KeyModelList
            group={group}
            selectedModel={selectedModel}
            isSelectedProvider={selectedProvider === group.provider}
            onPick={(model) => {
                closeMenu()
                onSelectModel?.(model, group.provider, 'OWN_KEY')
            }}
        />
    )
    const manageKeys = (
        <ManageKeysRow
            onPick={() => {
                closeMenu()
                navigate('/settings/models')
            }}
        />
    )
    const levels = <LevelList {...props} onPicked={closeMenu} />
    // the workspace box has no footer switch: Credits | Your keys opens the menu
    const sourceHeader = compact ? (
        <div className="px-1 pt-0.5 pb-1.5">
            <SourceSwitch {...props} onOpenAuth={onOpenAuth} variant="words" />
        </div>
    ) : null
    const providerItems: CascadeItem[] = groups.map((group) => ({
        id: group.provider,
        label: group.name,
        hint: `${group.models.length} ${group.models.length === 1 ? 'model' : 'models'}`,
        side: modelList(group),
    }))

    return (
        <div className="relative ml-1 min-w-0" ref={menuRef}>
            <button
                type="button"
                aria-label="Select Model"
                aria-expanded={isMenuOpen}
                onClick={(event) => {
                    if (!isMenuOpen) {
                        const rect = cssRect(event.currentTarget)
                        const spaceBelow = viewportSize().height - rect.bottom
                        setMenuPlacement(
                            spaceBelow < 250 && rect.top > spaceBelow ? 'top' : 'bottom'
                        )
                    }
                    setIsMenuOpen(!isMenuOpen)
                }}
                className={cn(
                    'flex items-center gap-1.5 py-1 rounded-full text-[12px] font-medium text-[#8E8E8E] hover:text-[#EDEDEF] transition-all outline-none cursor-pointer touch-manipulation min-w-0 max-w-full',
                    compact ? 'px-1.5' : 'px-2.5 hover:bg-white/5 border border-white/5'
                )}
            >
                <span className="truncate max-w-[180px]">{text}</span>
                <Icons.ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
            </button>

            {isMenuOpen &&
                (!isOnKey || groups.length === 1 ? (
                    // credits, or one key: the models open at once, with no provider step
                    <div
                        role="menu"
                        aria-label="Models"
                        className={cn(
                            'absolute left-0 z-50 w-[230px] max-w-[calc(100vw-32px)] max-h-[320px] overflow-y-auto no-scrollbar bg-[#1E1E1E] border border-[#2A2928] rounded-2xl p-1 shadow-lg shadow-black/40 flex flex-col animate-in fade-in zoom-in-95 duration-150',
                            menuPlacement === 'top'
                                ? 'bottom-[calc(100%+8px)]'
                                : 'top-[calc(100%+8px)]'
                        )}
                    >
                        {sourceHeader}
                        {isOnKey ? (
                            modelList(groups[0])
                        ) : (
                            <WalletModelList {...props} onPicked={closeMenu} />
                        )}
                        {levels}
                        {isOnKey && manageKeys}
                    </div>
                ) : (
                    <CascadeMenu
                        items={providerItems}
                        ariaLabel="Your keys"
                        placement={menuPlacement}
                        onClose={closeMenu}
                        header={sourceHeader}
                        footer={
                            <>
                                {levels}
                                {manageKeys}
                            </>
                        }
                    />
                ))}
        </div>
    )
}

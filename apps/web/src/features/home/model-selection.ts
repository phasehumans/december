import {
    DEFAULT_REASONING_LEVEL,
    DEFAULT_WALLET_MODEL,
    fitReasoningLevel,
    reasoningLevelsFor,
    resolveWalletModel,
    WALLET_PROVIDER,
    type PickableReasoningLevel,
} from '@december/shared/reasoning'
import { create } from 'zustand'

/** how a cloud run pays for model tokens: december credits, or the user's own key */
export type BillingSource = 'CREDITS' | 'OWN_KEY'

/** how much the picked model reasons: Low to Max, as far as the model goes */
export type ReasoningLevel = PickableReasoningLevel

/** December credits on the default Claude model */
export const DEFAULT_SELECTION = {
    model: DEFAULT_WALLET_MODEL,
    provider: WALLET_PROVIDER as string,
    source: 'CREDITS' as BillingSource,
}

interface ModelChoice {
    model: string
    provider: string
    source: BillingSource
}

interface ModelSelectionState extends ModelChoice {
    level: ReasoningLevel
    /** true once the user picked a model; a saved default never overrides that */
    userChosen: boolean
    /** the last model used on a key, so the switch back from credits restores it */
    lastOwnKey: { model: string; provider: string } | null
    /** the last Claude model used on credits, so the switch back from a key restores it */
    lastWalletModel: string
    /** the levels the saved keys state for their models, by `provider:model` */
    keyLevels: Record<string, ReasoningLevel[]>
    setKeyLevels: (levels: Record<string, ReasoningLevel[]>) => void
    select: (selection: ModelChoice) => void
    setLevel: (level: ReasoningLevel) => void
    applyDefault: (selection: ModelChoice) => void
    reset: () => void
}

/** the key of a model of a saved key in `keyLevels` */
export const keyLevelsKey = (provider: string, model: string) => `${provider}:${model}`

/**
 * The levels of a model; none for a model with no reasoning control. The levels a saved
 * key states for the model win over the levels of its family.
 */
export const levelsForModel = (
    provider: string,
    model: string,
    stated?: readonly ReasoningLevel[]
) => (model ? reasoningLevelsFor({ provider, model, levels: stated }) : [])

/**
 * A pick, as the state it leaves. Credits keep a Claude model (another model, or none,
 * takes the last one used on credits). A key remembers its model for the switch back.
 * The level moves to the nearest one the new model has.
 */
const toChoice = (selection: ModelChoice, state: ModelSelectionState) => {
    const choice =
        selection.source === 'OWN_KEY'
            ? {
                  ...selection,
                  lastOwnKey: { model: selection.model, provider: selection.provider },
              }
            : (() => {
                  const model =
                      (selection.model && resolveWalletModel(selection.model)) ||
                      state.lastWalletModel
                  return {
                      model,
                      provider: WALLET_PROVIDER as string,
                      source: 'CREDITS' as BillingSource,
                      lastWalletModel: model,
                  }
              })()
    const levels = levelsForModel(
        choice.provider,
        choice.model,
        choice.source === 'OWN_KEY'
            ? state.keyLevels[keyLevelsKey(choice.provider, choice.model)]
            : undefined
    )
    return {
        ...choice,
        level: levels.length > 0 ? fitReasoningLevel(levels, state.level) : state.level,
    }
}

const START = {
    ...DEFAULT_SELECTION,
    level: DEFAULT_REASONING_LEVEL,
    userChosen: false,
    lastOwnKey: null,
    lastWalletModel: DEFAULT_WALLET_MODEL,
    keyLevels: {} as Record<string, ReasoningLevel[]>,
}

/**
 * The payment source, the model and the reasoning level picked in any prompt box. The
 * home prompt and the in-session prompt both read and write it, and every prompt sent
 * over the socket uses it, so the choice carries from the home page into the session.
 */
export const useModelSelection = create<ModelSelectionState>()((set) => ({
    ...START,
    select: (selection) => set((state) => ({ ...toChoice(selection, state), userChosen: true })),
    setLevel: (level) => set({ level }),
    setKeyLevels: (keyLevels) => set({ keyLevels }),
    applyDefault: (selection) =>
        set((state) => (state.userChosen ? state : { ...state, ...toChoice(selection, state) })),
    // the levels of the saved keys are not a choice of the user: a reset keeps them
    reset: () => set((state) => ({ ...START, keyLevels: state.keyLevels })),
}))

export const getModelSelection = () => {
    const { model, provider, source, level } = useModelSelection.getState()
    return { model, provider, source, level }
}

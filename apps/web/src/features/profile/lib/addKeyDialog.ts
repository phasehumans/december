import { create } from 'zustand'

/**
 * The Add key dialog, opened from anywhere in the app (K1-A): the Credits | Key switch with no
 * key saved, and the error cards of a missing or refused key (K3-B). One copy of the dialog is
 * mounted; it reads this store.
 */
interface AddKeyDialogState {
    open: boolean
    /** the provider to start at (the key step); null starts at the provider list */
    provider: string | null
    /** true: "Replace <provider> key" for a key that is saved but refused */
    replacing: boolean
    /** true: once the key saves, the prompt box moves to it and picks its first model (K2-A) */
    switchOnSave: boolean
    show: (options?: {
        provider?: string | null
        replacing?: boolean
        switchOnSave?: boolean
    }) => void
    close: () => void
}

export const useAddKeyDialog = create<AddKeyDialogState>()((set) => ({
    open: false,
    provider: null,
    replacing: false,
    switchOnSave: true,
    show: (options = {}) =>
        set({
            open: true,
            provider: options.provider ?? null,
            replacing: options.replacing ?? false,
            switchOnSave: options.switchOnSave ?? true,
        }),
    close: () => set({ open: false }),
}))

import type { ByokCredential } from '@/features/profile/api/byok'

import { useModelSelection } from '@/features/home/model-selection'
import { useAddKeyDialog } from '@/features/profile/lib/addKeyDialog'

/** the saved key to move to: the one used last, else the first with a model */
export const pickSavedKey = (credentials: ByokCredential[]): ByokCredential | undefined => {
    const usable = credentials.filter((c) => c.defaultModel || c.models[0])
    const used = usable
        .filter((c) => c.lastUsedAt)
        .sort((a, b) => (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? ''))
    return used[0] ?? usable[0]
}

/**
 * "Use your own key" on the out of credits card and the chat's card: the prompt box moves
 * to the saved key used last. With no saved key, Add key opens, and the box moves to the
 * new key once it saves (K2-A).
 */
export const moveToOwnKey = (credentials: ByokCredential[]) => {
    const saved = pickSavedKey(credentials)
    if (saved) {
        useModelSelection.getState().select({
            model: saved.defaultModel || saved.models[0],
            provider: saved.provider,
            source: 'OWN_KEY',
        })
        return
    }
    useAddKeyDialog.getState().show({})
}

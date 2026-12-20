import { useAppStore } from '@/app/store'
import { readIsPhone } from '@/shared/lib/useIsPhone'

/** the most a corner card's history entry may take to go, before Super Crew opens anyway */
const CARD_GONE_MS = 300

/**
 * opens Super Crew over the page you are on: the menu sheet's Super Crew level on phones, the
 * Super Crew modal on desktop. the corner card closes first, since it leads to the same place: its
 * back-button entry goes on close, and Super Crew opens after that, so its own entry is not the
 * one taken away
 */
export const openSuperCrew = () => {
    const open = () => {
        const store = useAppStore.getState()
        if (readIsPhone()) store.openMobileSheet('supercrew')
        else store.setIsSuperCrewModalOpen(true)
    }
    const store = useAppStore.getState()
    if (!store.isSuperCrewOpen || typeof window === 'undefined') {
        open()
        return
    }
    let done = false
    const once = () => {
        if (done) return
        done = true
        window.removeEventListener('popstate', once)
        open()
    }
    window.addEventListener('popstate', once)
    window.setTimeout(once, CARD_GONE_MS)
    store.setIsSuperCrewOpen(false)
}

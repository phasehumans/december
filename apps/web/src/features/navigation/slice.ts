import { StateCreator } from 'zustand'

import { ViewState } from '@/app/types'

export type MobileSheetStart = 'menu' | 'inbox' | 'settings' | 'supercrew' | 'install'

export interface NavigationSlice {
    view: ViewState
    isMobileSidebarOpen: boolean
    /** the Super Crew corner card */
    isSuperCrewOpen: boolean
    /** the Super Crew intro over the current page (desktop; phones use the menu sheet) */
    isSuperCrewModalOpen: boolean
    /** height of the card in the bottom right (announcement or Super Crew); the inbox toast sits above it */
    cornerCardHeight: number
    /**
     * which level the phone menu sheet opens on: the menu, settings, the inbox, Super Crew or
     * the install steps
     */
    mobileSheetStart: MobileSheetStart
    importState: {
        status: 'idle' | 'loading' | 'failed' | 'ready'
        message?: string | null
    }
    projectType: 'generated' | 'github' | 'zip'
    setView: (view: ViewState) => void
    setIsMobileSidebarOpen: (isOpen: boolean) => void
    setIsSuperCrewOpen: (isOpen: boolean) => void
    setIsSuperCrewModalOpen: (isOpen: boolean) => void
    setCornerCardHeight: (height: number) => void
    openMobileSheet: (start: MobileSheetStart) => void
    setImportState: (state: NavigationSlice['importState']) => void
    setProjectType: (type: NavigationSlice['projectType']) => void
}

export const createNavigationSlice: StateCreator<NavigationSlice> = (set) => ({
    view: 'chat', // default view, though it might be overridden by router
    isMobileSidebarOpen: false,
    isSuperCrewOpen: false,
    isSuperCrewModalOpen: false,
    cornerCardHeight: 0,
    mobileSheetStart: 'menu',
    importState: { status: 'idle', message: null },
    projectType: 'generated',
    setView: (view) => set({ view }),
    setIsMobileSidebarOpen: (isMobileSidebarOpen) => set({ isMobileSidebarOpen }),
    setIsSuperCrewOpen: (isSuperCrewOpen) => set({ isSuperCrewOpen }),
    setIsSuperCrewModalOpen: (isSuperCrewModalOpen) => set({ isSuperCrewModalOpen }),
    setCornerCardHeight: (cornerCardHeight) => set({ cornerCardHeight }),
    openMobileSheet: (mobileSheetStart) => set({ mobileSheetStart, isMobileSidebarOpen: true }),
    setImportState: (importState) => set({ importState }),
    setProjectType: (projectType) => set({ projectType }),
})

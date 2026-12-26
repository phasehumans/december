import React from 'react'

/**
 * X1: the focus of a dialog.
 *
 * When the dialog opens, the focus goes into it: to the field that asked for it (autoFocus),
 * or to the main button, so Enter does what the dialog asks. Tab and Shift Tab stay inside
 * the dialog. When it closes, the focus goes back to the button that opened it.
 */

const TAB_STOPS = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(',')

/** what Tab can reach inside `root`, in the order of the page */
export const tabStops = (root: HTMLElement): HTMLElement[] => {
    const all = Array.from(root.querySelectorAll<HTMLElement>(TAB_STOPS)).filter(
        (element) => !element.closest('[inert]')
    )
    // a part that is not drawn (display: none) takes no focus. a page that cannot measure
    // (a test) keeps them all
    const drawn = all.filter((element) => element.getClientRects().length > 0)
    return drawn.length > 0 ? drawn : all
}

/** where the focus starts: the element that asks for it, the main button, the first stop */
const firstFocus = (root: HTMLElement): HTMLElement =>
    root.querySelector<HTMLElement>('[data-autofocus]') ??
    root.querySelector<HTMLElement>('button[type="submit"]:not([disabled])') ??
    tabStops(root).find((element) => element.getAttribute('aria-label') !== 'Close') ??
    root

/** the open dialogs, the last one on top. only the top one keeps Tab inside */
const openDialogs: HTMLElement[] = []

/**
 * put the returned ref on the dialog element (it needs tabIndex -1, for a dialog with
 * nothing to focus). `isActive`: the dialog is in the page
 */
export const useDialogFocus = <T extends HTMLElement = HTMLDivElement>(isActive: boolean) => {
    const dialogRef = React.useRef<T | null>(null)
    const openerRef = React.useRef<HTMLElement | null>(null)
    const wasActiveRef = React.useRef(false)

    // the element that has the focus as the dialog opens. read while React renders: a field
    // with autoFocus takes the focus before any effect of the dialog runs
    if (isActive && !wasActiveRef.current && typeof document !== 'undefined') {
        const active = document.activeElement
        openerRef.current =
            active instanceof HTMLElement && active !== document.body ? active : null
    }
    wasActiveRef.current = isActive

    React.useEffect(() => {
        if (!isActive) return undefined
        const root = dialogRef.current
        if (!root) return undefined
        openDialogs.push(root)

        // a field with autoFocus has the focus already, and keeps it
        if (!root.contains(document.activeElement)) firstFocus(root).focus({ preventScroll: true })

        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Tab' || event.defaultPrevented) return
            if (openDialogs[openDialogs.length - 1] !== root) return
            const active = document.activeElement as HTMLElement | null
            // a sheet or a search that is open over this dialog keeps its own Tab
            const otherDialog = active?.closest('[role="dialog"]')
            if (otherDialog && otherDialog !== root && !root.contains(otherDialog)) return
            const stops = tabStops(root)
            const first = stops[0]
            const last = stops[stops.length - 1]
            if (!first || !last) {
                event.preventDefault()
                root.focus({ preventScroll: true })
                return
            }
            if (!active || !root.contains(active)) {
                event.preventDefault()
                ;(event.shiftKey ? last : first).focus({ preventScroll: true })
                return
            }
            if (event.shiftKey && (active === first || active === root)) {
                event.preventDefault()
                last.focus({ preventScroll: true })
            } else if (!event.shiftKey && active === last) {
                event.preventDefault()
                first.focus({ preventScroll: true })
            }
        }
        document.addEventListener('keydown', onKey)

        return () => {
            document.removeEventListener('keydown', onKey)
            const index = openDialogs.indexOf(root)
            if (index !== -1) openDialogs.splice(index, 1)
            const opener = openerRef.current
            openerRef.current = null
            // back to the button that opened the dialog, when nothing else took the focus
            // (a dialog that opens another one, a page that changed)
            const active = document.activeElement
            const isFocusFree =
                !active || active === document.body || !active.isConnected || root.contains(active)
            if (opener && opener.isConnected && isFocusFree) opener.focus({ preventScroll: true })
        }
    }, [isActive])

    return dialogRef
}

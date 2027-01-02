import { useLayoutEffect, useRef } from 'react'

/** from the top of the text to the top of a menu under its first line */
const MENU_BELOW_TEXT_PX = 36

const isCut = (element: HTMLElement) => element.scrollWidth > element.clientWidth + 1

/**
 * The chips of the Home prompt box sit on a row of their own, and the text is always below
 * them. This keeps two things right when that row changes its size:
 * - a repository name with no room drops its owner ("acme/web" shows as "web") when that puts
 *   the repository and its branch on one line, or stops the name from being cut
 * - the menus of the box ("@", "/") open below the text, and not over it
 */
export const usePromptChipsRow = (data: {
    textareaRef: React.RefObject<HTMLTextAreaElement | null>
    hasChips: boolean
    /** the texts of the repository and branch chips */
    repo: string
    branch: string
}) => {
    const { textareaRef, hasChips, repo, branch } = data
    const rowRef = useRef<HTMLDivElement>(null)

    useLayoutEffect(() => {
        const row = rowRef.current
        const box = textareaRef.current?.closest<HTMLElement>('[data-prompt-box]')
        if (!row || !box) return

        const fit = () => {
            row.removeAttribute('data-short-repo')
            const name = row.querySelector<HTMLElement>('[data-repo-name]')
            const branchChip = row.querySelector<HTMLElement>('[data-branch-chip]')
            const repoChip = name?.parentElement
            if (name && repoChip) {
                const isWrapped = () =>
                    Boolean(branchChip) && branchChip!.offsetTop > repoChip.offsetTop
                const wasCut = isCut(name)
                if (wasCut || isWrapped()) {
                    row.setAttribute('data-short-repo', '')
                    // the short name does not help: the full one says more
                    if (!wasCut && isWrapped()) row.removeAttribute('data-short-repo')
                }
            }
            const top = (textareaRef.current?.offsetTop ?? 0) + MENU_BELOW_TEXT_PX
            box.style.setProperty('--prompt-menu-top', `${top}px`)
        }
        fit()
        const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit)
        observer?.observe(row)
        return () => {
            observer?.disconnect()
            box.style.removeProperty('--prompt-menu-top')
        }
    }, [textareaRef, hasChips, repo, branch])

    return rowRef
}

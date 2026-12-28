// Moves the window in a picture of "From a task to a merged pull request" (HowItWorksMock.astro) as
// December's own screens move: rows come when their work starts, a live row is blue until it is done,
// the reply and the output of a command come in parts.
//
// The HTML has the complete picture. While the work plays, the window has `data-playing` and these
// attributes say what is on the screen at each second:
//   data-at, data-until        when a part comes, and when it goes
//   data-live                  a part that is only there while the work plays
//   data-busy-from, -until     when a dot or a prompt sign is live
//   data-fold-at               when an open group closes
//   data-scroll-at             when the page scrolls to the part with data-scroll-to
//   data-star, data-elapsed    the breathing star and the time of the live line
// The CSS for them is in HowItWorksMock.astro.

export interface StepWindow {
    /** shows one moment of the work */
    show: (seconds: number) => void
}

// the live line of the web app: apps/web/src/features/chat/lib/activity.ts
const STAR_FRAMES = ['·', '∙', '∗', '✱', '✲', '✱', '∗', '∙']
const STAR_FRAME_MS = 130
const SHOW_TIME_AFTER_S = 3

export const createStepWindow = (root: HTMLElement, end: number): StepWindow => {
    const all = (selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector))
    const time = (value: string | undefined, other: number) =>
        value === undefined ? other : Number(value)

    const parts = all('[data-at], [data-until]').map((el) => ({
        el,
        from: time(el.dataset.at, 0),
        until: time(el.dataset.until, Infinity),
    }))
    const busy = all('[data-busy-until]').map((el) => ({
        el,
        from: time(el.dataset.busyFrom, 0),
        until: time(el.dataset.busyUntil, 0),
    }))
    const folds = all('[data-fold-at]').map((el) => ({ el, at: time(el.dataset.foldAt, 0) }))
    const page = root.querySelector<HTMLElement>('[data-scroll-at]')
    const scrollAt = time(page?.dataset.scrollAt, Infinity)
    const scrollTo = page?.querySelector<HTMLElement>('[data-scroll-to]')
    const stars = all('[data-star]')
    const clocks = all('[data-elapsed]')
    let scrolled = false

    const write = (el: HTMLElement, text: string) => {
        if (el.textContent !== text) el.textContent = text
    }

    const show = (seconds: number) => {
        if (seconds >= end) {
            if (!('playing' in root.dataset)) return
            // the complete picture, as it is in the HTML
            delete root.dataset.playing
            if (page) page.style.transform = ''
            return
        }
        root.dataset.playing = ''
        parts.forEach(({ el, from, until }) =>
            el.toggleAttribute('data-off', seconds < from || seconds >= until)
        )
        busy.forEach(({ el, from, until }) =>
            el.toggleAttribute('data-busy', seconds >= from && seconds < until)
        )
        folds.forEach(({ el, at }) => el.toggleAttribute('data-folded', seconds >= at))
        if (page && scrollTo && !scrolled && seconds >= scrollAt) {
            scrolled = true
            page.style.transform = `translateY(${-scrollTo.offsetTop}px)`
        }
        const star = STAR_FRAMES[Math.floor((seconds * 1000) / STAR_FRAME_MS) % STAR_FRAMES.length]
        stars.forEach((el) => write(el, star))
        const elapsed = seconds < SHOW_TIME_AFTER_S ? '' : `${Math.floor(seconds)}s`
        clocks.forEach((el) => write(el, elapsed))
    }

    return { show }
}

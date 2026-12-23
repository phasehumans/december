import { useQuery } from '@tanstack/react-query'
import React from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'

import { announcementsAPI } from '../api/announcements'
import { useCornerCardHeight } from '../hooks/useCornerCardHeight'
import { usePictureUrl } from '../hooks/usePictureUrl'
import {
    ANNOUNCEMENT_DELAY_MS,
    COPIED_CLOSE_MS,
    isCliInstallAction,
    isInAppLink,
    shouldOpenAnnouncement,
} from '../lib/rules'

import { AnnouncementCard } from './AnnouncementCard'

import { useAppStore } from '@/app/store'
import { CLI_INSTALL_COMMAND } from '@/shared/lib/cliInstallCommand'
import { useIsPhone } from '@/shared/lib/useIsPhone'

export const ANNOUNCEMENT_QUERY_KEY = ['announcements', 'next'] as const

const report = (action: string) => (error: unknown) => {
    // the card still behaves; the server only misses one count
    console.warn(`[announcement] ${action} failed`, error)
}

/**
 * The card in the bottom right of Home (review WBiqZmf1ixYrCt65iYkXzM): one at a time, 3 s after
 * Home loads, never on phones. "Not now" or the button ends it for good; the next one waits for
 * the next visit to Home. Super Crew is announcement 1 and opens its own card.
 */
export const AnnouncementHost: React.FC<{ isHome: boolean }> = ({ isHome }) => {
    const isAuthenticated = useAppStore((s) => s.isAuthenticated)
    const isSuperCrewOpen = useAppStore((s) => s.isSuperCrewOpen)
    const setIsSuperCrewOpen = useAppStore((s) => s.setIsSuperCrewOpen)
    const isPhone = useIsPhone()
    const navigate = useNavigate()

    // fetched again on each visit to Home (the query is stale at once and only runs on Home)
    const enabled = isAuthenticated && isHome && !isPhone
    const { data } = useQuery({
        queryKey: ANNOUNCEMENT_QUERY_KEY,
        queryFn: announcementsAPI.getNext,
        enabled,
        staleTime: 0,
        refetchOnWindowFocus: false,
        retry: false,
    })
    const next = enabled ? (data?.announcement ?? null) : null

    // ids ended in this page load never open again, even before the server answers
    const doneRef = React.useRef(new Set<string>())
    const [openId, setOpenId] = React.useState<string | null>(null)
    // the CLI card: the command is on the clipboard, the card shows "Copied" and then closes
    const [isCopied, setIsCopied] = React.useState(false)

    const picturePath =
        next?.kind === 'standard' && next.pictureVersion
            ? `/announcements/${next.id}/picture?v=${encodeURIComponent(next.pictureVersion)}`
            : null
    const pictureUrl = usePictureUrl(picturePath)

    const canOpen =
        !!next &&
        shouldOpenAnnouncement({
            isAuthenticated,
            isHome,
            isPhone,
            isSuperCrewOpen,
            isDone: doneRef.current.has(next.id),
            isPictureSettled: pictureUrl !== undefined,
        })
    const nextId = next?.id ?? null
    const nextKind = next?.kind ?? null

    React.useEffect(() => {
        if (!canOpen || !nextId || openId) return
        const timer = setTimeout(() => {
            doneRef.current.add(nextId)
            if (nextKind === 'super-crew') {
                // the Super Crew card counts itself as seen when it opens
                setIsSuperCrewOpen(true)
                return
            }
            setOpenId(nextId)
            announcementsAPI.markSeen(nextId).catch(report('seen'))
        }, ANNOUNCEMENT_DELAY_MS)
        return () => clearTimeout(timer)
    }, [canOpen, nextId, nextKind, openId, setIsSuperCrewOpen])

    // leaving Home hides it without ending it: it comes back on the next visit
    React.useEffect(() => {
        if (enabled || !openId) return
        doneRef.current.delete(openId)
        setOpenId(null)
    }, [enabled, openId])

    // only this host opens the Super Crew card, on Home: it must not stay over a session (#679)
    React.useEffect(() => {
        if (!isHome) setIsSuperCrewOpen(false)
    }, [isHome, setIsSuperCrewOpen])

    const isOpen = !!openId && !!next && next.id === openId
    const cardRef = React.useRef<HTMLDivElement>(null)
    useCornerCardHeight(cardRef, isOpen)

    const later = React.useCallback(() => {
        if (!openId) return
        announcementsAPI.close(openId).catch(report('close'))
        setOpenId(null)
    }, [openId])

    React.useEffect(() => {
        if (!isCopied) return
        const timer = setTimeout(() => {
            setIsCopied(false)
            setOpenId(null)
        }, COPIED_CLOSE_MS)
        return () => clearTimeout(timer)
    }, [isCopied])

    React.useEffect(() => {
        if (!isOpen) return
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') later()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [isOpen, later])

    if (!isOpen || !next || typeof document === 'undefined') return null

    const command = isCliInstallAction(next.actionUrl) ? CLI_INSTALL_COMMAND : null

    const copyCommand = async () => {
        if (!command || isCopied) return
        try {
            await navigator.clipboard.writeText(command)
        } catch (error) {
            // the card stays open: the person can select the command by hand
            report('copy')(error)
            return
        }
        announcementsAPI.click(next.id).catch(report('click'))
        setIsCopied(true)
    }

    const act = () => {
        if (command) {
            void copyCommand()
            return
        }
        announcementsAPI.click(next.id).catch(report('click'))
        setOpenId(null)
        if (isInAppLink(next.actionUrl)) navigate(next.actionUrl)
        else window.open(next.actionUrl, '_blank', 'noopener,noreferrer')
    }

    return createPortal(
        <AnnouncementCard
            ref={cardRef}
            title={next.title}
            body={next.body}
            actionLabel={next.actionLabel}
            pictureUrl={pictureUrl ?? null}
            command={command}
            isCopied={isCopied}
            onAction={act}
            onLater={later}
            className="fixed z-[200] right-4 bottom-4 animate-popover-in"
        />,
        document.body
    )
}

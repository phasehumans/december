import React from 'react'
import { create } from 'zustand'

import type { ReviewComment } from '@/features/chat/lib/review'

import { MAX_REVIEW_COMMENTS } from '@/features/chat/lib/review'

/**
 * What the Changes tab keeps per session in this browser (review LA5EHhuK4r44iezhV4JbJT):
 * the draft comments of a review (CM3-A), the files marked viewed (VW1) and the files the
 * user opened or closed (VW5). A reload or a tab switch keeps them; other devices do not
 * see them.
 */

export interface ReviewDraft extends ReviewComment {
    id: string
    createdAt: number
}

export interface SessionChanges {
    drafts: ReviewDraft[]
    /** path -> the hash of the file's diff when it was marked viewed */
    viewed: Record<string, string>
    /** path -> open (true) or closed (false), as the user left it */
    open: Record<string, boolean>
}

const EMPTY: SessionChanges = { drafts: [], viewed: {}, open: {} }
const STORAGE_PREFIX = 'december.changes.'
// files of an old session are not kept forever: at most this many paths a map
const MAX_PATHS = 500

const isDraft = (value: unknown): value is ReviewDraft => {
    const draft = value as Partial<ReviewDraft> | null
    return (
        typeof draft?.id === 'string' &&
        typeof draft.path === 'string' &&
        typeof draft.text === 'string' &&
        typeof draft.createdAt === 'number'
    )
}

const stringMap = <T>(value: unknown, keep: (item: unknown) => item is T): Record<string, T> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
            .filter((entry): entry is [string, T] => keep(entry[1]))
            .slice(-MAX_PATHS)
    )
}

const readKept = (sessionId: string): SessionChanges => {
    try {
        const raw = window.localStorage.getItem(STORAGE_PREFIX + sessionId)
        if (!raw) return EMPTY
        const kept = JSON.parse(raw) as Partial<Record<keyof SessionChanges, unknown>>
        return {
            drafts: Array.isArray(kept.drafts)
                ? kept.drafts.filter(isDraft).slice(0, MAX_REVIEW_COMMENTS)
                : [],
            viewed: stringMap(kept.viewed, (item): item is string => typeof item === 'string'),
            open: stringMap(kept.open, (item): item is boolean => typeof item === 'boolean'),
        }
    } catch {
        // no storage (private mode) or text that is not JSON: the session starts empty
        return EMPTY
    }
}

const keep = (sessionId: string, changes: SessionChanges) => {
    try {
        const empty =
            changes.drafts.length === 0 &&
            Object.keys(changes.viewed).length === 0 &&
            Object.keys(changes.open).length === 0
        if (empty) window.localStorage.removeItem(STORAGE_PREFIX + sessionId)
        else window.localStorage.setItem(STORAGE_PREFIX + sessionId, JSON.stringify(changes))
    } catch (error) {
        // a full or missing storage: the state still works for this page
        console.warn('[changes] could not keep the review state', error)
    }
}

interface ChangesState {
    sessions: Record<string, SessionChanges>
    /** reads the kept state of a session once */
    load: (sessionId: string) => void
    addDraft: (sessionId: string, draft: Omit<ReviewDraft, 'id' | 'createdAt'>) => boolean
    editDraft: (sessionId: string, id: string, text: string) => void
    removeDraft: (sessionId: string, id: string) => void
    clearDrafts: (sessionId: string) => void
    setViewed: (sessionId: string, path: string, hash: string | null) => void
    /** open (true) or closed (false) as the user left a file; null forgets it */
    setOpen: (sessionId: string, open: Record<string, boolean | null>) => void
}

let nextDraftId = 0

export const useChangesState = create<ChangesState>((set, get) => {
    const update = (sessionId: string, change: (current: SessionChanges) => SessionChanges) => {
        const current = get().sessions[sessionId] ?? readKept(sessionId)
        const next = change(current)
        keep(sessionId, next)
        set((state) => ({ sessions: { ...state.sessions, [sessionId]: next } }))
    }
    return {
        sessions: {},
        load: (sessionId) => {
            if (get().sessions[sessionId]) return
            const kept = readKept(sessionId)
            set((state) => ({ sessions: { ...state.sessions, [sessionId]: kept } }))
        },
        addDraft: (sessionId, draft) => {
            const current = get().sessions[sessionId] ?? readKept(sessionId)
            if (current.drafts.length >= MAX_REVIEW_COMMENTS) return false
            nextDraftId += 1
            const added: ReviewDraft = {
                ...draft,
                id: `${Date.now().toString(36)}-${nextDraftId}`,
                createdAt: Date.now(),
            }
            update(sessionId, (state) => ({ ...state, drafts: [...state.drafts, added] }))
            return true
        },
        editDraft: (sessionId, id, text) =>
            update(sessionId, (state) => ({
                ...state,
                drafts: state.drafts.map((draft) => (draft.id === id ? { ...draft, text } : draft)),
            })),
        removeDraft: (sessionId, id) =>
            update(sessionId, (state) => ({
                ...state,
                drafts: state.drafts.filter((draft) => draft.id !== id),
            })),
        clearDrafts: (sessionId) => update(sessionId, (state) => ({ ...state, drafts: [] })),
        setViewed: (sessionId, path, hash) =>
            update(sessionId, (state) => {
                const viewed = { ...state.viewed }
                if (hash) viewed[path] = hash
                else delete viewed[path]
                return { ...state, viewed }
            }),
        setOpen: (sessionId, open) =>
            update(sessionId, (state) => {
                const next = { ...state.open }
                for (const [path, value] of Object.entries(open)) {
                    if (value === null) delete next[path]
                    else next[path] = value
                }
                return { ...state, open: next }
            }),
    }
})

const NO_CHANGES: SessionChanges = EMPTY

/** the kept state of a session: drafts, viewed and open files (empty with no session) */
export const useSessionChanges = (sessionId: string | null | undefined): SessionChanges => {
    const load = useChangesState((state) => state.load)
    const changes = useChangesState((state) => (sessionId ? state.sessions[sessionId] : undefined))
    // a reload: the kept state is read when the first part asks for it
    React.useEffect(() => {
        if (sessionId && !changes) load(sessionId)
    }, [sessionId, changes, load])
    return changes ?? NO_CHANGES
}

/** the draft comments of a session (empty with no session) */
export const useReviewDrafts = (sessionId: string | null | undefined): ReviewDraft[] =>
    useSessionChanges(sessionId).drafts

/** a short hash of a file's diff text: a new edit of a viewed file clears its tick */
export const diffHash = (text: string): string => {
    let hash = 5381
    for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
    return `${text.length.toString(36)}.${(hash >>> 0).toString(36)}`
}

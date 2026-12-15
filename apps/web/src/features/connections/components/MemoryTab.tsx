import {
    MEMORIES_PER_USER_MAX,
    MEMORY_MAX_CHARS,
    USER_MEMORY_MAX_BYTES,
    utf8Bytes,
} from '@december/shared/agent-context'
import { Pencil } from 'lucide-react'
import React from 'react'
import { Link } from 'react-router-dom'

import { useMemories } from '../hooks/useAccountContext'
import { connectionErrorMessage } from '../hooks/useConnectionsData'
import { useConnectionsNav } from '../hooks/useConnectionsNav'

import {
    ConfirmModal,
    EmptyRow,
    FormError,
    ListBox,
    ListRow,
    ListRows,
    ListSkeleton,
    ModalActions,
    MoreMenu,
    PrimaryButton,
    SearchInput,
    SecondaryButton,
    Switch,
    fieldLabelClass,
    formatShortDate,
    matchesQuery,
    textareaClass,
} from './ConnectionsUi'

import type { ApiMemory } from '../api/memory'

import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import {
    listEmptyClass,
    listHeaderClass,
    sectionGapClass,
} from '@/features/profile/components/settingsStyles'
import { sessionPath } from '@/features/sessions/lib/sessionLinks'
import { Modal } from '@/shared/components/ui/Modal'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

/** the first line of a memory with text: the list shows only that (M2) */
const firstLine = (content: string) =>
    content
        .split('\n')
        .map((line) => line.trim())
        .find(Boolean) ?? ''

/** bytes below 1 KiB show as bytes, so a short memory does not read as 0.0 KiB */
const formatSize = (bytes: number) =>
    bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`

/**
 * Where a memory came from (M6): You, or the session that saved it, as a link to the session.
 * The link does not open the row's editor.
 */
const MemorySource: React.FC<{ memory: ApiMemory }> = ({ memory }) => {
    if (memory.source === 'user') return <>You</>
    const title = memory.sessionTitle || 'A session'
    if (!memory.sessionId) return <>{title}</>
    return (
        <Link
            to={sessionPath(memory.sessionId)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            className="hover:text-[#D6D5C9] hover:underline underline-offset-2"
        >
            {title}
        </Link>
    )
}

/**
 * The Memory tab (M1-M11): one flat list of what December remembers, newest first. Memories
 * from the user are followed like the old rules; December's own are read only while "Let
 * December save memories" is on. Every memory has a switch.
 */
export const MemoryTab: React.FC = () => {
    const { addParam, openAdd, closeAdd } = useConnectionsNav()
    const {
        enabled,
        memories,
        isLoading,
        loadFailed,
        retry,
        setEnabled,
        addMemory,
        updateMemory,
        setMemoryOn,
        deleteMemory,
        deleteAll,
    } = useMemories()
    const [query, setQuery] = React.useState('')
    const [editing, setEditing] = React.useState<ApiMemory | null>(null)
    const [deleting, setDeleting] = React.useState<ApiMemory | null>(null)
    const [isDeletingAll, setIsDeletingAll] = React.useState(false)
    const [actionError, setActionError] = React.useState<string | null>(null)

    /** runs a change. a change the server refuses shows above the list */
    const run = (change: Promise<unknown>, fallback: string) => {
        setActionError(null)
        change.catch((error) => setActionError(connectionErrorMessage(error, fallback)))
    }

    const filtered = memories.filter((memory) =>
        matchesQuery(query, memory.content, memory.sessionTitle ?? undefined)
    )
    const isFull = memories.length >= MEMORIES_PER_USER_MAX
    /** a memory the next session reads: on, and December's own only while saving is on */
    const isRead = (memory: ApiMemory) => memory.enabled && (memory.source === 'user' || enabled)

    const isPhone = useIsPhone()
    const saveSwitch = (
        <Switch
            checked={enabled}
            disabled={isLoading || loadFailed}
            label="Let December save memories"
            onChange={(on) => run(setEnabled(on), 'Could not change memory')}
        />
    )

    return (
        <div className={cn('flex flex-col', sectionGapClass)}>
            {/* one search and one add button, like the other tabs (M6) */}
            <div className="flex items-center gap-2">
                <SearchInput value={query} onChange={setQuery} placeholder="Search memories" />
                <span className="hidden md:block flex-1" />
                <PrimaryButton onClick={() => openAdd()}>Add memory</PrimaryButton>
            </div>

            <section className="flex flex-col" aria-label="Memories">
                <SettingsSectionHeading
                    title="Memories"
                    description={`${memories.length} of ${MEMORIES_PER_USER_MAX}`}
                    action={
                        <MoreMenu
                            label="Memory options"
                            items={[
                                {
                                    label: 'Delete all',
                                    danger: true,
                                    hidden: memories.length === 0,
                                    onClick: () => setIsDeletingAll(true),
                                },
                            ]}
                        />
                    }
                />
                {/* phones: the switch gets its own line; desktop: a settings row of its own */}
                {isPhone ? (
                    <div className="flex items-center justify-between gap-3 mb-2.5 text-[13px] text-[#9A9998]">
                        <span>Let December save memories</span>
                        {saveSwitch}
                    </div>
                ) : (
                    <ListBox className="mb-2.5">
                        <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-[#D6D5C9]">
                            <span>Let December save memories</span>
                            {saveSwitch}
                        </div>
                    </ListBox>
                )}
                <div className="flex flex-col gap-2.5">
                    <FormError>{actionError}</FormError>
                    <ListBox>
                        {isLoading ? (
                            <ListSkeleton />
                        ) : loadFailed ? (
                            <EmptyRow
                                action={
                                    <SecondaryButton onClick={() => retry()}>
                                        Try again
                                    </SecondaryButton>
                                }
                            >
                                Could not load memory
                            </EmptyRow>
                        ) : memories.length === 0 ? (
                            <EmptyRow art="memory">No memories yet</EmptyRow>
                        ) : filtered.length === 0 ? (
                            <div className={listEmptyClass}>No memories match</div>
                        ) : (
                            <>
                                {/* the header band of the Usage table (C3) */}
                                <div className={cn(listHeaderClass, 'flex items-center gap-3')}>
                                    <span className="md:hidden">Memory / Saved · From</span>
                                    <span className="hidden md:block flex-1">Memory</span>
                                    <span className="hidden md:block w-[150px]">From</span>
                                    <span className="hidden md:block w-[64px]">Saved</span>
                                    <span className="hidden md:block w-[76px]" />
                                </div>
                                <ListRows>
                                    {filtered.map((memory) => (
                                        <ListRow key={memory.id} onClick={() => setEditing(memory)}>
                                            <span className="flex-1 min-w-0 flex flex-col">
                                                <span
                                                    className={cn(
                                                        'truncate',
                                                        isRead(memory)
                                                            ? 'text-[#D6D5C9]'
                                                            : 'text-[#7B7A79]'
                                                    )}
                                                >
                                                    {firstLine(memory.content)}
                                                </span>
                                                <span className="md:hidden text-[12px] text-[#7B7A79] truncate">
                                                    {formatShortDate(memory.createdAt)} ·{' '}
                                                    <MemorySource memory={memory} />
                                                </span>
                                            </span>
                                            <span className="hidden md:block w-[150px] truncate text-[12.5px] text-[#7B7A79]">
                                                <MemorySource memory={memory} />
                                            </span>
                                            <span className="hidden md:block w-[64px] text-[12.5px] text-[#7B7A79]">
                                                {formatShortDate(memory.createdAt)}
                                            </span>
                                            <span className="flex items-center justify-end gap-2 md:w-[76px]">
                                                <Switch
                                                    checked={memory.enabled}
                                                    label={`Turn ${firstLine(memory.content)} on or off`}
                                                    onChange={(on) =>
                                                        run(
                                                            setMemoryOn(memory.id, on),
                                                            'Could not update the memory'
                                                        )
                                                    }
                                                />
                                                <MoreMenu
                                                    label="Memory row options"
                                                    items={[
                                                        {
                                                            label: 'Edit',
                                                            icon: Pencil,
                                                            onClick: () => setEditing(memory),
                                                        },
                                                        {
                                                            label: 'Delete',
                                                            danger: true,
                                                            onClick: () => setDeleting(memory),
                                                        },
                                                    ]}
                                                />
                                            </span>
                                        </ListRow>
                                    ))}
                                </ListRows>
                            </>
                        )}
                    </ListBox>
                </div>
            </section>

            {(addParam !== null || editing) && (
                <MemoryForm
                    existing={editing}
                    isFull={isFull}
                    onClose={() => {
                        setEditing(null)
                        closeAdd()
                    }}
                    onSave={(content) =>
                        editing ? updateMemory(editing.id, content) : addMemory(content)
                    }
                />
            )}
            <ConfirmModal
                isOpen={deleting !== null}
                title="Delete this memory?"
                body={deleting ? firstLine(deleting.content) : undefined}
                confirmLabel="Delete"
                onClose={() => setDeleting(null)}
                onConfirm={() => {
                    if (deleting) run(deleteMemory(deleting.id), 'Could not delete the memory')
                    setDeleting(null)
                }}
            />
            <ConfirmModal
                isOpen={isDeletingAll}
                title={`Delete all ${memories.length} memories?`}
                body="Yours and December's. You cannot undo this."
                confirmLabel="Delete all"
                onClose={() => setIsDeletingAll(false)}
                onConfirm={() => {
                    run(deleteAll(), 'Could not delete the memories')
                    setIsDeletingAll(false)
                }}
            />
        </div>
    )
}

/**
 * The Add and Edit memory dialog (M11): a tall text box for long text. A memory the user
 * writes is up to 16 KiB; one December saved stays at 500 characters (M7).
 */
const MemoryForm: React.FC<{
    existing: ApiMemory | null
    isFull: boolean
    onClose: () => void
    onSave: (content: string) => Promise<unknown>
}> = ({ existing, isFull, onClose, onSave }) => {
    const [content, setContent] = React.useState(existing?.content ?? '')
    const [isSaving, setIsSaving] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)

    const text = content.trim()
    const isAgentMemory = existing?.source === 'agent'
    const size = isAgentMemory ? text.length : utf8Bytes(text)
    const isOver = isAgentMemory ? size > MEMORY_MAX_CHARS : size > USER_MEMORY_MAX_BYTES
    const counter = isAgentMemory
        ? `${size} / ${MEMORY_MAX_CHARS}`
        : `${formatSize(size)} / ${USER_MEMORY_MAX_BYTES / 1024} KiB`
    const unchanged = Boolean(existing && text === existing.content)
    const blockedFull = !existing && isFull

    const submit = async () => {
        if (!text || isOver || unchanged || blockedFull || isSaving) return
        setError(null)
        setIsSaving(true)
        try {
            await onSave(text)
            onClose()
        } catch (failure) {
            setError(connectionErrorMessage(failure, 'Could not save the memory'))
            setIsSaving(false)
        }
    }

    return (
        <Modal
            isOpen
            onClose={onClose}
            title={existing ? 'Edit memory' : 'Add memory'}
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[600px]"
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    // the modal is portaled, so stop the submit reaching a form behind it
                    e.preventDefault()
                    e.stopPropagation()
                    void submit()
                }}
                className="flex flex-col gap-4"
            >
                <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                        <label htmlFor="memory-content" className={fieldLabelClass}>
                            Memory
                        </label>
                        <span
                            className={cn(
                                'text-[12px] font-medium',
                                isOver ? 'text-[#F87171]' : 'text-[#7B7A79]'
                            )}
                        >
                            {counter}
                        </span>
                    </div>
                    <textarea
                        id="memory-content"
                        autoFocus
                        rows={12}
                        value={content}
                        placeholder="Use bun, never npm or yarn."
                        onChange={(e) => setContent(e.target.value)}
                        className={cn(
                            textareaClass,
                            'font-sans min-h-[220px] max-h-[60vh] overflow-y-auto resize-y'
                        )}
                    />
                    {blockedFull && (
                        <FormError>
                            {`You can keep up to ${MEMORIES_PER_USER_MAX} memories. Delete one first.`}
                        </FormError>
                    )}
                    <FormError>{error}</FormError>
                </div>
                <ModalActions
                    onCancel={onClose}
                    submitLabel={existing ? 'Save' : 'Add memory'}
                    submitDisabled={!text || isOver || unchanged || blockedFull}
                    isPending={isSaving}
                />
            </form>
        </Modal>
    )
}

import { MEMORIES_PER_USER_MAX, MEMORY_MAX_CHARS } from '@december/shared/agent-context'
import { Brain, Pencil, ScrollText } from 'lucide-react'
import React from 'react'

import { useMemories } from '../hooks/useAccountContext'
import { connectionErrorMessage } from '../hooks/useConnectionsData'
import { useConnectionsNav } from '../hooks/useConnectionsNav'

import {
    AddMenuButton,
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
import { NEW_RULE_PATH, RulesSection } from './RulesTab'

import type { ApiMemory } from '../api/memory'

import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import {
    listEmptyClass,
    listHeaderClass,
    sectionGapClass,
    toolbarOutlineButtonClass,
} from '@/features/profile/components/settingsStyles'
import { Modal } from '@/shared/components/ui/Modal'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

/** where a memory came from: the session that saved it, or the user */
const sourceLabel = (memory: ApiMemory) =>
    memory.source === 'user' ? 'You' : memory.sessionTitle || 'A session'

/** the Memory tab (U5-A): one search, then the Rules section and the Memories section */
export const MemoryTab: React.FC = () => {
    const { addParam, openAdd, closeAdd, navigate } = useConnectionsNav()
    const {
        enabled,
        memories,
        isLoading,
        loadFailed,
        retry,
        setEnabled,
        addMemory,
        updateMemory,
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

    const isPhone = useIsPhone()
    const memorySwitch = (
        <Switch
            checked={enabled}
            disabled={isLoading || loadFailed}
            label="Use memory in cloud sessions"
            onChange={(on) => run(setEnabled(on), 'Could not change memory')}
        />
    )

    return (
        <div className={cn('flex flex-col', sectionGapClass)}>
            {/* one search for both sections (Q3), with the add buttons beside it like the
                other tabs (CN2). phones: one + Add with a small menu */}
            <div className="flex items-center gap-2">
                <SearchInput
                    value={query}
                    onChange={setQuery}
                    placeholder="Search rules and memories"
                />
                {isPhone ? (
                    <AddMenuButton
                        items={[
                            {
                                label: 'Rule',
                                icon: ScrollText,
                                onClick: () => navigate(NEW_RULE_PATH),
                            },
                            { label: 'Memory', icon: Brain, onClick: () => openAdd() },
                        ]}
                    />
                ) : (
                    <>
                        <span className="flex-1" />
                        <button
                            type="button"
                            onClick={() => navigate(NEW_RULE_PATH)}
                            className={toolbarOutlineButtonClass}
                        >
                            Add rule
                        </button>
                        <PrimaryButton onClick={() => openAdd()}>Add memory</PrimaryButton>
                    </>
                )}
            </div>

            <RulesSection query={query} />

            <section className="flex flex-col" aria-label="Memories">
                <SettingsSectionHeading
                    title="Memories"
                    description={
                        <>
                            <span className="hidden md:inline">
                                What December saved about your work.{' '}
                            </span>
                            {memories.length} of {MEMORIES_PER_USER_MAX}
                            <span className="hidden md:inline">.</span>
                        </>
                    }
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
                {/* phones: no room for the words beside the heading, and a switch with no
                    words says nothing. it gets its own line */}
                {isPhone ? (
                    <div className="flex items-center justify-between gap-3 mb-2.5 text-[13px] text-[#9A9998]">
                        <span>Use in cloud sessions</span>
                        {memorySwitch}
                    </div>
                ) : (
                    // desktop: a settings row of its own, not part of the heading (CN3)
                    <ListBox className="mb-2.5">
                        <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-[#D6D5C9]">
                            <span>Use in cloud sessions</span>
                            {memorySwitch}
                        </div>
                    </ListBox>
                )}
                <div className="flex flex-col gap-2.5">
                    <FormError>{actionError}</FormError>
                    <ListBox
                        className={cn(
                            !enabled && !isLoading && memories.length > 0 && 'opacity-60'
                        )}
                    >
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
                                    <span className="hidden md:block w-[56px]" />
                                </div>
                                <ListRows>
                                    {filtered.map((memory) => (
                                        <ListRow key={memory.id} onClick={() => setEditing(memory)}>
                                            <span className="flex-1 min-w-0 flex flex-col">
                                                <span className="text-[#D6D5C9] truncate">
                                                    {memory.content}
                                                </span>
                                                <span className="md:hidden text-[12px] text-[#7B7A79] truncate">
                                                    {formatShortDate(memory.updatedAt)} ·{' '}
                                                    {sourceLabel(memory)}
                                                </span>
                                            </span>
                                            <span className="hidden md:block w-[150px] truncate text-[12.5px] text-[#7B7A79]">
                                                {sourceLabel(memory)}
                                            </span>
                                            <span className="hidden md:block w-[64px] text-[12.5px] text-[#7B7A79]">
                                                {formatShortDate(memory.updatedAt)}
                                            </span>
                                            <span className="md:w-[56px] flex justify-end">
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
                body={deleting?.content}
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
                body="The agent forgets what it saved. You cannot undo this."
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
    const isOver = text.length > MEMORY_MAX_CHARS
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
            description="One short fact the agent keeps across sessions."
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[460px]"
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
                            {text.length} / {MEMORY_MAX_CHARS}
                        </span>
                    </div>
                    <textarea
                        id="memory-content"
                        autoFocus
                        rows={4}
                        value={content}
                        placeholder="Prefers bun over npm"
                        onChange={(e) => setContent(e.target.value)}
                        className={cn(textareaClass, 'font-sans')}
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

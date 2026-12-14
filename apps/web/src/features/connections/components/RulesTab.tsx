import { RULE_MAX_BYTES, RULE_NAME_PATTERN, utf8Bytes } from '@december/shared/agent-context'
import { Pencil } from 'lucide-react'
import React from 'react'

import { useRules } from '../hooks/useAccountContext'
import { connectionErrorMessage } from '../hooks/useConnectionsData'
import { useConnectionsNav } from '../hooks/useConnectionsNav'
import { useUnsavedGuard } from '../hooks/useUnsavedGuard'
import { CONNECTIONS_BASE_PATH } from '../lib/paths'

import {
    BackLink,
    ConfirmModal,
    DetailHeader,
    DoneHint,
    EmptyRow,
    FormError,
    GhostButton,
    ListBox,
    ListRow,
    ListRows,
    ListSkeleton,
    MoreMenu,
    SecondaryButton,
    Switch,
    WhiteButton,
    fieldLabelClass,
    inputClass,
    matchesQuery,
    textareaClass,
    useFlash,
} from './ConnectionsUi'

import type { ApiRule } from '../api/rules'

import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import { listEmptyClass, listHeaderClass } from '@/features/profile/components/settingsStyles'
import { cn } from '@/shared/lib/utils'

export const NEW_RULE_PATH = `${CONNECTIONS_BASE_PATH}/rules/new`

/** bytes below 1 KiB show as bytes, so a short rule does not read as 0.0 KiB */
const formatSize = (bytes: number) =>
    bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`

/** the first line of a rule with text, for its row on desktop */
const firstLine = (body: string) =>
    body
        .split('\n')
        .map((line) => line.trim())
        .find(Boolean) ?? ''

/** the Rules section of the Memory tab: the list, filtered by the search of the tab (U5-A) */
export const RulesSection: React.FC<{ query: string }> = ({ query }) => {
    const { toItem } = useConnectionsNav()
    const { rules, isLoading, loadFailed, retry, setRuleEnabled, deleteRule } = useRules()
    const [deleting, setDeleting] = React.useState<string | null>(null)
    const [actionError, setActionError] = React.useState<string | null>(null)

    /** runs a change from a row. a change the server refuses shows above the list */
    const run = (change: Promise<unknown>, fallback: string) => {
        setActionError(null)
        change.catch((error) => setActionError(connectionErrorMessage(error, fallback)))
    }

    const filtered = rules.filter((rule) => matchesQuery(query, rule.name, rule.body))

    return (
        <section className="flex flex-col" aria-label="Rules">
            {/* Add rule is beside the search of the tab (CN2) */}
            <SettingsSectionHeading
                title="Rules"
                description="December follows these in every session."
            />
            <div className="flex flex-col gap-2.5">
                <FormError>{actionError}</FormError>
                <ListBox>
                    {isLoading ? (
                        <ListSkeleton />
                    ) : loadFailed ? (
                        <EmptyRow
                            action={
                                <SecondaryButton onClick={() => retry()}>Try again</SecondaryButton>
                            }
                        >
                            Could not load rules
                        </EmptyRow>
                    ) : rules.length === 0 ? (
                        <EmptyRow art="rules">No rules yet</EmptyRow>
                    ) : filtered.length === 0 ? (
                        <div className={listEmptyClass}>No rules match</div>
                    ) : (
                        <>
                            {/* the header band of the Usage table (C3) */}
                            <div className={cn(listHeaderClass, 'flex items-center gap-3')}>
                                <span className="md:hidden">Rule / Size</span>
                                <span className="hidden md:block w-[160px] shrink-0">Name</span>
                                <span className="hidden md:block flex-1">Rule</span>
                                <span className="hidden md:block w-[80px]">Size</span>
                                <span className="hidden md:block w-[100px]" />
                            </div>
                            <ListRows>
                                {filtered.map((rule) => (
                                    <ListRow
                                        key={rule.name}
                                        onClick={() => toItem('rules', rule.name)}
                                    >
                                        <span className="flex-1 md:flex-none md:w-[160px] md:shrink-0 min-w-0 flex flex-col">
                                            <span
                                                className={cn(
                                                    'font-mono truncate',
                                                    rule.enabled
                                                        ? 'text-[#D6D5C9]'
                                                        : 'text-[#7B7A79]'
                                                )}
                                            >
                                                {rule.name}
                                            </span>
                                            <span className="md:hidden text-[12px] text-[#7B7A79] truncate">
                                                {formatSize(utf8Bytes(rule.body))}
                                            </span>
                                        </span>
                                        <span className="hidden md:block flex-1 min-w-0 truncate text-[#7B7A79]">
                                            {firstLine(rule.body)}
                                        </span>
                                        <span className="hidden md:block w-[80px] text-[12.5px] text-[#7B7A79]">
                                            {formatSize(utf8Bytes(rule.body))}
                                        </span>
                                        <span className="flex items-center justify-end gap-2 md:w-[100px]">
                                            <Switch
                                                checked={rule.enabled}
                                                label={`Turn ${rule.name} on or off`}
                                                onChange={(on) =>
                                                    run(
                                                        setRuleEnabled(rule.name, on),
                                                        'Could not update the rule'
                                                    )
                                                }
                                            />
                                            <MoreMenu
                                                label={`${rule.name} options`}
                                                items={[
                                                    {
                                                        label: 'Edit',
                                                        icon: Pencil,
                                                        onClick: () => toItem('rules', rule.name),
                                                    },
                                                    {
                                                        label: 'Delete rule',
                                                        danger: true,
                                                        onClick: () => setDeleting(rule.name),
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
            <ConfirmModal
                isOpen={deleting !== null}
                title={`Delete ${deleting ?? ''}?`}
                body="Sessions stop following this rule."
                confirmLabel="Delete"
                onClose={() => setDeleting(null)}
                onConfirm={() => {
                    if (deleting) run(deleteRule(deleting), 'Could not delete the rule')
                    setDeleting(null)
                }}
            />
        </section>
    )
}

type RuleDraft = { name: string; body: string }

/** the page of one rule, or of a new one. its back link goes to the Memory tab */
export const RuleEditor: React.FC<{ itemId: string }> = ({ itemId }) => {
    const { toTab } = useConnectionsNav()
    const data = useRules()

    // the form starts from the saved rule, so it waits for the list
    if (data.isLoading) {
        return (
            <div className="flex flex-col">
                <BackLink label="Memory" onClick={() => toTab('memory')} />
                <ListBox className="mt-4">
                    <ListSkeleton />
                </ListBox>
            </div>
        )
    }
    return <RuleForm itemId={itemId} data={data} />
}

const RuleForm: React.FC<{ itemId: string; data: ReturnType<typeof useRules> }> = ({
    itemId,
    data,
}) => {
    const { toTab, toItem } = useConnectionsNav()
    const { rules, loadFailed, saveRule, deleteRule, setRuleEnabled } = data

    const isNew = itemId === 'new'
    const existing: ApiRule | undefined = rules.find((rule) => rule.name === itemId)
    const [draft, setDraft] = React.useState<RuleDraft>({
        name: existing?.name ?? '',
        body: existing?.body ?? '',
    })
    const [touched, setTouched] = React.useState(false)
    const [isDeleting, setIsDeleting] = React.useState(false)
    const [isSaving, setIsSaving] = React.useState(false)
    const [actionError, setActionError] = React.useState<string | null>(null)
    const [saved, flashSaved] = useFlash()

    const isDirty = isNew
        ? Boolean(draft.name || draft.body)
        : Boolean(existing && (draft.name !== existing.name || draft.body !== existing.body))
    const { guard, modal } = useUnsavedGuard(isDirty && !isSaving)

    if (!isNew && !existing) {
        return (
            <div className="flex flex-col">
                <BackLink label="Memory" onClick={() => toTab('memory')} />
                <ListBox className="mt-4">
                    <EmptyRow>{loadFailed ? 'Could not load rules' : 'Rule not found'}</EmptyRow>
                </ListBox>
            </div>
        )
    }

    const size = utf8Bytes(draft.body)
    const isOverLimit = size > RULE_MAX_BYTES
    const nameTaken = rules.some((rule) => rule.name === draft.name && rule.name !== existing?.name)
    const nameError = !draft.name
        ? touched
            ? 'Add a name'
            : null
        : !RULE_NAME_PATTERN.test(draft.name)
          ? 'Use lowercase letters, numbers and dashes'
          : nameTaken
            ? 'You already have a rule with this name'
            : null
    const bodyError =
        touched && !draft.body.trim()
            ? 'Write the rule'
            : isOverLimit
              ? `A rule is at most ${RULE_MAX_BYTES / 1024} KiB`
              : null
    const canSave = Boolean(
        draft.name && draft.body.trim() && !nameError && !isOverLimit && isDirty && !isSaving
    )

    /** runs a change. a change the server refuses shows in the form */
    const run = async (change: () => Promise<void>, fallback: string) => {
        setActionError(null)
        try {
            await change()
        } catch (error) {
            setActionError(connectionErrorMessage(error, fallback))
        }
    }

    const handleSave = async () => {
        setTouched(true)
        if (!canSave) return
        setIsSaving(true)
        await run(async () => {
            const result = await saveRule(
                // the switch owns `enabled`, so a save keeps the saved value
                { name: draft.name, body: draft.body, enabled: existing?.enabled ?? true },
                existing?.name
            )
            setDraft({ name: result.name, body: result.body })
            flashSaved()
            if (isNew || result.name !== existing?.name) {
                toItem('rules', result.name, { replace: true })
            }
        }, 'Could not save the rule')
        setIsSaving(false)
    }

    return (
        <form
            className="flex flex-col"
            onSubmit={(e) => {
                e.preventDefault()
                void handleSave()
            }}
            onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 's') {
                    e.preventDefault()
                    void handleSave()
                }
            }}
        >
            <BackLink label="Memory" onClick={() => guard(() => toTab('memory'))} />
            <DetailHeader title={isNew ? 'New rule' : existing?.name} mono={!isNew}>
                {existing && (
                    <Switch
                        checked={existing.enabled}
                        label="Turn this rule on or off"
                        onChange={(on) =>
                            run(
                                () => setRuleEnabled(existing.name, on),
                                'Could not update the rule'
                            )
                        }
                    />
                )}
                <span className="flex-1" />
                {saved && <DoneHint>Saved</DoneHint>}
                {/* a saved rule shows Cancel and Save only after a change (CN11) */}
                {(isNew || isDirty || isSaving) && (
                    <>
                        <span className="hidden md:block">
                            <GhostButton onClick={() => guard(() => toTab('memory'))}>
                                Cancel
                            </GhostButton>
                        </span>
                        <WhiteButton type="submit" disabled={!canSave}>
                            {isSaving ? 'Saving' : 'Save rule'}
                        </WhiteButton>
                    </>
                )}
                {existing && (
                    <MoreMenu
                        label="Rule options"
                        items={[
                            {
                                label: 'Delete rule',
                                danger: true,
                                onClick: () => setIsDeleting(true),
                            },
                        ]}
                    />
                )}
            </DetailHeader>

            <div className="flex flex-col gap-4">
                <FormError>{actionError}</FormError>
                <div className="flex flex-col gap-1.5 md:max-w-[50%]">
                    <label htmlFor="rule-name" className={fieldLabelClass}>
                        Name
                    </label>
                    <input
                        id="rule-name"
                        autoFocus={isNew}
                        value={draft.name}
                        maxLength={64}
                        placeholder="e.g. code-style"
                        onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value.trim() }))}
                        className={cn(inputClass, 'font-mono')}
                    />
                    <FormError>{nameError}</FormError>
                </div>

                <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                        <label htmlFor="rule-body" className={fieldLabelClass}>
                            Rule
                        </label>
                        <span
                            className={cn(
                                'text-[12px] font-medium',
                                isOverLimit ? 'text-[#F87171]' : 'text-[#7B7A79]'
                            )}
                        >
                            {formatSize(size)} / {RULE_MAX_BYTES / 1024} KiB
                        </span>
                    </div>
                    <textarea
                        id="rule-body"
                        value={draft.body}
                        rows={14}
                        placeholder="- Use arrow functions in services."
                        onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
                        className={textareaClass}
                    />
                    <FormError>{bodyError}</FormError>
                </div>
            </div>

            {modal}
            <ConfirmModal
                isOpen={isDeleting}
                title={`Delete ${existing?.name ?? ''}?`}
                body="Sessions stop following this rule."
                confirmLabel="Delete"
                onClose={() => setIsDeleting(false)}
                onConfirm={() => {
                    setIsDeleting(false)
                    if (!existing) return
                    void run(async () => {
                        await deleteRule(existing.name)
                        toTab('memory')
                    }, 'Could not delete the rule')
                }}
            />
        </form>
    )
}

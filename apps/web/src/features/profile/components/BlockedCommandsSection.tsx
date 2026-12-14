import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import React, { useState } from 'react'

import {
    listBoxClass,
    listRowClass,
    listRowNoteClass,
    listRowsClass,
    outlineButtonClass,
} from './settingsStyles'
import { SettingsEmptyArt, SettingsSection } from './SettingsUi'

import {
    FormError,
    ModalActions,
    MoreMenu,
    fieldLabelClass,
    inputClass,
} from '@/features/connections/components/ConnectionsUi'
import { profileAPI } from '@/features/profile/api/profile'
import { Modal } from '@/shared/components/ui/Modal'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

export const DENY_RULES_KEY = ['tool-deny-rules'] as const
/** the same caps as the server (setting.schema.ts) */
const MAX_RULES = 100
const MAX_RULE_LENGTH = 300

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

/** the dialog of Add rule: one field, the same rule /permissions takes in the prompt box */
const AddRuleModal: React.FC<{
    isOpen: boolean
    rules: string[]
    onClose: () => void
    onSubmit: (rule: string) => Promise<unknown>
}> = ({ isOpen, rules, onClose, onSubmit }) => {
    const [rule, setRule] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [isPending, setIsPending] = useState(false)
    const trimmed = rule.trim()
    const duplicate = rules.includes(trimmed)

    const close = () => {
        setRule('')
        setError(null)
        onClose()
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        e.stopPropagation()
        if (!trimmed || duplicate || isPending) return
        setIsPending(true)
        setError(null)
        try {
            await onSubmit(trimmed)
            close()
        } catch (err) {
            setError(errorText(err, 'Could not add the rule. Try again.'))
        } finally {
            setIsPending(false)
        }
    }

    return (
        <Modal
            isOpen={isOpen}
            onClose={close}
            title="Add rule"
            description="A command or tool name. * matches the rest."
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="deny-rule-input" className={fieldLabelClass}>
                        Rule
                    </label>
                    <input
                        id="deny-rule-input"
                        type="text"
                        autoFocus
                        placeholder="git push --force*"
                        value={rule}
                        maxLength={MAX_RULE_LENGTH}
                        onChange={(e) => setRule(e.target.value)}
                        className={cn(inputClass, 'font-mono')}
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                    />
                    <FormError>{duplicate ? 'This rule is already on the list.' : error}</FormError>
                </div>
                <ModalActions
                    onCancel={close}
                    submitLabel="Add"
                    submitDisabled={!trimmed || duplicate}
                    isPending={isPending}
                />
            </form>
        </Modal>
    )
}

/**
 * Computer: the tool calls December never makes in cloud sessions (/permissions in the prompt
 * box saves the same list). The worker blocks a call that matches a rule.
 */
export const BlockedCommandsSection: React.FC = () => {
    const queryClient = useQueryClient()
    const [isAdding, setIsAdding] = useState(false)
    const query = useQuery({ queryKey: DENY_RULES_KEY, queryFn: profileAPI.getToolDenyRules })
    const rules = query.data?.rules ?? []

    // the server keeps the whole list: each change sends the list after it
    const save = useMutation({
        mutationFn: (next: string[]) => profileAPI.updateToolDenyRules(next),
        onSuccess: (saved) => queryClient.setQueryData(DENY_RULES_KEY, saved),
    })

    const add = (rule: string) => save.mutateAsync([...rules, rule])
    const remove = (rule: string) => save.mutate(rules.filter((item) => item !== rule))

    const addButton = (
        <button
            type="button"
            onClick={() => setIsAdding(true)}
            disabled={!query.data || rules.length >= MAX_RULES}
            className={`${outlineButtonClass} disabled:opacity-50 disabled:cursor-default`}
        >
            Add rule
        </button>
    )

    const body = () => {
        if (query.isPending) {
            return (
                <div className={listRowsClass}>
                    {[0, 1].map((row) => (
                        <div key={row} className="px-4 py-3">
                            <Skeleton className="h-3.5 w-40 bg-white/[0.04] rounded" />
                        </div>
                    ))}
                </div>
            )
        }
        if (query.isError) {
            return (
                <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-[#7B7A79]">
                    <span className="min-w-0">Could not load the rules.</span>
                    <button
                        type="button"
                        onClick={() => void query.refetch()}
                        className={outlineButtonClass}
                    >
                        Try again
                    </button>
                </div>
            )
        }
        if (rules.length === 0) {
            // the rules drawing, not the computer one the Running now list uses (R8)
            return <SettingsEmptyArt art="rules" title="Nothing is blocked" small />
        }
        return (
            <div className={listRowsClass}>
                {rules.map((rule) => (
                    <div key={rule} className={`${listRowClass} justify-between`}>
                        <span className="font-mono text-[12.5px] text-[#D6D5C9] truncate min-w-0">
                            {rule}
                        </span>
                        <MoreMenu
                            label={`Actions for ${rule}`}
                            items={[{ label: 'Remove', danger: true, onClick: () => remove(rule) }]}
                        />
                    </div>
                ))}
            </div>
        )
    }

    return (
        <SettingsSection
            title="Blocked commands"
            description="Tool calls December never makes in cloud sessions."
            action={addButton}
            bare
        >
            <div className={listBoxClass}>{body()}</div>
            {save.isError && !isAdding && (
                <span role="alert" className={`${listRowNoteClass} text-[#F87171]`}>
                    {errorText(save.error, 'Could not save. Try again.')}
                </span>
            )}
            <AddRuleModal
                isOpen={isAdding}
                rules={rules}
                onClose={() => setIsAdding(false)}
                onSubmit={add}
            />
        </SettingsSection>
    )
}

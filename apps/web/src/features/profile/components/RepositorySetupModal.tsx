import { MAX_SETUP_COMMANDS, MAX_SETUP_COMMAND_CHARS } from '@december/shared/repository-setup'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import React, { useState } from 'react'

import { outlineButtonClass } from './settingsStyles'

import type { GithubRepo } from '@/features/profile/api/profile'

import {
    FormError,
    ModalActions,
    Spinner,
    fieldLabelClass,
    inputClass,
    textareaClass,
} from '@/features/connections/components/ConnectionsUi'
import { repositorySetupAPI, type RepositorySetup } from '@/features/profile/api/repositorySetup'
import { repoKey } from '@/features/profile/hooks/useConnectedRepos'
import { Modal } from '@/shared/components/ui/Modal'
import { cn } from '@/shared/lib/utils'

const TOLD_COMMANDS = [
    { key: 'testCommand', label: 'Test' },
    { key: 'lintCommand', label: 'Lint' },
    { key: 'typecheckCommand', label: 'Type check' },
    { key: 'devCommand', label: 'Dev server' },
] as const

/** a command field: no autofill and no spell check that changes what is typed */
const commandFieldProps = {
    autoComplete: 'off',
    autoCorrect: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
} as const

const linesOf = (text: string) =>
    text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)

const problemOf = (commands: string[]) => {
    if (commands.length > MAX_SETUP_COMMANDS) return `Up to ${MAX_SETUP_COMMANDS} commands.`
    if (commands.some((command) => command.length > MAX_SETUP_COMMAND_CHARS)) {
        return `Up to ${MAX_SETUP_COMMAND_CHARS} characters for each command.`
    }
    return null
}

const SetupForm: React.FC<{
    setup: RepositorySetup
    onSave: (setup: RepositorySetup) => Promise<void>
    onClose: () => void
    onPendingChange: (isPending: boolean) => void
}> = ({ setup, onSave, onClose, onPendingChange }) => {
    const [commandText, setCommandText] = useState(setup.commands.join('\n'))
    const [told, setTold] = useState(() => ({
        testCommand: setup.testCommand ?? '',
        lintCommand: setup.lintCommand ?? '',
        typecheckCommand: setup.typecheckCommand ?? '',
        devCommand: setup.devCommand ?? '',
    }))
    const [isPending, setIsPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const commands = linesOf(commandText)
    const problem = problemOf(commands)

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        // the dialog is portaled, so stop the submit reaching a form behind it
        e.stopPropagation()
        if (isPending || problem) return
        setIsPending(true)
        onPendingChange(true)
        setError(null)
        try {
            await onSave({
                commands,
                testCommand: told.testCommand.trim() || null,
                lintCommand: told.lintCommand.trim() || null,
                typecheckCommand: told.typecheckCommand.trim() || null,
                devCommand: told.devCommand.trim() || null,
            })
            onPendingChange(false)
            onClose()
        } catch (err) {
            setError(
                err instanceof Error && err.message
                    ? err.message
                    : 'The setup was not saved. Try again.'
            )
            setIsPending(false)
            onPendingChange(false)
        }
    }

    return (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
                <label htmlFor="setup-commands-input" className={fieldLabelClass}>
                    Setup commands
                </label>
                <textarea
                    id="setup-commands-input"
                    rows={4}
                    wrap="off"
                    placeholder={'bun install\ncp .env.example .env'}
                    value={commandText}
                    onChange={(e) => setCommandText(e.target.value)}
                    disabled={isPending}
                    className={textareaClass}
                    {...commandFieldProps}
                />
                <FormError>{problem}</FormError>
            </div>

            {TOLD_COMMANDS.map(({ key, label }) => (
                <div key={key} className="flex flex-col gap-1.5">
                    <label htmlFor={`setup-${key}-input`} className={fieldLabelClass}>
                        {label}
                    </label>
                    <input
                        id={`setup-${key}-input`}
                        type="text"
                        maxLength={MAX_SETUP_COMMAND_CHARS}
                        value={told[key]}
                        onChange={(e) => {
                            const { value } = e.target
                            setTold((prev) => ({ ...prev, [key]: value }))
                        }}
                        disabled={isPending}
                        className={cn(inputClass, 'font-mono')}
                        {...commandFieldProps}
                    />
                </div>
            ))}

            <FormError>{error}</FormError>

            <ModalActions
                onCancel={onClose}
                submitLabel="Save"
                submitDisabled={Boolean(problem)}
                isPending={isPending}
            />
        </form>
    )
}

/** Setup of a repository (#661): the commands of a new computer and the ones the agent uses */
export const RepositorySetupModal: React.FC<{ repo: GithubRepo; onClose: () => void }> = ({
    repo,
    onClose,
}) => {
    const queryClient = useQueryClient()
    const queryKey = ['repository-setup', repoKey(repo)]
    const [isSaving, setIsSaving] = useState(false)
    // read again for each open: the form must not start from an old copy and save it back
    const setupQuery = useQuery({
        queryKey,
        queryFn: () => repositorySetupAPI.getSetup(repo),
        gcTime: 0,
        staleTime: Infinity,
        refetchOnMount: 'always',
    })

    const close = () => {
        if (!isSaving) onClose()
    }
    const save = async (setup: RepositorySetup) => {
        const saved = await repositorySetupAPI.saveSetup(repo, setup)
        queryClient.setQueryData(queryKey, saved)
        // a save here answers the suggestion card in a chat too (#692)
        void queryClient.invalidateQueries({ queryKey: ['setup-suggestion'] })
    }

    const renderBody = () => {
        if (setupQuery.data && !setupQuery.isFetching) {
            return (
                <SetupForm
                    setup={setupQuery.data}
                    onSave={save}
                    onClose={onClose}
                    onPendingChange={setIsSaving}
                />
            )
        }
        if (setupQuery.isError && !setupQuery.isFetching) {
            return (
                <div className="flex items-center justify-between gap-3">
                    <FormError>Could not load the setup.</FormError>
                    <button
                        type="button"
                        onClick={() => void setupQuery.refetch()}
                        className={outlineButtonClass}
                    >
                        Try again
                    </button>
                </div>
            )
        }
        return (
            <div
                role="status"
                aria-label="Loading"
                className="flex h-32 items-center justify-center"
            >
                <Spinner />
            </div>
        )
    }

    return (
        <Modal
            isOpen
            onClose={close}
            title={`Setup of ${repo.name || repo.fullName}`}
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            {renderBody()}
        </Modal>
    )
}

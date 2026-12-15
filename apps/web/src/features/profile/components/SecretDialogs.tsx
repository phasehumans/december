import {
    SECRET_NOTE_MAX,
    TEST_LOGIN_EMAIL,
    TEST_LOGIN_PASSWORD,
    TEST_LOGIN_TOTP,
    checkSecretName,
    checkSecretValue,
    checkTotpSecret,
    toSecretName,
    toTotpSecret,
} from '@december/shared/secrets'
import { Eye, EyeOff } from 'lucide-react'
import React, { useEffect, useState } from 'react'

import { SettingsSelect } from './SettingsUi'

import type { CreateSecretsInput, SecretSummary } from '../api/secrets'

import {
    ChoiceGroup,
    FormError,
    ModalActions,
    fieldLabelClass,
    inputClass,
} from '@/features/connections/components/ConnectionsUi'
import { Modal } from '@/shared/components/ui/Modal'
import { cn } from '@/shared/lib/utils'

/** the "use in" value of a secret that every repository gets */
export const ALL_REPOSITORIES = ''

export type UseInOption = { value: string; label: string }

/** a secret field: no browser autofill, no password manager, no spell check that sends text */
const privateFieldProps = {
    autoComplete: 'off',
    autoCorrect: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
    'data-1p-ignore': true,
    'data-lpignore': 'true',
} as const

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

/** as the user types: capital letters, and _ for a space or another character */
const formatTypedName = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9_]/g, '_')

const UseInField: React.FC<{
    value: string
    options: UseInOption[]
    onChange: (value: string) => void
}> = ({ value, options, onChange }) =>
    // with no repository to pick, every secret is for all repositories: no select
    options.length > 1 ? (
        <div className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>Use in</span>
            <SettingsSelect
                label="Use in"
                value={value}
                options={options}
                onChange={onChange}
                className="w-full"
            />
        </div>
    ) : null

export interface AddSecretInput {
    name: string
    value: string
    note: string | null
    repoFullName: string | null
}

/** a hidden value with a show button (the value of a secret, the password of a test login) */
const HiddenValueInput: React.FC<{
    id: string
    placeholder: string
    value: string
    onChange: (value: string) => void
    required?: boolean
    label: string
}> = ({ id, placeholder, value, onChange, required, label }) => {
    const [shown, setShown] = useState(false)
    return (
        <div className="relative">
            <input
                id={id}
                type={shown ? 'text' : 'password'}
                placeholder={placeholder}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                className={cn(inputClass, 'font-mono pr-10')}
                {...privateFieldProps}
                required={required}
            />
            <button
                type="button"
                onClick={() => setShown(!shown)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7B7A79] hover:text-[#D6D5C9] transition-colors cursor-pointer"
                aria-label={shown ? `Hide ${label}` : `Show ${label}`}
            >
                {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
        </div>
    )
}

type AddKind = 'secret' | 'testLogin'

const KIND_OPTIONS: { value: AddKind; label: string }[] = [
    { value: 'secret', label: 'Secret' },
    { value: 'testLogin', label: 'Test login' },
]

const TEST_LOGIN_NAMES = [TEST_LOGIN_EMAIL, TEST_LOGIN_PASSWORD, TEST_LOGIN_TOTP]

/**
 * The dialog that adds one secret, or saves a new value for a name that is there. With
 * onSubmitTestLogin it also offers a test login (SG3-A): the email, password and 2FA key the
 * cloud agent signs in to the user's app with, saved as TEST_LOGIN_* for one repository.
 */
export const AddSecretModal: React.FC<{
    isOpen: boolean
    secrets: SecretSummary[]
    useInOptions: UseInOption[]
    onClose: () => void
    onSubmit: (input: AddSecretInput) => Promise<unknown>
    /** saves a test login. none: the dialog adds one secret only */
    onSubmitTestLogin?: (input: CreateSecretsInput) => Promise<unknown>
    /** a name to start with, like a secret a plugin needs (Connections, IN2) */
    initialName?: string
}> = ({ isOpen, secrets, useInOptions, onClose, onSubmit, onSubmitTestLogin, initialName }) => {
    const [kind, setKind] = useState<AddKind>('secret')
    const [name, setName] = useState('')
    // each time the dialog opens for a named secret, the name field starts with it
    useEffect(() => {
        if (isOpen && initialName) setName(initialName)
    }, [isOpen, initialName])
    const [value, setValue] = useState('')
    const [note, setNote] = useState('')
    const [useIn, setUseIn] = useState(ALL_REPOSITORIES)
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [totp, setTotp] = useState('')
    const [isPending, setIsPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const reset = () => {
        setKind('secret')
        setName('')
        setValue('')
        setNote('')
        setUseIn(ALL_REPOSITORIES)
        setEmail('')
        setPassword('')
        setTotp('')
        setError(null)
    }
    const close = () => {
        if (isPending) return
        reset()
        onClose()
    }

    const isTestLogin = kind === 'testLogin' && Boolean(onSubmitTestLogin)
    const chooseKind = (next: AddKind) => {
        setKind(next)
        setError(null)
        // a test login is for one repository: start with the first one there is
        if (next === 'testLogin' && useIn === ALL_REPOSITORIES && useInOptions.length > 1) {
            setUseIn(useInOptions[1]!.value)
        }
    }

    const secretName = toSecretName(name)
    const nameProblem = name ? checkSecretName(secretName) : null
    const valueProblem = value ? checkSecretValue(value.trim()) : null
    const emailProblem = email ? checkSecretValue(email.trim()) : null
    const passwordProblem = password ? checkSecretValue(password) : null
    const totpKey = toTotpSecret(totp)
    const totpProblem = totp.trim() ? checkTotpSecret(totpKey) : null
    const isStored = (secretNameToFind: string) =>
        secrets.some(
            (secret) =>
                secret.name === secretNameToFind &&
                (secret.repoFullName ?? '').toLowerCase() === useIn.toLowerCase()
        )
    // a name that is there already for this repository: the save gives it a new value
    const isReplace = isTestLogin ? TEST_LOGIN_NAMES.some(isStored) : isStored(secretName)
    const canSave = isTestLogin
        ? Boolean(email.trim() && password && !emailProblem && !passwordProblem && !totpProblem)
        : Boolean(secretName && value.trim() && !nameProblem && !valueProblem)

    const save = async () => {
        if (isTestLogin) {
            await onSubmitTestLogin?.({
                repoFullName: useIn || null,
                // the password is kept as typed: a space at an end can be part of it
                secrets: [
                    { name: TEST_LOGIN_EMAIL, value: email.trim() },
                    { name: TEST_LOGIN_PASSWORD, value: password },
                    ...(totpKey ? [{ name: TEST_LOGIN_TOTP, value: totpKey }] : []),
                ],
            })
            return
        }
        await onSubmit({
            name: secretName,
            value: value.trim(),
            note: note.trim() || null,
            repoFullName: useIn || null,
        })
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        // the dialog is portaled, so stop the submit reaching a form behind it
        e.stopPropagation()
        if (isPending || !canSave) return
        setIsPending(true)
        setError(null)
        try {
            await save()
            reset()
            onClose()
        } catch (err) {
            setError(
                errorText(
                    err,
                    isTestLogin
                        ? 'The test login was not saved. Try again.'
                        : 'The secret was not saved. Try again.'
                )
            )
        } finally {
            setIsPending(false)
        }
    }

    const noun = isTestLogin ? 'test login' : 'secret'
    return (
        <Modal
            isOpen={isOpen}
            onClose={close}
            title={isTestLogin ? 'Add test login' : 'Add secret'}
            description={
                isTestLogin
                    ? 'December signs in to your app with it.'
                    : 'Use it in a session as $NAME.'
            }
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                {onSubmitTestLogin && (
                    <ChoiceGroup
                        label="What to add"
                        options={KIND_OPTIONS}
                        value={kind}
                        onChange={chooseKind}
                        fill
                    />
                )}

                {isTestLogin ? (
                    <>
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="test-login-email-input" className={fieldLabelClass}>
                                Email
                            </label>
                            <input
                                id="test-login-email-input"
                                type="text"
                                autoFocus
                                placeholder="Email or username"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className={inputClass}
                                {...privateFieldProps}
                                required
                            />
                            <FormError>{emailProblem}</FormError>
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="test-login-password-input" className={fieldLabelClass}>
                                Password
                            </label>
                            <HiddenValueInput
                                id="test-login-password-input"
                                placeholder="Password"
                                label="password"
                                value={password}
                                onChange={setPassword}
                                required
                            />
                            <FormError>{passwordProblem}</FormError>
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="test-login-totp-input" className={fieldLabelClass}>
                                2FA setup key
                            </label>
                            <HiddenValueInput
                                id="test-login-totp-input"
                                placeholder="Optional"
                                label="2FA setup key"
                                value={totp}
                                onChange={setTotp}
                            />
                            <FormError>{totpProblem}</FormError>
                        </div>
                    </>
                ) : (
                    <>
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="secret-name-input" className={fieldLabelClass}>
                                Name
                            </label>
                            <input
                                id="secret-name-input"
                                type="text"
                                autoFocus
                                placeholder="SERVICE_USERNAME"
                                value={name}
                                onChange={(e) => setName(formatTypedName(e.target.value))}
                                className={cn(inputClass, 'font-mono')}
                                {...privateFieldProps}
                                required
                            />
                            <FormError>{nameProblem}</FormError>
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="secret-value-input" className={fieldLabelClass}>
                                Value
                            </label>
                            <HiddenValueInput
                                id="secret-value-input"
                                placeholder="Key or token"
                                label="secret value"
                                value={value}
                                onChange={setValue}
                                required
                            />
                            <FormError>{valueProblem}</FormError>
                        </div>
                    </>
                )}

                <UseInField value={useIn} options={useInOptions} onChange={setUseIn} />

                {!isTestLogin && (
                    <div className="flex flex-col gap-1.5">
                        <label htmlFor="secret-note-input" className={fieldLabelClass}>
                            Note
                        </label>
                        <input
                            id="secret-note-input"
                            type="text"
                            placeholder="Optional"
                            value={note}
                            maxLength={SECRET_NOTE_MAX}
                            onChange={(e) => setNote(e.target.value)}
                            className={inputClass}
                            autoComplete="off"
                        />
                    </div>
                )}

                <FormError>{error}</FormError>

                <ModalActions
                    onCancel={close}
                    submitLabel={isReplace ? `Replace ${noun}` : `Add ${noun}`}
                    submitDisabled={!canSave}
                    isPending={isPending}
                />
            </form>
        </Modal>
    )
}

/** asks before a secret is deleted. a delete cannot be undone */
export const DeleteSecretModal: React.FC<{
    secret: SecretSummary | null
    /** the repository as the git host writes it */
    repoLabel: (repoFullName: string) => string
    onClose: () => void
    onConfirm: (secret: SecretSummary) => Promise<unknown>
}> = ({ secret, repoLabel, onClose, onConfirm }) => {
    const [isPending, setIsPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    // the dialog keeps its text while it closes
    const [shown, setShown] = useState<SecretSummary | null>(secret)
    if (secret && secret !== shown) {
        setShown(secret)
        setError(null)
    }

    const close = () => {
        if (isPending) return
        setError(null)
        onClose()
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        e.stopPropagation()
        if (!secret || isPending) return
        setIsPending(true)
        setError(null)
        try {
            await onConfirm(secret)
            onClose()
        } catch (err) {
            setError(errorText(err, 'The secret was not deleted. Try again.'))
        } finally {
            setIsPending(false)
        }
    }

    const where = shown?.repoFullName ? ` in ${repoLabel(shown.repoFullName)}` : ''
    return (
        <Modal
            isOpen={Boolean(secret)}
            onClose={close}
            title="Delete this secret?"
            description={shown ? `New sessions do not get $${shown.name}${where}.` : undefined}
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <FormError>{error}</FormError>
                <ModalActions onCancel={close} submitLabel="Delete" isPending={isPending} danger />
            </form>
        </Modal>
    )
}

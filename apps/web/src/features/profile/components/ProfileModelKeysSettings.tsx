import { RefreshCw } from 'lucide-react'
import React, { useMemo, useState } from 'react'

import { AddKeyModal } from './AddKeyModal'
import {
    MODEL_KEYS_GRID,
    PAGE_SUBTITLES,
    blueButtonClass,
    listHeaderClass,
    listRowClass,
    listRowNoteClass,
    listRowTitleClass,
} from './settingsStyles'
import { SettingsEmptyArt, SettingsLoadError, SettingsPage } from './SettingsUi'

import type { ByokCredential } from '../api/byok'

import {
    FormError,
    ListBox,
    ListRows,
    ListSkeleton,
    ModalActions,
    MoreMenu,
    SearchInput,
    matchesQuery,
} from '@/features/connections/components/ConnectionsUi'
import { useByokList, useByokMutations } from '@/features/profile/hooks/useByokData'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { ErrorAlert } from '@/shared/components/ui/ErrorAlert'
import { Modal } from '@/shared/components/ui/Modal'
import { ProviderLogo } from '@/shared/components/ui/ProviderLogo'
import { Spinner } from '@/shared/components/ui/Spinner'
import { errorText } from '@/shared/lib/apiErrorMessage'
import { formatListDate } from '@/shared/lib/format'
import { useRememberedCount } from '@/shared/lib/rememberedCount'
import { cn } from '@/shared/lib/utils'

const modelCount = (credential: ByokCredential) =>
    `${credential.models.length} ${credential.models.length === 1 ? 'model' : 'models'}`

// phones: one line under the provider name: hint, model count, when it was checked and last used
const credentialNote = (credential: ByokCredential) => {
    const parts = [
        credential.keyHint ? `••••${credential.keyHint}` : '••••',
        modelCount(credential),
        // phones: short enough for one line. the check date is in the ⋯ menu's Check again
        credential.lastUsedAt ? `used ${formatListDate(credential.lastUsedAt)}` : 'not used yet',
    ]
    return parts.join(' · ')
}

// icon buttons of a row: a larger tap area on phones, the usual size on desktop
const rowIconButtonClass =
    'p-2 md:p-1.5 rounded-lg text-[#7B7A79] hover:bg-white/5 active:bg-white/5 disabled:opacity-50 disabled:cursor-default cursor-pointer transition-colors'

export const ProfileModelKeysSettings: React.FC = () => {
    const { data, isLoading, error: listError, refetch: refetchList } = useByokList(true)
    const { refreshKey, removeKey } = useByokMutations()

    const [isAddOpen, setIsAddOpen] = useState(false)
    const [searchQuery, setSearchQuery] = useState('')
    const [rowError, setRowError] = useState<string | null>(null)
    const [removing, setRemoving] = useState<ByokCredential | null>(null)
    const [removeError, setRemoveError] = useState<string | null>(null)

    const providers = useMemo(() => data?.providers ?? [], [data])
    const credentials = useMemo(() => data?.credentials ?? [], [data])
    const expectedKeys = useRememberedCount('api-keys', data?.credentials.length, 0)
    const nameOf = (id: string) => providers.find((p) => p.id === id)?.name || id
    const shownCredentials = credentials.filter((c) =>
        matchesQuery(searchQuery, c.provider, nameOf(c.provider))
    )

    const openAdd = () => setIsAddOpen(true)

    const handleRefresh = async (credential: ByokCredential) => {
        if (refreshKey.isPending) return
        setRowError(null)
        try {
            await refreshKey.mutateAsync(credential.provider)
        } catch (err) {
            setRowError(errorText(err, 'December could not check this key. Try again.'))
        }
    }

    const openRemove = (credential: ByokCredential) => {
        setRemoveError(null)
        setRemoving(credential)
    }

    const closeRemove = () => {
        if (removeKey.isPending) return
        setRemoving(null)
        setRemoveError(null)
    }

    // isPending only changes on the next render: a second submit in the same tick (a double
    // click, Enter twice) would send the remove again, so a ref blocks it at once
    const removeSending = React.useRef(false)
    const handleRemove = async (event: React.FormEvent) => {
        event.preventDefault()
        event.stopPropagation()
        if (!removing || removeKey.isPending || removeSending.current) return
        removeSending.current = true
        setRemoveError(null)
        try {
            await removeKey.mutateAsync(removing.provider)
            setRemoving(null)
        } catch (err) {
            setRemoveError(errorText(err, 'Could not remove the key'))
        } finally {
            removeSending.current = false
        }
    }

    const checkingProvider = refreshKey.isPending ? refreshKey.variables : null

    return (
        <>
            <SettingsPage title="API keys" subtitle={PAGE_SUBTITLES.yourKeys}>
                <div className="flex flex-col gap-4">
                    {/* the same toolbar as Secrets: search on the left, Add key beside it. an
                        empty list has its own Add button and nothing to search, like Skills (R4) */}
                    {(isLoading ? expectedKeys : credentials.length) > 0 && (
                        <div className="flex items-center justify-between gap-3">
                            <SearchInput
                                value={searchQuery}
                                onChange={setSearchQuery}
                                placeholder="Search keys"
                            />
                            <button
                                type="button"
                                onClick={openAdd}
                                className={cn(
                                    blueButtonClass,
                                    'flex items-center gap-1.5 whitespace-nowrap'
                                )}
                            >
                                <span>Add key</span>
                            </button>
                        </div>
                    )}
                    <ErrorAlert
                        message={
                            rowError ||
                            (listError && data
                                ? errorText(listError, 'December could not load your keys.')
                                : null)
                        }
                        onClear={() => setRowError(null)}
                    />

                    <ListBox>
                        {isLoading ? (
                            <div aria-label="Loading keys">
                                <ListSkeleton />
                            </div>
                        ) : listError && !data ? (
                            <SettingsLoadError
                                title="Could not load the keys"
                                onRetry={() => void refetchList()}
                            />
                        ) : credentials.length === 0 ? (
                            <SettingsEmptyArt art="keys" title="No keys yet" page>
                                <button
                                    type="button"
                                    onClick={openAdd}
                                    className={`bg-[#191919] ${listActionButtonClass}`}
                                >
                                    Add key
                                </button>
                            </SettingsEmptyArt>
                        ) : shownCredentials.length === 0 ? (
                            <SettingsEmptyArt art="noResults" title="No keys match" page />
                        ) : (
                            <>
                                <div className={`hidden lg:block ${listHeaderClass}`}>
                                    <div className={MODEL_KEYS_GRID}>
                                        <div>Provider</div>
                                        <div>Key</div>
                                        <div>Models</div>
                                        <div>Checked</div>
                                        <div>Last used</div>
                                        <div />
                                    </div>
                                </div>
                                <ListRows>
                                    {shownCredentials.map((credential) => {
                                        const name = nameOf(credential.provider)
                                        const isChecking = checkingProvider === credential.provider
                                        return (
                                            <div key={credential.provider}>
                                                <div
                                                    data-testid={`byok-row-${credential.provider}`}
                                                    className={cn(listRowClass, 'lg:hidden')}
                                                >
                                                    {/* the logo in one grey, not in its brand colours */}
                                                    <ProviderLogo
                                                        provider={credential.provider}
                                                        name={name}
                                                        color={false}
                                                        className="w-4 h-4 text-[#7B7A79]"
                                                    />
                                                    <div className="flex flex-col min-w-0 flex-1">
                                                        <span className={listRowTitleClass}>
                                                            {name}
                                                        </span>
                                                        <span className={listRowNoteClass}>
                                                            {isChecking
                                                                ? 'Checking…'
                                                                : credentialNote(credential)}
                                                        </span>
                                                    </div>
                                                    {/* the same ⋯ menu as the desktop row and Secrets */}
                                                    {isChecking ? (
                                                        <Spinner className="text-[#7B7A79]" />
                                                    ) : (
                                                        <MoreMenu
                                                            label={`Options for ${name} key`}
                                                            items={[
                                                                {
                                                                    label: 'Check again',
                                                                    icon: RefreshCw,
                                                                    onClick: () => {
                                                                        if (!refreshKey.isPending)
                                                                            handleRefresh(
                                                                                credential
                                                                            )
                                                                    },
                                                                },
                                                                {
                                                                    label: 'Remove',
                                                                    onClick: () => {
                                                                        if (!isChecking)
                                                                            openRemove(credential)
                                                                    },
                                                                    danger: true,
                                                                },
                                                            ]}
                                                        />
                                                    )}
                                                </div>
                                                {/* desktop: one row of the Usage grid, with a ⋯ menu */}
                                                <div
                                                    data-testid={`byok-desktop-row-${credential.provider}`}
                                                    className={`hidden lg:grid ${MODEL_KEYS_GRID} px-4 py-3 text-[13px]`}
                                                >
                                                    <span className="flex items-center gap-2 min-w-0">
                                                        <ProviderLogo
                                                            provider={credential.provider}
                                                            name={name}
                                                            color={false}
                                                            className="w-4 h-4 text-[#7B7A79]"
                                                        />
                                                        <span className={listRowTitleClass}>
                                                            {name}
                                                        </span>
                                                    </span>
                                                    <span className="font-mono text-[12px] text-[#7B7A79] truncate">
                                                        {credential.keyHint
                                                            ? `••••${credential.keyHint}`
                                                            : '••••'}
                                                    </span>
                                                    <span className="text-[#7B7A79] truncate">
                                                        {modelCount(credential)}
                                                    </span>
                                                    <span className="text-[#7B7A79] truncate">
                                                        {isChecking
                                                            ? 'Checking…'
                                                            : formatListDate(credential.verifiedAt)}
                                                    </span>
                                                    <span className="text-[#7B7A79] truncate">
                                                        {credential.lastUsedAt
                                                            ? formatListDate(credential.lastUsedAt)
                                                            : '-'}
                                                    </span>
                                                    <div className="flex justify-end">
                                                        <MoreMenu
                                                            label={`Options for ${name} key`}
                                                            items={[
                                                                {
                                                                    label: 'Check again',
                                                                    icon: RefreshCw,
                                                                    onClick: () => {
                                                                        if (!refreshKey.isPending)
                                                                            handleRefresh(
                                                                                credential
                                                                            )
                                                                    },
                                                                },
                                                                {
                                                                    label: 'Remove',
                                                                    onClick: () => {
                                                                        if (!isChecking)
                                                                            openRemove(credential)
                                                                    },
                                                                    danger: true,
                                                                },
                                                            ]}
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                        )
                                    })}
                                </ListRows>
                            </>
                        )}
                    </ListBox>
                </div>
            </SettingsPage>

            <AddKeyModal isOpen={isAddOpen} onClose={() => setIsAddOpen(false)} />

            <Modal
                isOpen={removing !== null}
                onClose={closeRemove}
                title={removing ? `Remove ${nameOf(removing.provider)} key` : 'Remove key'}
                description="December stops using this key. You can add it again later."
                variant="premium"
                showLogo={false}
                sheetOnPhone
            >
                <form onSubmit={handleRemove} className="flex flex-col gap-4">
                    <FormError>{removeError}</FormError>
                    <ModalActions
                        onCancel={closeRemove}
                        submitLabel="Remove"
                        isPending={removeKey.isPending}
                        danger
                    />
                </form>
            </Modal>
        </>
    )
}

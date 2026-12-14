import { Copy, Eye, EyeOff } from 'lucide-react'
import React from 'react'

import { ProfileSecretsSkeleton } from './ProfileSettingsSkeleton'
import {
    listBoxClass,
    listEmptyClass,
    listHeaderClass,
    listRowNoteClass,
    listRowsClass,
    SECRETS_GRID,
    textLinkClass,
} from './settingsStyles'
import { SettingsEmptyArt } from './SettingsUi'

import type { SecretSummary } from '../api/secrets'
import type { ListArtKind } from '@/features/sessions/components/ListParts'

import { MoreMenu } from '@/features/connections/components/ConnectionsUi'
import { formatListDate } from '@/shared/lib/format'

export const formatSecretDate = (iso: string) => formatListDate(iso)

export interface SecretRowActions {
    /** the plain value of each shown row, by row id */
    revealed: Record<string, string>
    /** the row whose value is on its way, or null */
    busyId: string | null
    /** the row whose value was just copied, or null */
    copiedId: string | null
    onToggleReveal: (secret: SecretSummary) => void
    onCopy: (secret: SecretSummary) => void
    onDelete: (secret: SecretSummary) => void
}

const SecretRow: React.FC<SecretRowActions & { secret: SecretSummary; usedIn: string | null }> = ({
    secret,
    usedIn,
    revealed,
    copiedId,
    onToggleReveal,
    onCopy,
    onDelete,
}) => {
    const value = revealed[secret.id]
    const isRevealed = value !== undefined
    const isCopied = copiedId === secret.id
    const date = formatSecretDate(secret.updatedAt)
    const nameOrValue = isRevealed ? (
        <span className="font-mono font-medium text-[#87B2F4] select-all truncate min-w-0">
            {value}
        </span>
    ) : (
        <span className="font-mono font-medium text-[#D6D5C9] truncate min-w-0">
            ${secret.name}
        </span>
    )

    const menu = (
        <MoreMenu
            label={`Options for ${secret.name}`}
            items={[
                {
                    label: isRevealed ? 'Hide value' : 'Show value',
                    icon: isRevealed ? EyeOff : Eye,
                    onClick: () => onToggleReveal(secret),
                },
                { label: 'Copy value', icon: Copy, onClick: () => onCopy(secret) },
                { label: 'Delete', onClick: () => onDelete(secret), danger: true },
            ]}
        />
    )

    return (
        <div data-secret-row={secret.id}>
            {/* phones: the name with the date and a ⋯ menu on its line, then where it is used
                and its note on the full width under it */}
            <div className="lg:hidden flex flex-col px-3.5 py-3 text-[13px]">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="flex min-w-0 flex-1">{nameOrValue}</div>
                    <span className="shrink-0 text-[12px] text-[#7B7A79]">
                        {isCopied ? 'Copied' : date}
                    </span>
                    {/* the button is taller than the line: it does not push the line down */}
                    <span className="-my-1 -mr-1 shrink-0">{menu}</span>
                </div>
                <span className={listRowNoteClass}>
                    {[usedIn ?? 'All repositories', secret.note].filter(Boolean).join(' · ')}
                </span>
            </div>

            {/* desktop (1024px and wider): one row of the Usage grid, 44px tall, with the same
                ⋯ menu as phones */}
            <div className={`hidden lg:grid ${SECRETS_GRID} px-4 py-3 text-[13px]`}>
                <div className="flex min-w-0">{nameOrValue}</div>
                <div data-use-in="" className="text-[#7B7A79] truncate">
                    {usedIn ?? 'All'}
                </div>
                <div className="text-[#7B7A79] truncate">{secret.note || ''}</div>
                <div className="text-[#7B7A79] truncate">{isCopied ? 'Copied' : date}</div>
                <div className="flex justify-end">{menu}</div>
            </div>
        </div>
    )
}

/**
 * the list box of secrets: a header band, then the rows. an empty list is the drawing alone,
 * with no header band, like the empty API keys box
 */
export const SecretsList: React.FC<
    SecretRowActions & {
        secrets: SecretSummary[]
        isLoading: boolean
        loadError: string | null
        emptyText: string
        emptyArt: ListArtKind
        emptyAction?: React.ReactNode
        repoLabel: (repoFullName: string) => string
        onRetry: () => void
    }
> = ({
    secrets,
    isLoading,
    loadError,
    emptyText,
    emptyArt,
    emptyAction,
    repoLabel,
    onRetry,
    ...actions
}) => (
    <div className={listBoxClass}>
        {(isLoading || (!loadError && secrets.length > 0)) && (
            <div className={`hidden lg:block ${listHeaderClass}`}>
                <div className={SECRETS_GRID}>
                    <div>Name</div>
                    <div>Use in</div>
                    <div>Note</div>
                    <div>Updated</div>
                    <div />
                </div>
            </div>
        )}

        {isLoading ? (
            <ProfileSecretsSkeleton />
        ) : loadError ? (
            <div className={`${listEmptyClass} flex items-center gap-2 flex-wrap`}>
                <span>Secrets did not load.</span>
                <button type="button" onClick={onRetry} className={textLinkClass}>
                    Try again
                </button>
            </div>
        ) : secrets.length === 0 ? (
            <SettingsEmptyArt art={emptyArt} title={emptyText} page>
                {emptyAction}
            </SettingsEmptyArt>
        ) : (
            <div className={listRowsClass}>
                {secrets.map((secret) => (
                    <SecretRow
                        key={secret.id}
                        secret={secret}
                        usedIn={secret.repoFullName ? repoLabel(secret.repoFullName) : null}
                        {...actions}
                    />
                ))}
            </div>
        )}
    </div>
)

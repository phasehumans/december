import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { ProfileDeleteAccountModal } from './ProfileDeleteAccountModal'
import {
    ButtonSkeleton,
    SettingsLoadErrorRow,
    SettingsRow,
    SettingsSection,
    SkeletonWords,
    dangerOutlineButtonClass,
    outlineButtonClass,
} from './SettingsUi'

import { profileAPI } from '@/features/profile/api/profile'
import { SIGNED_IN_SESSIONS_KEY } from '@/features/profile/lib/queryKeys'
import { sessionAPI } from '@/features/sessions/api/session'
import { ApiError } from '@/shared/api/client'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { useRememberedCount } from '@/shared/lib/rememberedCount'

// the words of the error, but a failure inside the server (5xx) gives the fallback:
// "Internal server error" is not for a person
const errorMessage = (error: unknown, fallback: string) =>
    error instanceof Error && error.message && !(error instanceof ApiError && error.status >= 500)
        ? error.message
        : fallback

interface AccountSectionsProps {
    onSignOut: () => void
    onOpenSignOutAllSessionsModal: () => void
    onOpenDeleteAccountModal: () => void
}

/**
 * The lower part of the Account page: devices (N6) and data (N9), on the server (#636).
 */
export const AccountSections: React.FC<AccountSectionsProps> = ({
    onSignOut,
    onOpenSignOutAllSessionsModal,
    onOpenDeleteAccountModal,
}) => {
    const queryClient = useQueryClient()

    const {
        data: sessions,
        isLoading: isSessionsLoading,
        isError: isSessionsError,
        refetch: refetchSessions,
    } = useQuery({
        queryKey: SIGNED_IN_SESSIONS_KEY,
        queryFn: profileAPI.listSignedInSessions,
    })
    const deviceCount = useRememberedCount('devices', sessions?.length, 1)
    const revoke = useMutation({
        mutationFn: profileAPI.revokeSignedInSession,
        onSettled: () => queryClient.invalidateQueries({ queryKey: SIGNED_IN_SESSIONS_KEY }),
    })
    // the device whose sign out failed shows the error under its name
    const failedRevokeId = revoke.isError ? revoke.variables : undefined

    const [confirmDeleteSessions, setConfirmDeleteSessions] = React.useState(false)
    const deleteSessions = useMutation({
        mutationFn: sessionAPI.deleteAllSessions,
        onSuccess: () => {
            setConfirmDeleteSessions(false)
            // the recent list, counts and pull requests all change
            void queryClient.invalidateQueries()
        },
    })

    return (
        <>
            <SettingsSection
                title="Devices"
                description="Where your account is signed in."
                // desktop: beside the heading, like "New rule" on the Memory tab. a phone has
                // no room there, so it gets the "All devices" row at the end of the box
                action={
                    <button
                        type="button"
                        onClick={onOpenSignOutAllSessionsModal}
                        className={`${outlineButtonClass} hidden md:block`}
                    >
                        Sign out everywhere
                    </button>
                }
            >
                {/* E5: grey rows while the list loads, as many as last time (this device is
                    always in the list), so the box does not grow */}
                {isSessionsLoading &&
                    Array.from({ length: Math.max(deviceCount, 1) }, (_, i) => (
                        <SettingsRow
                            key={i}
                            label={<SkeletonWords>Chrome on Windows</SkeletonWords>}
                            hint={<SkeletonWords>This device</SkeletonWords>}
                        >
                            <ButtonSkeleton className="w-[91px] md:w-[74px]" />
                        </SettingsRow>
                    ))}
                {isSessionsError && !sessions && (
                    <SettingsLoadErrorRow
                        flush
                        text="Could not load the devices"
                        onRetry={() => void refetchSessions()}
                    />
                )}
                {(sessions ?? []).map((session) => (
                    <SettingsRow
                        key={session.id}
                        label={session.label}
                        error={
                            session.id === failedRevokeId
                                ? errorMessage(revoke.error, 'Could not sign out this device')
                                : undefined
                        }
                        hint={
                            session.isCurrent
                                ? 'This device'
                                : `Active ${formatRelativeTime(session.lastActiveAt)}`
                        }
                    >
                        <button
                            type="button"
                            disabled={!session.isCurrent && revoke.isPending}
                            // this device signs out the normal way, so the app clears its state
                            onClick={() =>
                                session.isCurrent ? onSignOut() : revoke.mutate(session.id)
                            }
                            aria-label={`Sign out ${session.label}`}
                            className={`${outlineButtonClass} disabled:opacity-50 disabled:cursor-default`}
                        >
                            Sign out
                        </button>
                    </SettingsRow>
                ))}
                <div className="md:hidden">
                    <SettingsRow label="All devices">
                        <button
                            type="button"
                            onClick={onOpenSignOutAllSessionsModal}
                            className={outlineButtonClass}
                        >
                            Sign out everywhere
                        </button>
                    </SettingsRow>
                </div>
            </SettingsSection>

            <SettingsSection title="Data" description="Delete what December keeps.">
                <SettingsRow
                    label="Delete all sessions"
                    hint={
                        deleteSessions.isSuccess
                            ? `${deleteSessions.data.deleted} deleted`
                            : undefined
                    }
                >
                    <button
                        type="button"
                        onClick={() => {
                            deleteSessions.reset()
                            setConfirmDeleteSessions(true)
                        }}
                        className={dangerOutlineButtonClass}
                    >
                        Delete
                    </button>
                </SettingsRow>
                <SettingsRow label="Delete account">
                    <button
                        type="button"
                        onClick={onOpenDeleteAccountModal}
                        aria-label="Delete account"
                        className={dangerOutlineButtonClass}
                    >
                        Delete
                    </button>
                </SettingsRow>
            </SettingsSection>

            <ProfileDeleteAccountModal
                isOpen={confirmDeleteSessions}
                isPending={deleteSessions.isPending}
                title="Delete all sessions"
                description="Every session and its computer is deleted. You cannot undo this."
                errorMessage={
                    deleteSessions.error
                        ? errorMessage(deleteSessions.error, 'Could not delete the sessions')
                        : undefined
                }
                submitLabel="Delete"
                onConfirm={() => deleteSessions.mutate()}
                onClose={() => setConfirmDeleteSessions(false)}
            />
        </>
    )
}

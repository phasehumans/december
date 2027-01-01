import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { outlineButtonClass } from './settingsStyles'
import { LoadingControl, SettingsRow, SettingsSection } from './SettingsUi'

import { useAppStore } from '@/app/store'
import { ChoiceGroup, Switch } from '@/features/connections/components/ConnectionsUi'
import {
    profileAPI,
    type NotifyLevel,
    type UpdateNotificationInput,
} from '@/features/profile/api/profile'
import { useBrowserPush } from '@/features/profile/hooks/useBrowserPush'
import { isInstalledApp, isIos } from '@/shared/lib/installApp'
import { useIsPhone } from '@/shared/lib/useIsPhone'

const LEVELS: { value: NotifyLevel; label: string }[] = [
    { value: 'ALL', label: 'Everything' },
    { value: 'IMPORTANT', label: 'Important' },
    { value: 'NONE', label: 'Nothing' },
]

interface AccountNotificationsSectionProps {
    onNotificationChange: (settings: UpdateNotificationInput) => void
}

/**
 * Notifications, a section of the Account page (N1-D, #636): the level, browser push for
 * this device, then product updates and security alerts (always on). December sends no
 * email for these: the inbox and push only (inbox review S1, S2).
 */
export const AccountNotificationsSection: React.FC<AccountNotificationsSectionProps> = ({
    onNotificationChange,
}) => {
    const { data: profile, isLoading } = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
    })
    const push = useBrowserPush()
    const isPhone = useIsPhone()
    const openMobileSheet = useAppStore((s) => s.openMobileSheet)
    // W3-A: Safari on iPhone and iPad has push in the installed app only
    const needsInstall = push.state === 'unsupported' && isIos() && !isInstalledApp()

    const level = profile?.notifyLevel ?? 'IMPORTANT'

    const showPush = push.state !== 'unsupported' && push.state !== 'unavailable'

    return (
        <SettingsSection
            title="Notifications"
            description="What December tells you about, and where."
        >
            <SettingsRow label="Notify me about" stackOnPhone>
                <LoadingControl isLoading={isLoading} className="w-full md:w-auto">
                    <ChoiceGroup
                        label="Notify me about"
                        options={LEVELS}
                        value={level}
                        onChange={(value) => onNotificationChange({ notifyLevel: value })}
                        fill
                    />
                </LoadingControl>
            </SettingsRow>
            {showPush && (
                // why the switch is off shows in the row's grey line, not only on hover (P6)
                <SettingsRow
                    label="Browser push"
                    error={push.error ?? undefined}
                    hint={push.state === 'blocked' ? 'Blocked in your browser settings' : undefined}
                >
                    <Switch
                        label="Browser push"
                        checked={push.state === 'on'}
                        disabled={
                            push.isPending || push.state === 'loading' || push.state === 'blocked'
                        }
                        disabledReason={
                            push.state === 'blocked'
                                ? 'Blocked in your browser settings'
                                : undefined
                        }
                        onChange={(value) => void (value ? push.turnOn() : push.turnOff())}
                    />
                </SettingsRow>
            )}
            {needsInstall && (
                <SettingsRow label="Browser push" hint="Needs the installed app">
                    {/* the steps are a level of the phone menu sheet; an iPad has no sheet */}
                    {isPhone && (
                        <button
                            type="button"
                            onClick={() => openMobileSheet('install')}
                            className={outlineButtonClass}
                        >
                            Install
                        </button>
                    )}
                </SettingsRow>
            )}
            <SettingsRow label="Product updates">
                <LoadingControl isLoading={isLoading} className="rounded-full">
                    <Switch
                        label="Product updates"
                        checked={profile?.notifyProductUpdates ?? true}
                        onChange={(value) => onNotificationChange({ notifyProductUpdates: value })}
                    />
                </LoadingControl>
            </SettingsRow>
            <SettingsRow label="Security alerts" hint="Always on">
                <Switch
                    label="Security alerts"
                    checked
                    disabled
                    disabledReason="Always on"
                    onChange={() => undefined}
                />
            </SettingsRow>
        </SettingsSection>
    )
}

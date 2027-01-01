import { RotateCw, Search } from 'lucide-react'
import React from 'react'

import { SettingsPageHeader } from './SettingsPageHeader'
import { SECRETS_GRID, toolbarOutlineButtonClass } from './settingsStyles'

import { Skeleton } from '@/shared/components/ui/Skeleton'

const REPO_SKELETON_ITEMS = [
    { nameW: 'w-36', descW: 'w-[90%]', branchW: 'w-10' },
    { nameW: 'w-44', descW: 'w-[75%]', branchW: 'w-12' },
    { nameW: 'w-28', descW: 'w-[85%]', branchW: 'w-8' },
    { nameW: 'w-40', descW: 'w-[65%]', branchW: 'w-10' },
    { nameW: 'w-32', descW: 'w-[80%]', branchW: 'w-14' },
    { nameW: 'w-48', descW: 'w-[70%]', branchW: 'w-10' },
]

export const ProfileRepositoriesSkeleton: React.FC = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {REPO_SKELETON_ITEMS.map((item, i) => (
            <div
                key={i}
                className="p-3.5 bg-[#1F1F1F] border border-[#2A2A2A] rounded-xl flex flex-col justify-between gap-3 min-h-[96px]"
            >
                <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-col gap-1 min-w-0 flex-1">
                        <Skeleton className={`h-4 ${item.nameW} bg-white/[0.04] rounded`} />
                        <Skeleton className="h-3 w-20 bg-white/[0.02] rounded" />
                    </div>
                    <Skeleton className="h-4 w-12 rounded bg-white/[0.03] shrink-0" />
                </div>
                <Skeleton className={`h-3 ${item.descW} bg-white/[0.025] rounded`} />
                <div className="flex items-center gap-3.5 pt-1">
                    <Skeleton className={`h-3 ${item.branchW} bg-white/[0.02] rounded`} />
                    <Skeleton className="h-3 w-12 bg-white/[0.02] rounded" />
                </div>
            </div>
        ))}
    </div>
)

const SECRETS_SKELETON_ROWS = [
    { nameW: 'w-[45%]', noteW: 'w-[65%]', dateW: 'w-14' },
    { nameW: 'w-[60%]', noteW: 'w-[40%]', dateW: 'w-16' },
    { nameW: 'w-[35%]', noteW: 'w-[80%]', dateW: 'w-12' },
    { nameW: 'w-[52%]', noteW: 'w-[50%]', dateW: 'w-14' },
    { nameW: 'w-[40%]', noteW: 'w-[70%]', dateW: 'w-16' },
]

export const ProfileSecretsSkeleton: React.FC = () => (
    <div className="flex flex-col divide-y divide-[#2A2A2A]">
        {SECRETS_SKELETON_ROWS.map((row, i) => (
            <React.Fragment key={i}>
                {/* Mobile card (< md) */}
                <div className="lg:hidden p-3.5 flex flex-col gap-1.5 text-[13px]">
                    <div className="flex items-center justify-between gap-3">
                        <Skeleton className={`h-4 ${row.nameW} bg-white/[0.04] rounded`} />
                        <div className="flex items-center gap-3 shrink-0">
                            <Skeleton className={`h-3 ${row.dateW} bg-white/[0.02] rounded`} />
                            <Skeleton className="h-4 w-4 rounded bg-white/[0.02]" />
                        </div>
                    </div>
                    <Skeleton className={`h-3 ${row.noteW} bg-white/[0.025] rounded`} />
                </div>

                {/* Desktop row (>= md) */}
                <div className={`hidden lg:grid ${SECRETS_GRID} px-4 py-3 text-[13px]`}>
                    <Skeleton className={`h-4 ${row.nameW} bg-white/[0.04] rounded`} />
                    <Skeleton className="h-3.5 w-[50%] bg-white/[0.025] rounded" />
                    <Skeleton className={`h-3.5 ${row.noteW} bg-white/[0.025] rounded`} />
                    <Skeleton className={`h-3 ${row.dateW} bg-white/[0.02] rounded`} />
                    <Skeleton className="h-4 w-4 rounded bg-white/[0.02] justify-self-end" />
                </div>
            </React.Fragment>
        ))}
    </div>
)

const HISTORY_SKELETON_ROWS = [
    { titleW: 'w-36', dateW: 'w-24', statusW: 'w-14', amountW: 'w-12' },
    { titleW: 'w-48', dateW: 'w-20', statusW: 'w-16', amountW: 'w-14' },
    { titleW: 'w-40', dateW: 'w-24', statusW: 'w-14', amountW: 'w-10' },
    { titleW: 'w-32', dateW: 'w-22', statusW: 'w-16', amountW: 'w-12' },
]

/** `rows`: as many as the history had last time (S3) */
export const ProfileBillingHistorySkeleton: React.FC<{ rows: number }> = ({ rows }) => (
    <div className="flex flex-col divide-y divide-[#2A2A2A]">
        {Array.from({ length: Math.max(rows, 1) }, (_, i) => ({
            ...HISTORY_SKELETON_ROWS[i % HISTORY_SKELETON_ROWS.length]!,
        })).map((row, i) => (
            <div key={i} className="py-3 text-[13px]">
                {/* Mobile layout */}
                <div className="lg:hidden flex items-start justify-between gap-2">
                    <div className="flex flex-col gap-1 min-w-0 pr-2">
                        <Skeleton className={`h-4 ${row.titleW} bg-white/[0.04] rounded`} />
                        <div className="flex items-center gap-1.5 mt-0.5">
                            <Skeleton className={`h-3 ${row.dateW} bg-white/[0.02] rounded`} />
                            <Skeleton className={`h-3 ${row.statusW} bg-white/[0.03] rounded`} />
                        </div>
                    </div>
                    <Skeleton className={`h-4 ${row.amountW} bg-white/[0.04] rounded shrink-0`} />
                </div>

                {/* Desktop layout: the grid of the history rows */}
                <div className="hidden lg:grid grid-cols-[120px_1fr_80px_100px_64px] gap-3 items-center">
                    <Skeleton className={`h-3.5 ${row.dateW} bg-white/[0.025] rounded`} />
                    <Skeleton className={`h-3.5 ${row.titleW} bg-white/[0.04] rounded`} />
                    <Skeleton className={`h-3.5 ${row.statusW} bg-white/[0.03] rounded`} />
                    <div className="flex justify-end">
                        <Skeleton className={`h-3.5 ${row.amountW} bg-white/[0.04] rounded`} />
                    </div>
                    <div className="flex justify-end">
                        <Skeleton className="h-3.5 w-8 bg-white/[0.03] rounded" />
                    </div>
                </div>
            </div>
        ))}
    </div>
)

/** the Repositories page while the profile says if GitHub is connected */
export const ProfileRepositoriesPageSkeleton: React.FC = () => (
    <div className="flex flex-col w-full max-w-[772px] text-[#D6D5C9]">
        <div className="flex flex-col mb-0">
            <SettingsPageHeader
                title="Repositories"
                subtitle={
                    <>
                        Repositories December can work in. Use one as{' '}
                        <span className="text-[#87B2F4]">@repos:name</span>.
                    </>
                }
            />

            <div className="flex flex-col gap-4">
                {/* Top Control Bar */}
                <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-full md:flex-none md:w-[320px]">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#7B7A79]" />
                        <input
                            type="text"
                            placeholder="Search repositories"
                            readOnly
                            className="w-full pl-9 pr-3 py-1.5 bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg text-[13px] text-[#D6D5C9] placeholder-[#7B7A79] focus:outline-none"
                        />
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            className="p-2 rounded-lg border border-[#383736] text-[#8F8E8D] transition-colors"
                        >
                            <RotateCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                            type="button"
                            className={`${toolbarOutlineButtonClass} flex-1 md:flex-initial`}
                        >
                            Add from GitHub
                        </button>
                    </div>
                </div>

                <ProfileRepositoriesSkeleton />
            </div>
        </div>
    </div>
)

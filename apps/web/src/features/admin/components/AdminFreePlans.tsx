import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { adminAPI, type AdminFreePlan } from '../api/admin'

import { AdminList, AdminRow, AdminSection, ErrorLine, Muted, Tag, shortDate } from './AdminUi'

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`

const PlanRow: React.FC<{ plan: AdminFreePlan }> = ({ plan }) => (
    <AdminRow>
        <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[14px] text-[#D6D5C9] break-all">{plan.email}</span>
                <Tag
                    tone={plan.state === 'FAILED' ? 'warn' : plan.state === 'DONE' ? 'ok' : 'plain'}
                >
                    {plan.state.toLowerCase()}
                </Tag>
            </div>
            <Muted className="break-all">
                {money(plan.spentInCents)} of {money(plan.capInCents)} · {shortDate(plan.createdAt)}
                {plan.sessionId ? ` · session ${plan.sessionId.slice(0, 8)}` : ''}
            </Muted>
        </div>
    </AdminRow>
)

/** G14: who got a free plan, what each spent, and today's total against the daily budget */
export const AdminFreePlans: React.FC = () => {
    const { data, error, isLoading } = useQuery({
        queryKey: ['admin', 'free-plans'],
        queryFn: adminAPI.getFreePlans,
    })

    return (
        <AdminSection title="Free plans">
            {data && (
                <Muted>
                    {data.enabled ? 'On' : 'Off'} · today {data.today.count} ·{' '}
                    {money(data.today.spentInCents)} of {money(data.dailyBudgetInCents)} a day ·{' '}
                    {money(data.capInCents)} a person
                </Muted>
            )}
            <ErrorLine error={error} />
            {!isLoading && (
                <AdminList empty="No free plans yet">
                    {(data?.plans ?? []).map((plan) => (
                        <PlanRow key={plan.id} plan={plan} />
                    ))}
                </AdminList>
            )}
        </AdminSection>
    )
}

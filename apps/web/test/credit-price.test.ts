import { describe, expect, test } from 'bun:test'

import { creditPrice } from '../src/features/billing/lib/creditPrice'

// #668: what the Add credits dialog and onboarding show before a credit payment
describe('creditPrice', () => {
    test('has the fee line and the total with the fee, in USD and in INR', () => {
        expect(creditPrice({ amountUsd: 10, usdToInrRate: 90 })).toEqual({
            feeLine: 'Includes a 5% fee ($0.50)',
            feeUsd: '$0.50',
            totalUsd: '$10.50',
            totalInr: '₹945',
        })
        expect(creditPrice({ amountUsd: 1, usdToInrRate: 92.68 })).toEqual({
            feeLine: 'Includes a 5% fee ($0.05)',
            feeUsd: '$0.05',
            totalUsd: '$1.05',
            totalInr: '₹97.31',
        })
        expect(creditPrice({ amountUsd: 50, usdToInrRate: 92.68 })).toEqual({
            feeLine: 'Includes a 5% fee ($2.50)',
            feeUsd: '$2.50',
            totalUsd: '$52.50',
            totalInr: '₹4,865.70',
        })
    })

    test('with no amount, the fee line has no amount and there is no total', () => {
        expect(creditPrice({ amountUsd: null, usdToInrRate: 92.68 })).toEqual({
            feeLine: 'Includes a 5% fee',
            feeUsd: null,
            totalUsd: null,
            totalInr: null,
        })
    })
})

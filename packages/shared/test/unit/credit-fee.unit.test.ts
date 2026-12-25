import { describe, expect, it } from 'bun:test'

import { CREDIT_FEE_PERCENT, creditFeeInCents, creditPayment, toPaise } from '../../src/credit-fee'

// #668: a 5% fee on top of each credit payment. the server and the web read the same numbers
describe('the fee on a credit payment', () => {
    it('is 5% of the credit amount', () => {
        expect(CREDIT_FEE_PERCENT).toBe(5)
    })

    it('is 5 cents for $1, 50 cents for $10 and $2.50 for $50', () => {
        expect(creditFeeInCents(100)).toBe(5)
        expect(creditFeeInCents(1000)).toBe(50)
        expect(creditFeeInCents(5000)).toBe(250)
    })

    it('is a whole number of cents for every whole dollar from $1 to $50', () => {
        for (let dollars = 1; dollars <= 50; dollars++) {
            expect(creditFeeInCents(dollars * 100)).toBe(dollars * 5)
        }
    })

    it('rounds to the nearest cent, and a half cent goes up', () => {
        // 5% of $12.34 is 61.7 cents, of $12.29 is 61.45 cents, of $1.10 is 5.5 cents
        expect(creditFeeInCents(1234)).toBe(62)
        expect(creditFeeInCents(1229)).toBe(61)
        expect(creditFeeInCents(110)).toBe(6)
        expect(creditFeeInCents(0)).toBe(0)
    })
})

describe('toPaise', () => {
    it('rounds to whole paise', () => {
        expect(toPaise(1000, 92.68)).toBe(92680)
        expect(toPaise(101, 92.685)).toBe(9361)
        expect(toPaise(100, 0.005)).toBe(1)
    })
})

describe('what a credit payment charges', () => {
    it('is the credit amount plus the fee, and the paise of that total', () => {
        expect(creditPayment({ creditInCents: 1000, usdToInrRate: 90 })).toEqual({
            feeInCents: 50,
            totalInCents: 1050,
            amountInPaise: 94500,
        })
        expect(creditPayment({ creditInCents: 100, usdToInrRate: 92.68 })).toEqual({
            feeInCents: 5,
            totalInCents: 105,
            amountInPaise: 9731,
        })
        expect(creditPayment({ creditInCents: 5000, usdToInrRate: 92.68 })).toEqual({
            feeInCents: 250,
            totalInCents: 5250,
            amountInPaise: 486570,
        })
    })

    it('rounds the paise one time, on the total: not the credits and the fee apart', () => {
        // 105 cents at 92.684 is 9731.82 paise. the two parts rounded apart give 9268 + 463
        const { amountInPaise } = creditPayment({ creditInCents: 100, usdToInrRate: 92.684 })
        expect(amountInPaise).toBe(9732)
        expect(amountInPaise).toBe(toPaise(105, 92.684))
        expect(toPaise(100, 92.684) + toPaise(5, 92.684)).toBe(9731)
    })

    it('is whole cents and whole paise for every whole dollar at the default rate', () => {
        for (let dollars = 1; dollars <= 50; dollars++) {
            const { feeInCents, totalInCents, amountInPaise } = creditPayment({
                creditInCents: dollars * 100,
                usdToInrRate: 92.68,
            })
            expect(totalInCents).toBe(dollars * 105)
            expect(totalInCents - feeInCents).toBe(dollars * 100)
            expect(Number.isInteger(amountInPaise)).toBe(true)
        }
    })
})

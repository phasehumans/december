import { describe, expect, test } from 'bun:test'

import { ApiError } from '../src/shared/api/client'
import { apiErrorMessage, errorText } from '../src/shared/lib/apiErrorMessage'
import {
    formatClock,
    formatCount,
    formatCredit,
    formatDateTime,
    formatDay,
    formatInr,
    formatListDate,
    formatMinutes,
    formatSize,
    formatSpan,
    formatTokenCount,
    formatUsd,
} from '../src/shared/lib/format'
import { formatRelativeTime } from '../src/shared/lib/relativeTime'

// review D10: one helper for each format, in place of the copies in the components
describe('shared formats', () => {
    test('formatUsd always shows the cents', () => {
        expect(formatUsd(0)).toBe('$0.00')
        expect(formatUsd(1250)).toBe('$12.50')
        expect(formatUsd(500)).toBe('$5.00')
    })

    test('formatCredit shows cents only when the amount has them', () => {
        expect(formatCredit(500)).toBe('$5')
        expect(formatCredit(250)).toBe('$2.50')
    })

    test('formatInr shows paise only when the amount has them', () => {
        expect(formatInr(94500)).toBe('₹945')
        expect(formatInr(97314)).toBe('₹973.14')
        expect(formatInr(486570)).toBe('₹4,865.70')
        expect(formatInr(9731)).toBe('₹97.31')
    })

    test('formatTokenCount is short', () => {
        expect(formatTokenCount(512)).toBe('512')
        expect(formatTokenCount(84_000)).toBe('84k')
        expect(formatTokenCount(1_230_000)).toBe('1.2M')
    })

    test('formatTokenCount with precise keeps more of the number, for the Usage page', () => {
        expect(formatTokenCount(5_321, { precise: true })).toBe('5,321')
        expect(formatTokenCount(84_000, { precise: true })).toBe('84k')
        expect(formatTokenCount(1_234_567, { precise: true })).toBe('1.23M')
    })
})

describe('apiErrorMessage', () => {
    test('the message of the server, or the fallback', () => {
        expect(apiErrorMessage(new ApiError('this email is already invited', 409), 'Failed.')).toBe(
            'This email is already invited'
        )
        expect(apiErrorMessage(new ApiError('Validation failed', 400), 'Failed.')).toBe('Failed.')
        expect(apiErrorMessage(new Error('socket hang up'), 'Failed.')).toBe('Failed.')
    })

    test('the first field error, as a sentence', () => {
        const error = new ApiError('Validation failed', 400, { email: ['enter a valid email'] })
        expect(apiErrorMessage(error, 'Failed.')).toBe('Enter a valid email')
    })
})

// T14: a failed save never shows the words of the browser
describe('errorText', () => {
    test('a request with no answer gives the fallback', () => {
        for (const words of [
            'Failed to fetch',
            'Load failed',
            'NetworkError when attempting to fetch resource.',
            'Request failed with status 500',
        ]) {
            expect(errorText(new TypeError(words), 'Could not save the secret')).toBe(
                'Could not save the secret'
            )
        }
        expect(
            errorText(new ApiError('Request failed with status 502', 502), 'Could not save')
        ).toBe('Could not save')
        expect(errorText(undefined, 'Could not save')).toBe('Could not save')
    })

    test('the words of the server and of the app stay', () => {
        expect(errorText(new ApiError('A secret with this name exists.', 409), 'x')).toBe(
            'A secret with this name exists.'
        )
        expect(errorText(new Error('The name is too long.'), 'x')).toBe('The name is too long.')
    })

    test('apiErrorMessage gives the fallback for an answer with no message', () => {
        expect(
            apiErrorMessage(new ApiError('Request failed with status 500', 500), 'Failed.')
        ).toBe('Failed.')
    })
})

// X2, T17: the same words in every browser language
describe('dates, times and counts do not follow the browser language', () => {
    const realDate = Date.prototype.toLocaleDateString
    const realTime = Date.prototype.toLocaleTimeString
    const realNumber = Number.prototype.toLocaleString
    const at = new Date(2026, 11, 6, 9, 5)

    test('counts: "1,234,567"', () => {
        expect(formatCount(1_234_567)).toBe('1,234,567')
        expect(formatCount(482_310)).toBe('482,310')
        expect(formatCount(12)).toBe('12')
        expect(formatTokenCount(5_321, { precise: true })).toBe('5,321')
    })

    test('a day is "Dec 6", a time has no zero in front, and both go together', () => {
        expect(formatDay(at)).toBe('Dec 6')
        expect(formatClock(at)).toBe('9:05 AM')
        expect(formatClock(new Date(2026, 11, 6, 14, 2))).toBe('2:02 PM')
        expect(formatDateTime(at)).toBe('Dec 6, 9:05 AM')
        expect(formatDateTime(at.toISOString())).toBe('Dec 6, 9:05 AM')
        expect(formatDateTime('not a date')).toBe('')
    })

    test('every format names its language: none is left to the browser', () => {
        const seen: unknown[] = []
        Date.prototype.toLocaleDateString = function (this: Date, ...args: unknown[]) {
            seen.push(args[0])
            return realDate.apply(this, args as Parameters<typeof realDate>)
        } as typeof realDate
        Date.prototype.toLocaleTimeString = function (this: Date, ...args: unknown[]) {
            seen.push(args[0])
            return realTime.apply(this, args as Parameters<typeof realTime>)
        } as typeof realTime
        Number.prototype.toLocaleString = function (this: number, ...args: unknown[]) {
            seen.push(args[0])
            return realNumber.apply(this, args as Parameters<typeof realNumber>)
        } as typeof realNumber
        try {
            formatCount(1_234_567)
            formatTokenCount(5_321, { precise: true })
            formatDay(at)
            formatClock(at)
            formatDateTime(at)
            formatListDate(at.toISOString())
            formatRelativeTime(new Date(Date.now() - 30 * 86_400_000).toISOString())
        } finally {
            Date.prototype.toLocaleDateString = realDate
            Date.prototype.toLocaleTimeString = realTime
            Number.prototype.toLocaleString = realNumber
        }
        expect(seen.length).toBeGreaterThanOrEqual(7)
        expect(seen.every((language) => language === 'en-US')).toBe(true)
    })

    test('an old date in a list is a day, not "6 Dec"', () => {
        const old = new Date(Date.now() - 30 * 86_400_000)
        expect(formatRelativeTime(old.toISOString())).toBe(formatDay(old))
        expect(formatRelativeTime(new Date(Date.now() - 5 * 60_000).toISOString())).toBe('5m ago')
    })
})

// T18: one way to write a length of time
describe('formatSpan and formatMinutes', () => {
    test('seconds, then minutes and seconds, then hours and minutes', () => {
        expect(formatSpan(40_000)).toBe('40s')
        expect(formatSpan(134_000)).toBe('2m 14s')
        expect(formatSpan(185_000)).toBe('3m 05s')
        expect(formatSpan(65 * 60_000)).toBe('1h 05m')
        expect(formatSpan(-5)).toBe('0s')
    })

    test('whole minutes: "38m", "2h 05m"', () => {
        expect(formatMinutes(38)).toBe('38m')
        expect(formatMinutes(125)).toBe('2h 05m')
        expect(formatMinutes(60)).toBe('1h 00m')
        expect(formatMinutes(-3)).toBe('0m')
    })
})

// T19: a size is in KB, never KiB
describe('formatSize', () => {
    test('B, KB and MB', () => {
        expect(formatSize(512)).toBe('512 B')
        expect(formatSize(1229)).toBe('1.2 KB')
        expect(formatSize(3_565_158)).toBe('3.4 MB')
    })

    test('a whole number has no decimal', () => {
        expect(formatSize(2048)).toBe('2 KB')
        expect(formatSize(5 * 1024 * 1024)).toBe('5 MB')
    })
})

describe('formatListDate', () => {
    const now = new Date('2026-12-09T12:00:00')

    test('a date of this year has no year', () => {
        expect(formatListDate('2026-12-06T10:00:00', now)).toBe('Dec 6')
        expect(formatListDate('2026-01-02T10:00:00', now)).toBe('Jan 2')
    })

    test('an older date keeps its year', () => {
        expect(formatListDate('2025-12-06T10:00:00', now)).toBe('Dec 6, 2025')
    })

    test('text that is not a date gives nothing', () => {
        expect(formatListDate('not a date', now)).toBe('')
    })
})

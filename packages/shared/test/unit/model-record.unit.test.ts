import { describe, expect, it } from 'bun:test'

import {
    creditModelRecords,
    datedCopyBase,
    findModelRecord,
    isNewModel,
    isPickableModel,
    modelStateNote,
    NEW_MODEL_DAYS,
    orderModelRecords,
    pickDefaultModelRecord,
    readModelDate,
    visibleModelRecords,
} from '../../src/model-record'

import type { ModelRecord } from '../../src/model-record'

const DAY_MS = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 16, 12)

const record = (value: string, more: Partial<ModelRecord> = {}): ModelRecord => ({
    label: value,
    value,
    ...more,
})

describe('isNewModel', () => {
    it('is true for a model that came out in the last 30 days', () => {
        expect(NEW_MODEL_DAYS).toBe(30)
        expect(isNewModel('2026-12-16', NOW)).toBe(true)
        expect(isNewModel('2026-12-01', NOW)).toBe(true)
        expect(isNewModel('2026-11-17', NOW)).toBe(true)
    })

    it('is false for an older model', () => {
        expect(isNewModel('2026-11-01', NOW)).toBe(false)
        expect(isNewModel('2025-12-16', NOW)).toBe(false)
    })

    it('is false with no date, a bad date or a date more than a day ahead', () => {
        expect(isNewModel(undefined, NOW)).toBe(false)
        expect(isNewModel('', NOW)).toBe(false)
        expect(isNewModel('not a date', NOW)).toBe(false)
        expect(isNewModel('2026-12-20', NOW)).toBe(false)
    })
})

describe('readModelDate', () => {
    it('reads unix seconds, milliseconds and date text', () => {
        const seconds = Date.UTC(2026, 5, 1) / 1000
        expect(readModelDate(seconds, NOW)).toBe('2026-06-01')
        expect(readModelDate(seconds * 1000, NOW)).toBe('2026-06-01')
        expect(readModelDate(String(seconds), NOW)).toBe('2026-06-01')
        expect(readModelDate('2026-06-01T10:00:00Z', NOW)).toBe('2026-06-01')
    })

    it('gives undefined for a placeholder date', () => {
        expect(readModelDate(0, NOW)).toBeUndefined()
        expect(readModelDate('', NOW)).toBeUndefined()
        expect(readModelDate(null, NOW)).toBeUndefined()
        expect(readModelDate(Date.UTC(2019, 0, 1) / 1000, NOW)).toBeUndefined()
        expect(readModelDate((NOW + 3 * DAY_MS) / 1000, NOW)).toBeUndefined()
    })
})

describe('datedCopyBase', () => {
    it('gives the plain id of a dated or pinned copy', () => {
        expect(datedCopyBase('gpt-4.1-2025-04-14')).toBe('gpt-4.1')
        expect(datedCopyBase('gemini-2.0-flash-001')).toBe('gemini-2.0-flash')
        expect(datedCopyBase('claude-3-haiku-20240307')).toBe('claude-3-haiku')
    })

    it('gives undefined for an id with no date at its end', () => {
        expect(datedCopyBase('gpt-4.1')).toBeUndefined()
        expect(datedCopyBase('claude-opus-5-5')).toBeUndefined()
    })
})

describe('orderModelRecords', () => {
    it('puts the newest first and the models with no date after the dated ones', () => {
        const ordered = orderModelRecords(
            [
                record('no-date-a'),
                record('old', { added: '2025-01-10' }),
                record('newest', { added: '2026-12-10' }),
                record('no-date-b'),
                record('middle', { added: '2026-03-02' }),
            ],
            NOW
        )
        expect(ordered.map((r) => r.value)).toEqual([
            'newest',
            'middle',
            'old',
            'no-date-a',
            'no-date-b',
        ])
    })

    it('puts the models that cannot be picked last, in the same order rules', () => {
        const ordered = orderModelRecords(
            [
                record('retired-new', { added: '2026-12-12', state: 'retired' }),
                record('no-tools', { state: 'no_tools' }),
                record('usable-old', { added: '2024-05-01' }),
                record('off-plan', { added: '2026-12-14', state: 'off_plan' }),
                record('usable-no-date'),
            ],
            NOW
        )
        expect(ordered.map((r) => r.value)).toEqual([
            'usable-old',
            'usable-no-date',
            'off-plan',
            'retired-new',
            'no-tools',
        ])
    })

    it('sets isNew from the release day, and removes a wrong isNew', () => {
        const ordered = orderModelRecords(
            [
                record('fresh', { added: '2026-12-10' }),
                record('stale', { added: '2026-01-10', isNew: true }),
                record('unknown', { isNew: true }),
            ],
            NOW
        )
        expect(ordered.find((r) => r.value === 'fresh')!.isNew).toBe(true)
        expect(ordered.find((r) => r.value === 'stale')!.isNew).toBeUndefined()
        expect(ordered.find((r) => r.value === 'unknown')!.isNew).toBeUndefined()
    })

    it('marks a dated copy only when the plain id is in the list', () => {
        const ordered = orderModelRecords(
            [
                record('gpt-4.1'),
                record('gpt-4.1-2025-04-14'),
                record('gpt-4o-2024-08-06', { copyOf: 'gpt-4o' }),
            ],
            NOW
        )
        expect(ordered.find((r) => r.value === 'gpt-4.1')!.copyOf).toBeUndefined()
        expect(ordered.find((r) => r.value === 'gpt-4.1-2025-04-14')!.copyOf).toBe('gpt-4.1')
        // gpt-4o is not listed, so its dated copy is a row of its own
        expect(ordered.find((r) => r.value === 'gpt-4o-2024-08-06')!.copyOf).toBeUndefined()
    })

    it('does not change the list it is given', () => {
        const input = [record('b'), record('a', { added: '2026-12-10' })]
        orderModelRecords(input, NOW)
        expect(input.map((r) => r.value)).toEqual(['b', 'a'])
        expect(input[1]!.isNew).toBeUndefined()
    })
})

describe('visibleModelRecords', () => {
    const records = [
        record('gpt-4.1', { label: 'GPT-4.1' }),
        record('gpt-4.1-2025-04-14', { label: 'GPT-4.1 (April)', copyOf: 'gpt-4.1' }),
        record('gpt-4.1-2025-06-01', { label: 'GPT-4.1 (June)', copyOf: 'gpt-4.1' }),
        record('o4-mini', { label: 'o4 mini' }),
    ]

    it('hides the dated copies when there is no search text', () => {
        expect(visibleModelRecords(records).map((r) => r.value)).toEqual(['gpt-4.1', 'o4-mini'])
        expect(visibleModelRecords(records, '   ').map((r) => r.value)).toEqual([
            'gpt-4.1',
            'o4-mini',
        ])
    })

    it('keeps the dated copy that is the model in use', () => {
        expect(visibleModelRecords(records, '', 'gpt-4.1-2025-06-01').map((r) => r.value)).toEqual([
            'gpt-4.1',
            'gpt-4.1-2025-06-01',
            'o4-mini',
        ])
    })

    it('finds every model with a search, by label or id, in any letter case', () => {
        expect(visibleModelRecords(records, 'GPT-4.1').map((r) => r.value)).toEqual([
            'gpt-4.1',
            'gpt-4.1-2025-04-14',
            'gpt-4.1-2025-06-01',
        ])
        expect(visibleModelRecords(records, 'april').map((r) => r.value)).toEqual([
            'gpt-4.1-2025-04-14',
        ])
        expect(visibleModelRecords(records, '2025-06').map((r) => r.value)).toEqual([
            'gpt-4.1-2025-06-01',
        ])
        expect(visibleModelRecords(records, 'nothing')).toEqual([])
    })
})

describe('grey rows', () => {
    it('a record with a state cannot be picked and has a short reason', () => {
        expect(isPickableModel({})).toBe(true)
        expect(modelStateNote({})).toBeUndefined()
        const notes: Record<string, string> = {
            off_plan: 'not in your plan',
            no_tools: 'no tools',
            retired: 'retired',
            unavailable: 'not available',
        }
        for (const [state, note] of Object.entries(notes)) {
            const row = { state: state as ModelRecord['state'] }
            expect(isPickableModel(row)).toBe(false)
            expect(modelStateNote(row)).toBe(note)
        }
    })
})

describe('findModelRecord', () => {
    const records = [record('gpt-5.5', { aliases: ['gpt-5.5-preview'] }), record('o4-mini')]

    it('finds a record by id or by an older id, in any letter case', () => {
        expect(findModelRecord(records, 'GPT-5.5')?.value).toBe('gpt-5.5')
        expect(findModelRecord(records, ' gpt-5.5-preview ')?.value).toBe('gpt-5.5')
    })

    it('gives undefined for an unknown id, an empty id or no list', () => {
        expect(findModelRecord(records, 'nope')).toBeUndefined()
        expect(findModelRecord(records, '')).toBeUndefined()
        expect(findModelRecord(undefined, 'gpt-5.5')).toBeUndefined()
    })
})

describe('pickDefaultModelRecord', () => {
    it('takes the newest model that can be picked and can call tools', () => {
        const picked = pickDefaultModelRecord([
            record('grey-newest', { added: '2026-12-15', state: 'off_plan' }),
            record('no-tools-new', { added: '2026-12-14', tools: false }),
            record('deprecated-new', { added: '2026-12-13', deprecated: true }),
            record('good', { added: '2026-10-01' }),
            record('older', { added: '2025-10-01' }),
        ])
        expect(picked?.value).toBe('good')
    })

    it('never takes an excluded model', () => {
        const picked = pickDefaultModelRecord(
            [record('good', { added: '2026-10-01' }), record('older', { added: '2025-10-01' })],
            ['GOOD']
        )
        expect(picked?.value).toBe('older')
    })

    it('gives undefined when every model is grey', () => {
        expect(pickDefaultModelRecord([record('a', { state: 'retired' })])).toBeUndefined()
    })
})

describe('creditModelRecords', () => {
    it('is the four credits models, the default first, with short names', () => {
        const records = creditModelRecords()
        expect(records.map((r) => r.value)).toEqual([
            'claude-opus-5-5',
            'claude-fable-5-2',
            'claude-sonnet-5-5',
            'claude-haiku-5-5',
        ])
        expect(records.map((r) => r.label)).toEqual([
            'Opus 5.5',
            'Fable 5.2',
            'Sonnet 5.5',
            'Haiku 5.5',
        ])
        for (const r of records) {
            expect(r.tools).toBe(true)
            expect(r.state).toBeUndefined()
            expect(r.levels!.length).toBeGreaterThan(0)
            expect(r.levels).toContain(r.defaultLevel!)
        }
    })
})

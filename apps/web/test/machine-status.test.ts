import { describe, expect, test } from 'bun:test'

import { machineStatusOf } from '../src/features/preview/lib/machineStatus'

describe('the computer state of a session', () => {
    test('from sandboxStatus, else the run state', () => {
        expect(machineStatusOf({ sandboxStatus: 'STARTING' })).toBe('starting')
        expect(machineStatusOf({ sandboxStatus: 'PAUSED' })).toBe('paused')
        expect(machineStatusOf({ sandboxStatus: 'RUNNING' })).toBe('ready')
        expect(machineStatusOf({ sandboxStatus: 'STOPPED', vmStatus: 'RUNNING' })).toBe('none')
        expect(machineStatusOf({ vmStatus: 'PROVISIONING' })).toBe('starting')
        expect(machineStatusOf(null)).toBe('none')
    })
})

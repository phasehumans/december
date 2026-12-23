import { describe, expect, it } from 'bun:test'

import { env } from '../../src/env'
import sessionCommandRouter from '../../src/modules/sessioncommand/sessioncommand.routes'

type RouteLayer = {
    route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: unknown }> }
}

/** the first handler of a route: its rate limiter */
const limiterOf = (method: string, path: string) => {
    const layer = (sessionCommandRouter.stack as unknown as RouteLayer[]).find(
        (item) => item.route?.path === path && item.route.methods[method]
    )
    expect(layer?.route?.stack).toHaveLength(2)
    return layer!.route!.stack[0]!.handle
}

// #664 (w7): one open Terminal tab polls 36 times a minute
describe('the limits of the machine commands', () => {
    it('the process list and the logs share a limit of their own', () => {
        const poll = limiterOf('get', '/:id/tasks')
        expect(limiterOf('get', '/:id/tasks/:pid/log')).toBe(poll)

        const command = limiterOf('get', '/:id/files')
        expect(command).not.toBe(poll)
        expect(limiterOf('get', '/:id/files/search')).toBe(command)
        expect(limiterOf('post', '/:id/tasks/:pid/stop')).toBe(command)
    })

    it('leaves room for several tabs', () => {
        expect(env.RATE_LIMIT_MACHINE_POLL).toBeGreaterThanOrEqual(36 * 4)
    })
})

import { describe, it, expect } from 'bun:test'

import { toWalletTurnModel } from '../../src/modules/session/session.utils'
import { AppError } from '../../src/shared/appError'

/** the error a call throws, or null */
const errorOf = (run: () => unknown): unknown => {
    try {
        run()
        return null
    } catch (error) {
        return error
    }
}

describe('the model of a December credits turn (toWalletTurnModel)', () => {
    describe('a picked model', () => {
        it('keeps each model the prompt box lists on credits, on Anthropic', () => {
            for (const model of [
                'claude-opus-5-5',
                'claude-fable-5-2',
                'claude-sonnet-5-5',
                'claude-haiku-5-5',
            ]) {
                expect(toWalletTurnModel({ model })).toEqual({ model, provider: 'anthropic' })
            }
        })

        it('reads a provider prefix and capital letters as the plain model id', () => {
            expect(toWalletTurnModel({ model: 'anthropic/claude-opus-5-5' })).toEqual({
                model: 'claude-opus-5-5',
                provider: 'anthropic',
            })
            expect(toWalletTurnModel({ model: 'Claude-Haiku-5-5' })).toEqual({
                model: 'claude-haiku-5-5',
                provider: 'anthropic',
            })
        })

        it('keeps another Claude model that has a price (the cli may ask for one)', () => {
            expect(toWalletTurnModel({ model: 'claude-sonnet-4-6' })).toEqual({
                model: 'claude-sonnet-4-6',
                provider: 'anthropic',
            })
        })

        it('reads auto and december-auto as Claude Opus 5.5', () => {
            for (const model of ['auto', 'december-auto']) {
                expect(toWalletTurnModel({ model })).toEqual({
                    model: 'claude-opus-5-5',
                    provider: 'anthropic',
                })
            }
        })

        it('wins over the model saved on the session', () => {
            expect(
                toWalletTurnModel({ model: 'claude-haiku-5-5', savedModel: 'claude-opus-5-5' })
            ).toEqual({ model: 'claude-haiku-5-5', provider: 'anthropic' })
        })

        it('of another provider is refused with a 400 that names the model', () => {
            for (const model of [
                'gpt-4o',
                'openai/gpt-5.1',
                'gemini-2.5-pro',
                'google/gemini-3.6-flash',
                'deepseek-chat',
            ]) {
                const error = errorOf(() => toWalletTurnModel({ model }))
                expect(error).toBeInstanceOf(AppError)
                expect((error as AppError).statusCode).toBe(400)
                expect((error as AppError).message).toContain('Claude')
                expect((error as AppError).message).toContain(`"${model}"`)
            }
        })

        it('is refused even when a Claude model is saved on the session', () => {
            const error = errorOf(() =>
                toWalletTurnModel({ model: 'gpt-4o', savedModel: 'claude-opus-5-5' })
            )
            expect((error as AppError).statusCode).toBe(400)
        })

        it('that looks like Claude but has no price is refused', () => {
            const error = errorOf(() => toWalletTurnModel({ model: 'claude-made-up-9' }))
            expect(error).toBeInstanceOf(AppError)
            expect((error as AppError).statusCode).toBe(400)
        })
    })

    describe('no picked model', () => {
        it('takes the Claude model saved on the session', () => {
            expect(toWalletTurnModel({ savedModel: 'claude-sonnet-5-5' })).toEqual({
                model: 'claude-sonnet-5-5',
                provider: 'anthropic',
            })
            expect(toWalletTurnModel({ savedModel: 'anthropic/claude-haiku-5-5' })).toEqual({
                model: 'claude-haiku-5-5',
                provider: 'anthropic',
            })
        })

        it('reads an empty picked model as no pick', () => {
            expect(toWalletTurnModel({ model: '', savedModel: 'claude-sonnet-5-5' })).toEqual({
                model: 'claude-sonnet-5-5',
                provider: 'anthropic',
            })
        })

        it('takes Claude Opus 5.5 when nothing is saved', () => {
            expect(toWalletTurnModel({})).toEqual({
                model: 'claude-opus-5-5',
                provider: 'anthropic',
            })
        })

        it('gives a saved model of another provider way to Claude Opus 5.5, with no error', () => {
            // an own-key turn before, or the models of the old fast and deep
            for (const savedModel of ['gpt-5.1', 'gemini-2.5-flash', 'gemini-2.5-pro']) {
                expect(toWalletTurnModel({ savedModel })).toEqual({
                    model: 'claude-opus-5-5',
                    provider: 'anthropic',
                })
            }
        })

        it('reads a saved value that is not a model id as nothing saved', () => {
            for (const savedModel of [null, undefined, '', 42, { id: 'claude-opus-5-5' }]) {
                expect(toWalletTurnModel({ savedModel })).toEqual({
                    model: 'claude-opus-5-5',
                    provider: 'anthropic',
                })
            }
        })
    })
})

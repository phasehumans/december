import { describe, it, expect } from 'bun:test'

import {
    signupSchema,
    verifySignupSchema,
    loginSchema,
    resetPasswordSchema,
    googleAuthSchema,
    githubAuthSchema,
    pollDeviceTokenSchema,
    verifyUserCodeSchema,
} from '../../src/modules/auth/auth.schema'

describe('Auth Schema - Unit Tests', () => {
    describe('signupSchema', () => {
        it('should pass with a valid email and password and normalize the email', () => {
            const result = signupSchema.safeParse({
                email: '  Test@Example.com ',
                password: 'password-123',
            })
            expect(result.success).toBe(true)
            expect(result.data?.email).toBe('test@example.com')
        })

        it('should fail with an invalid email or no password', () => {
            expect(
                signupSchema.safeParse({ email: 'not-an-email', password: 'password-123' }).success
            ).toBe(false)
            expect(signupSchema.safeParse({ email: 'test@example.com' }).success).toBe(false)
        })

        it('should take 8 characters up to 72 bytes', () => {
            const parse = (password: string) =>
                signupSchema.safeParse({ email: 'test@example.com', password }).success
            expect(parse('1234567')).toBe(false)
            expect(parse('12345678')).toBe(true)
            expect(parse('a'.repeat(72))).toBe(true)
            expect(parse('a'.repeat(73))).toBe(false)
            // 4 bytes each: 18 of them is 72 bytes, 19 is too many
            expect(parse('😀'.repeat(18))).toBe(true)
            expect(parse('😀'.repeat(19))).toBe(false)
        })
    })

    describe('loginSchema', () => {
        it('should not apply the sign-up rules to a log-in password', () => {
            expect(
                loginSchema.safeParse({ email: 'test@example.com', password: 'short' }).success
            ).toBe(true)
            expect(loginSchema.safeParse({ email: 'test@example.com', password: '' }).success).toBe(
                false
            )
        })
    })

    describe('verifySignupSchema and resetPasswordSchema', () => {
        it('should pass with a valid email and 6-digit code', () => {
            const valid = { email: 'test@example.com', otp: '123456' }
            expect(verifySignupSchema.safeParse(valid).success).toBe(true)
            expect(
                resetPasswordSchema.safeParse({ ...valid, newPassword: 'password-123' }).success
            ).toBe(true)
        })

        it('should fail if the code is not exactly 6 digits', () => {
            for (const otp of ['12345', '1234567', '12ab56', '']) {
                expect(
                    verifySignupSchema.safeParse({ email: 'test@example.com', otp }).success
                ).toBe(false)
            }
        })
    })

    describe('googleAuthSchema', () => {
        it('should pass if code is provided', () => {
            expect(googleAuthSchema.safeParse({ code: 'google-code-123' }).success).toBe(true)
        })

        it('should pass if credential is provided', () => {
            expect(
                googleAuthSchema.safeParse({ credential: 'google-jwt-credential' }).success
            ).toBe(true)
        })

        it('should fail if neither code nor credential is provided', () => {
            expect(googleAuthSchema.safeParse({}).success).toBe(false)
        })
    })

    describe('githubAuthSchema', () => {
        it('should pass if code is provided', () => {
            expect(githubAuthSchema.safeParse({ code: 'github-code-123' }).success).toBe(true)
        })

        it('should fail if code is missing or empty', () => {
            expect(githubAuthSchema.safeParse({ code: '' }).success).toBe(false)
            expect(githubAuthSchema.safeParse({}).success).toBe(false)
        })
    })

    describe('pollDeviceTokenSchema & verifyUserCodeSchema', () => {
        it('pollDeviceTokenSchema requires non-empty deviceCode', () => {
            expect(pollDeviceTokenSchema.safeParse({ deviceCode: 'dev-123' }).success).toBe(true)
            expect(pollDeviceTokenSchema.safeParse({ deviceCode: '' }).success).toBe(false)
        })

        it('verifyUserCodeSchema requires non-empty userCode', () => {
            expect(verifyUserCodeSchema.safeParse({ userCode: 'ABCD-1234' }).success).toBe(true)
            expect(verifyUserCodeSchema.safeParse({ userCode: '' }).success).toBe(false)
        })
    })
})

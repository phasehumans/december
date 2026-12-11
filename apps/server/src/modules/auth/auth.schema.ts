import { z } from 'zod'

// the code of an invite link (#638), sent by a sign-up. a value that cannot be a code is
// dropped: a sign-up never fails for it
const referralCodeSchema = z.string().trim().min(1).max(64).optional().catch(undefined)

const emailSchema = z
    .string({ message: 'Enter your email address.' })
    .trim()
    .toLowerCase()
    .email('Enter a valid email address.')

const otpSchema = z
    .string({ message: 'Enter the 6-digit code.' })
    .regex(/^\d{6}$/, 'Enter the 6-digit code.')

// bcrypt reads only the first 72 bytes, so a longer password is refused instead of cut short
// field is a sentence start: 'Password', 'New password'
export const passwordSchema = (field: string) =>
    z
        .string({ message: `Enter a ${field.toLowerCase()}.` })
        .min(8, `${field} needs at least 8 characters.`)
        .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, {
            message: `${field} is too long.`,
        })

export const signupSchema = z.object({
    email: emailSchema,
    password: passwordSchema('Password'),
})

export const verifySignupSchema = z.object({
    email: emailSchema,
    otp: otpSchema,
    referralCode: referralCodeSchema,
})

// a log-in checks the password against the stored hash, so only presence and size are checked
export const loginSchema = z.object({
    email: emailSchema,
    password: z
        .string({ message: 'Enter your password.' })
        .min(1, 'Enter your password.')
        .max(256, 'Wrong email or password.'),
})

export const forgotPasswordRequestSchema = z.object({
    email: emailSchema,
})

export const forgotPasswordVerifySchema = z.object({
    email: emailSchema,
    otp: otpSchema,
})

export const resetPasswordSchema = z.object({
    email: emailSchema,
    otp: otpSchema,
    newPassword: passwordSchema('New password'),
})

export const googleAuthSchema = z
    .object({
        code: z.string().min(1).optional(),
        credential: z.string().min(1).optional(),
        referralCode: referralCodeSchema,
    })
    .refine((data) => data.code || data.credential, {
        message: 'Google sign-in failed. Try again.',
    })

export const githubAuthSchema = z.object({
    code: z
        .string({ message: 'GitHub sign-in failed. Try again.' })
        .min(1, 'GitHub sign-in failed. Try again.'),
    referralCode: referralCodeSchema,
})

export const pollDeviceTokenSchema = z.object({
    deviceCode: z.string({ message: 'device code is required' }).min(1, 'device code is required'),
})

export const verifyUserCodeSchema = z.object({
    userCode: z.string({ message: 'user code is required' }).min(1, 'user code is required'),
})

export const getDeviceStatusSchema = z.object({
    code: z.string().optional(),
})

export const signedInSessionParamSchema = z.object({
    id: z.string({ message: 'session id is required' }).uuid('session id is not valid'),
})

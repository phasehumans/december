import { z } from 'zod'

// the code of an invite link (#638), sent by a sign-up. a value that cannot be a code is
// dropped: a sign-up never fails for it
const referralCodeSchema = z.string().trim().min(1).max(64).optional().catch(undefined)

const emailSchema = z
    .string({ message: 'email is required' })
    .trim()
    .toLowerCase()
    .email('please enter a valid email address')

const otpSchema = z
    .string({ message: 'code is required' })
    .regex(/^\d{6}$/, 'code must be exactly 6 digits')

// bcrypt reads only the first 72 bytes, so a longer password is refused instead of cut short
export const passwordSchema = (field: string) =>
    z
        .string({ message: `${field} is required` })
        .min(8, `${field} must be at least 8 characters`)
        .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, {
            message: `${field} is too long`,
        })

export const signupSchema = z.object({
    email: emailSchema,
    password: passwordSchema('password'),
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
        .string({ message: 'password is required' })
        .min(1, 'password is required')
        .max(256, 'invalid email or password'),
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
    newPassword: passwordSchema('new password'),
})

export const googleAuthSchema = z
    .object({
        code: z.string().min(1).optional(),
        credential: z.string().min(1).optional(),
        referralCode: referralCodeSchema,
    })
    .refine((data) => data.code || data.credential, {
        message: 'either code or credential must be provided',
    })

export const githubAuthSchema = z.object({
    code: z
        .string({ message: 'authorization code is required' })
        .min(1, 'authorization code is required'),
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

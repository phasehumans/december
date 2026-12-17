import type { JobsOptions } from 'bullmq'

export type OtpType = 'signup' | 'password_reset'

export type SendOtpEmailParams = {
    to: string
    otp: string
    type?: OtpType
}

export type SendOtpJobData = {
    type: 'otp'
    to: string
    otp: string
    otpType?: OtpType
}

export type SendMessageEmailParams = {
    to: string
    subject: string
    // plain text, rendered into the december email layout
    body: string
    heading?: string
    button?: { label: string; url: string }
    // a small grey line under the button
    note?: string
    footerLinks?: Array<{ label: string; url: string }>
}

export type SendMessageJobData = {
    type: 'message'
    to: string
    subject: string
    html: string
    text: string
}

export type EmailJobData = SendOtpJobData | SendMessageJobData

export type ProcessEmailJobResult = {
    success: boolean
    messageId?: string
    error?: string
}

export type EmailQueueOptions = JobsOptions

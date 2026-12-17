import { env } from '../../../env'

import {
    emailCode,
    emailHeading,
    emailNote,
    emailParagraph,
    renderBaseEmail,
} from './base.template'

// 'signup' is a new user verifying their email, 'password_reset' is a user who forgot their password.
export type OtpType = 'signup' | 'password_reset'

const OTP_COPY: Record<
    OtpType,
    { subject: string; codeLabel: string; heading: string; description: string; notice: string }
> = {
    signup: {
        subject: 'Your December verification code',
        codeLabel: 'Your verification code',
        heading: 'Verify your email',
        description: 'Use the code below to finish creating your December account.',
        notice: 'If you didn’t try to sign up for December, you can safely ignore this email.',
    },
    password_reset: {
        subject: 'Your December password reset code',
        codeLabel: 'Your reset code',
        heading: 'Reset your password',
        description: 'Use the code below to set a new password for your December account.',
        notice: 'If you didn’t ask to reset your password, you can safely ignore this email. Your password stays the same.',
    },
}

export interface RenderOtpEmailOptions {
    otp: string
    type?: OtpType
    supportEmail: string
    webUrl: string
}

export interface RenderedEmail {
    subject: string
    html: string
    text: string
}

export const renderOtpEmail = ({
    otp,
    type = 'signup',
    supportEmail,
    webUrl,
}: RenderOtpEmailOptions): RenderedEmail => {
    const copy = OTP_COPY[type] ?? OTP_COPY.signup
    const subject = `${copy.subject}: ${otp}`
    const minutes = env.LOGIN_CODE_TTL_MINUTES
    const validFor = `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
    const previewText = `${copy.codeLabel} is ${otp}. Valid for ${validFor}.`
    const heading = copy.heading
    const description = copy.description
    const securityNotice = copy.notice

    const htmlContent = [
        emailHeading(heading),
        emailParagraph(description),
        emailCode(otp),
        emailNote(`This code expires in ${validFor}. ${securityNotice}`),
    ].join('\n')

    const html = renderBaseEmail({
        previewText,
        content: htmlContent,
        supportEmail,
        webUrl,
    })

    const text = `${heading}

${description}

${copy.codeLabel}: ${otp}

This code expires in ${validFor}.

${securityNotice}

---
December: ${webUrl}
${supportEmail}`

    return {
        subject,
        html,
        text,
    }
}

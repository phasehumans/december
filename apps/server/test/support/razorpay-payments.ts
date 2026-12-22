import { prisma } from '@december/database'
import { spyOn } from 'bun:test'

import { razorpay } from '../../src/config/razorpay'

// razorpay.payments for tests: no test calls razorpay. A test says what razorpay has for a
// payment id. Verify reads it with payments.fetch and captures it with payments.capture (#653).

type PaymentStatus = 'created' | 'authorized' | 'captured' | 'refunded' | 'failed'

type FakePayment = {
    orderId: string
    /** captured when not given */
    status?: PaymentStatus
    /** paise. The amount of the saved order when not given */
    amount?: number
    currency?: string
    /**
     * what the capture call does to an authorized payment:
     * - 'refused': razorpay answers an error and the payment stays authorized
     * - 'raced': razorpay's own auto-capture took the payment first, so the call fails
     */
    onCapture?: 'refused' | 'raced'
}

const razorpayError = (description: string) => ({
    statusCode: 400,
    error: { code: 'BAD_REQUEST_ERROR', description },
})

export const fakeRazorpayPayments = () => {
    const payments = new Map<string, FakePayment>()
    let down = false

    const read = async (paymentId: string) => {
        if (down) throw { statusCode: 502, error: { description: 'razorpay is down' } }
        const payment = payments.get(paymentId)
        if (!payment) throw razorpayError('The id provided does not exist')

        let amount = payment.amount
        if (amount === undefined) {
            const row = await prisma.walletTransaction.findFirst({
                where: { providerOrderId: payment.orderId },
            })
            amount = (row?.metadata as { amountInPaise?: number } | null)?.amountInPaise ?? 0
        }
        const status = payment.status ?? 'captured'
        return {
            id: paymentId,
            entity: 'payment',
            order_id: payment.orderId,
            amount,
            currency: payment.currency ?? 'INR',
            status,
            captured: status === 'captured',
        }
    }

    const fetch = spyOn(razorpay.payments, 'fetch').mockImplementation(((paymentId: string) =>
        read(paymentId)) as any)

    const capture = spyOn(razorpay.payments, 'capture').mockImplementation((async (
        paymentId: string
    ) => {
        const payment = payments.get(paymentId)
        if (!payment) throw razorpayError('The id provided does not exist')
        if (payment.onCapture === 'raced') {
            payment.status = 'captured'
            throw razorpayError('This payment has already been captured')
        }
        if (payment.onCapture === 'refused') {
            throw razorpayError('The payment could not be captured')
        }
        if (payment.status !== 'authorized') {
            throw razorpayError('This payment has already been captured')
        }
        payment.status = 'captured'
        return read(paymentId)
    }) as any)

    return {
        fetch,
        capture,
        /** razorpay has this payment: captured, for the amount of the order, unless told */
        set: (paymentId: string, payment: FakePayment) => {
            payments.set(paymentId, { ...payment })
        },
        /** every call to razorpay fails, as when it cannot be reached */
        setDown: (value: boolean) => {
            down = value
        },
        restore: () => {
            fetch.mockRestore()
            capture.mockRestore()
        },
    }
}

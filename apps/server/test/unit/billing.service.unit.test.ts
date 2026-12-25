import crypto from 'crypto'

import { describe, it, expect } from 'bun:test'

import { razorpay } from '../../src/config/razorpay'
import { billingRepository } from '../../src/modules/billing/billing.repository'
import { billingService } from '../../src/modules/billing/billing.service'
import { notificationService } from '../../src/modules/notification/notification.service'
import { AppError } from '../../src/shared/appError'

describe('Billing Service - Unit Tests', () => {
    describe('getOverview', () => {
        it('should throw AppError 404 if user not found', async () => {
            const originalFindUser = billingRepository.findUserForOverview
            billingRepository.findUserForOverview = (async () => null) as any

            try {
                await expect(
                    billingService.getOverview({ userId: 'user-not-exist' })
                ).rejects.toThrow(new AppError('user not found', 404))
            } finally {
                billingRepository.findUserForOverview = originalFindUser
            }
        })

        it('answers only the balance, the start date, the rate and the free credits', async () => {
            const originalFindUser = billingRepository.findUserForOverview

            const mockCreatedAt = new Date('2026-01-01T00:00:00.000Z')
            billingRepository.findUserForOverview = (async () => ({
                id: 'user-1',
                creditBalance: 5000,
                createdAt: mockCreatedAt,
            })) as any

            try {
                const res = await billingService.getOverview({ userId: 'user-1' })
                expect(res).toEqual({
                    creditBalance: 5000,
                    createdAt: mockCreatedAt,
                    usdToInrRate: 95.26,
                    freeCreditsInCents: 500,
                    minSessionStartInCents: 50,
                    // the free plan is off in the test env
                    freePlanAvailable: false,
                })
            } finally {
                billingRepository.findUserForOverview = originalFindUser
            }
        })
    })

    describe('createRazorpayOrder', () => {
        it('should create Razorpay order in INR paise and record wallet transaction', async () => {
            process.env.RAZORPAY_KEY_ID = 'rzp_test_key_123'
            const originalOrdersCreate = razorpay.orders.create
            const originalCreateTx = billingRepository.createWalletTransaction

            let createdOrderPayload: any = null
            let createdTxPayload: any = null

            razorpay.orders.create = (async (data: any) => {
                createdOrderPayload = data
                return {
                    id: 'order_rzp_12345',
                    amount: data.amount,
                    currency: 'INR',
                }
            }) as any

            billingRepository.createWalletTransaction = (async (data: any) => {
                createdTxPayload = data
                return { id: 'tx-new', ...data }
            }) as any

            try {
                const res = await billingService.createRazorpayOrder({
                    userId: 'user-1',
                    amountInCents: 2000, // $20 USD
                })

                // $20 and the 5% fee of $1 (#668): $21 * 95.26 INR = 2000.46 INR = 200046 Paise
                expect(createdOrderPayload.amount).toBe(200046)
                expect(createdOrderPayload.currency).toBe('INR')
                // the note and the saved row keep the credits: the wallet gets $20
                expect(createdOrderPayload.notes).toEqual({
                    userId: 'user-1',
                    amountInCents: '2000',
                    feeInCents: '100',
                })
                expect(createdTxPayload.amountInCents).toBe(2000)
                expect(createdTxPayload.providerOrderId).toBe('order_rzp_12345')
                expect(createdTxPayload.metadata).toEqual({
                    amountInPaise: 200046,
                    usdToInrRate: 95.26,
                    feeInCents: 100,
                })

                expect(res.keyId).toBe('rzp_test_key_123')
                expect(res.orderId).toBe('order_rzp_12345')
                expect(res.amount).toBe(200046)
                expect(res.usdToInrRate).toBe(95.26)
            } finally {
                razorpay.orders.create = originalOrdersCreate
                billingRepository.createWalletTransaction = originalCreateTx
            }
        })

        it('should handle USD_TO_INR_RATE override via process.env', async () => {
            process.env.RAZORPAY_KEY_ID = 'rzp_test_key_123'
            const originalEnvRate = process.env.USD_TO_INR_RATE
            process.env.USD_TO_INR_RATE = '100.0'

            const originalOrdersCreate = razorpay.orders.create
            const originalCreateTx = billingRepository.createWalletTransaction

            let createdAmount = 0
            razorpay.orders.create = (async (data: any) => {
                createdAmount = data.amount
                return {
                    id: 'order_rzp_override',
                    amount: data.amount,
                    currency: 'INR',
                }
            }) as any
            billingRepository.createWalletTransaction = (async (data: any) => ({
                id: 'tx-override',
                ...data,
            })) as any

            try {
                const res = await billingService.createRazorpayOrder({
                    userId: 'user-1',
                    amountInCents: 1500, // $15 USD
                })

                // $15 and the 5% fee of $0.75: $15.75 * 100 = 1575.0 INR = 157500 Paise
                expect(createdAmount).toBe(157500)
                expect(res.amount).toBe(157500)
                expect(res.usdToInrRate).toBe(100.0)
            } finally {
                razorpay.orders.create = originalOrdersCreate
                billingRepository.createWalletTransaction = originalCreateTx
                if (originalEnvRate !== undefined) {
                    process.env.USD_TO_INR_RATE = originalEnvRate
                } else {
                    delete process.env.USD_TO_INR_RATE
                }
            }
        })

        it('should throw AppError 502 with authentication message if Razorpay returns 401 error', async () => {
            const originalOrdersCreate = razorpay.orders.create
            razorpay.orders.create = (async () => {
                const err: any = new Error('Unauthorized')
                err.statusCode = 401
                err.error = { description: 'Authentication failed' }
                throw err
            }) as any

            try {
                await expect(
                    billingService.createRazorpayOrder({
                        userId: 'user-1',
                        amountInCents: 1000,
                    })
                ).rejects.toThrow(
                    new AppError(
                        'Payment gateway authentication failed. Please verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET credentials.',
                        502
                    )
                )
            } finally {
                razorpay.orders.create = originalOrdersCreate
            }
        })

        it('should throw AppError 502 if Razorpay returns timeout or generic error', async () => {
            const originalOrdersCreate = razorpay.orders.create
            razorpay.orders.create = (async () => {
                throw new Error('Gateway timeout')
            }) as any

            try {
                await expect(
                    billingService.createRazorpayOrder({
                        userId: 'user-1',
                        amountInCents: 1000,
                    })
                ).rejects.toThrow(
                    new AppError('Failed to create payment order: Gateway timeout', 502)
                )
            } finally {
                razorpay.orders.create = originalOrdersCreate
            }
        })
    })

    describe('verifyRazorpayPayment', () => {
        it('should throw AppError 400 if HMAC signature is invalid', async () => {
            process.env.RAZORPAY_KEY_SECRET = 'secret_123'

            await expect(
                billingService.verifyRazorpayPayment({
                    userId: 'user-1',
                    razorpay_order_id: 'order_1',
                    razorpay_payment_id: 'pay_1',
                    razorpay_signature: 'invalid_sig',
                })
            ).rejects.toThrow(new AppError('invalid razorpay signature', 400))
        })

        it('should throw AppError 404 if transaction order is missing in DB', async () => {
            const secret = 'secret_123'
            process.env.RAZORPAY_KEY_SECRET = secret

            const orderId = 'order_1'
            const paymentId = 'pay_1'
            const signature = crypto
                .createHmac('sha256', secret)
                .update(`${orderId}|${paymentId}`)
                .digest('hex')

            const originalFindTx = billingRepository.findWalletTransactionByOrderId
            billingRepository.findWalletTransactionByOrderId = (async () => null) as any

            try {
                await expect(
                    billingService.verifyRazorpayPayment({
                        userId: 'user-1',
                        razorpay_order_id: orderId,
                        razorpay_payment_id: paymentId,
                        razorpay_signature: signature,
                    })
                ).rejects.toThrow(new AppError('transaction order not found', 404))
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFindTx
            }
        })

        it('should throw AppError 403 if transaction belongs to a different user', async () => {
            const secret = 'secret_123'
            process.env.RAZORPAY_KEY_SECRET = secret

            const orderId = 'order_1'
            const paymentId = 'pay_1'
            const signature = crypto
                .createHmac('sha256', secret)
                .update(`${orderId}|${paymentId}`)
                .digest('hex')

            const originalFindTx = billingRepository.findWalletTransactionByOrderId
            billingRepository.findWalletTransactionByOrderId = (async () => ({
                id: 'tx-1',
                userId: 'user-2', // Different user!
                status: 'PENDING',
                amountInCents: 2000,
            })) as any

            try {
                await expect(
                    billingService.verifyRazorpayPayment({
                        userId: 'user-1',
                        razorpay_order_id: orderId,
                        razorpay_payment_id: paymentId,
                        razorpay_signature: signature,
                    })
                ).rejects.toThrow(new AppError('unauthorized to verify this transaction', 403))
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFindTx
            }
        })

        it('should return alreadyProcessed: true if transaction status is already SUCCESS', async () => {
            const secret = 'secret_123'
            process.env.RAZORPAY_KEY_SECRET = secret

            const orderId = 'order_1'
            const paymentId = 'pay_1'
            const signature = crypto
                .createHmac('sha256', secret)
                .update(`${orderId}|${paymentId}`)
                .digest('hex')

            const originalFindTx = billingRepository.findWalletTransactionByOrderId
            const originalFindUser = billingRepository.findUserById
            billingRepository.findWalletTransactionByOrderId = (async () => ({
                id: 'tx-1',
                userId: 'user-1',
                status: 'SUCCESS',
                amountInCents: 2000,
            })) as any
            billingRepository.findUserById = (async () => ({
                id: 'user-1',
                creditBalance: 5000,
            })) as any

            try {
                const res = await billingService.verifyRazorpayPayment({
                    userId: 'user-1',
                    razorpay_order_id: orderId,
                    razorpay_payment_id: paymentId,
                    razorpay_signature: signature,
                })

                expect(res.success).toBe(true)
                expect(res.alreadyProcessed).toBe(true)
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFindTx
                billingRepository.findUserById = originalFindUser
            }
        })

        it('should update wallet transaction, add user credit balance, and send notification', async () => {
            const secret = 'secret_123'
            process.env.RAZORPAY_KEY_SECRET = secret

            const orderId = 'order_1'
            const paymentId = 'pay_1'
            const signature = crypto
                .createHmac('sha256', secret)
                .update(`${orderId}|${paymentId}`)
                .digest('hex')

            const originalFindTx = billingRepository.findWalletTransactionByOrderId
            const originalVerifyUpdate = billingRepository.verifyAndUpdateWalletTransaction
            const originalSendNotif = notificationService.sendNotificationToUser
            // razorpay has the payment captured: verify asks it before the credit (#653)
            const originalFetchPayment = razorpay.payments.fetch
            razorpay.payments.fetch = (async () => ({
                order_id: orderId,
                amount: 190520,
                currency: 'INR',
                status: 'captured',
            })) as any

            billingRepository.findWalletTransactionByOrderId = (async () => ({
                id: 'tx-1',
                userId: 'user-1',
                status: 'PENDING',
                amountInCents: 2000,
            })) as any

            billingRepository.verifyAndUpdateWalletTransaction = (async () => ({
                user: {
                    id: 'user-1',
                    creditBalance: 7000,
                },
                alreadyProcessed: false,
            })) as any

            let notificationSent = false
            notificationService.sendNotificationToUser = (async (data: any) => {
                notificationSent = true
                return { id: 'notif-1', ...data }
            }) as any

            try {
                const res = await billingService.verifyRazorpayPayment({
                    userId: 'user-1',
                    razorpay_order_id: orderId,
                    razorpay_payment_id: paymentId,
                    razorpay_signature: signature,
                })

                expect(res.success).toBe(true)
                expect(res.newBalance).toBe(7000)
                expect(notificationSent).toBe(true)
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFindTx
                billingRepository.verifyAndUpdateWalletTransaction = originalVerifyUpdate
                notificationService.sendNotificationToUser = originalSendNotif
                razorpay.payments.fetch = originalFetchPayment
            }
        })

        it('should recover and fulfill order in FAILED status when valid signature is provided', async () => {
            const secret = 'secret_123'
            process.env.RAZORPAY_KEY_SECRET = secret

            const orderId = 'order_failed_1'
            const paymentId = 'pay_retry_1'
            const signature = crypto
                .createHmac('sha256', secret)
                .update(`${orderId}|${paymentId}`)
                .digest('hex')

            const originalFindTx = billingRepository.findWalletTransactionByOrderId
            const originalVerifyUpdate = billingRepository.verifyAndUpdateWalletTransaction
            const originalSendNotif = notificationService.sendNotificationToUser
            // razorpay has the payment captured: verify asks it before the credit (#653)
            const originalFetchPayment = razorpay.payments.fetch
            razorpay.payments.fetch = (async () => ({
                order_id: orderId,
                amount: 190520,
                currency: 'INR',
                status: 'captured',
            })) as any

            billingRepository.findWalletTransactionByOrderId = (async () => ({
                id: 'tx-failed',
                userId: 'user-1',
                status: 'FAILED',
                amountInCents: 2000,
            })) as any

            billingRepository.verifyAndUpdateWalletTransaction = (async () => ({
                user: {
                    id: 'user-1',
                    creditBalance: 5000,
                },
                alreadyProcessed: false,
            })) as any

            let notificationSent = false
            notificationService.sendNotificationToUser = (async () => {
                notificationSent = true
                return {} as any
            }) as any

            try {
                const res = await billingService.verifyRazorpayPayment({
                    userId: 'user-1',
                    razorpay_order_id: orderId,
                    razorpay_payment_id: paymentId,
                    razorpay_signature: signature,
                })

                expect(res.success).toBe(true)
                expect(res.newBalance).toBe(5000)
                expect(notificationSent).toBe(true)
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFindTx
                billingRepository.verifyAndUpdateWalletTransaction = originalVerifyUpdate
                notificationService.sendNotificationToUser = originalSendNotif
                razorpay.payments.fetch = originalFetchPayment
            }
        })
    })

    describe('getCreditsHistory', () => {
        it('should throw AppError 404 if user not found', async () => {
            const originalFindUser = billingRepository.findUserById
            billingRepository.findUserById = (async () => null) as any

            try {
                await expect(
                    billingService.getCreditsHistory({ userId: 'user-999', limit: 25, offset: 0 })
                ).rejects.toThrow(new AppError('user not found', 404))
            } finally {
                billingRepository.findUserById = originalFindUser
            }
        })

        it('answers one page of events with the totals of the whole range', async () => {
            const originalFindUser = billingRepository.findUserById
            const originalFindEvents = billingRepository.findManyUsageEvents
            const originalCountEvents = billingRepository.countUsageEvents
            const originalSumUsage = billingRepository.sumUsage
            const originalSumByBucket = billingRepository.sumUsageByBucket

            billingRepository.findUserById = (async () => ({ id: 'user-1' })) as any
            // the sums run in the database: this test stays out of it
            billingRepository.sumUsage = (async () => ({
                costInCents: 80,
                totalTokens: 0,
                sessions: 0,
            })) as any
            billingRepository.sumUsageByBucket = (async () => []) as any
            const pStart = new Date('2026-01-01T00:00:00.000Z')
            const pEnd = new Date('2026-01-02T00:00:00.000Z')

            billingRepository.findManyUsageEvents = (async () => [
                {
                    id: 'ev-1',
                    model: 'claude-sonnet-5-5',
                    periodStart: pStart,
                    periodEnd: pEnd,
                    costInCents: 50,
                },
                {
                    id: 'ev-2',
                    model: 'my-own-model',
                    periodStart: pStart,
                    periodEnd: pEnd,
                    costInCents: 30,
                },
            ]) as any

            billingRepository.countUsageEvents = (async () => 2) as any

            try {
                const res = await billingService.getCreditsHistory({
                    userId: 'user-1',
                    limit: 25,
                    offset: 0,
                })

                expect(res.events.length).toBe(2)
                // the name comes from the bundled model list. an id it does not have has none
                expect(res.events[0]?.modelLabel).toBe('Claude Sonnet 5.5')
                expect(res.events[1]?.modelLabel).toBeNull()
                expect(res.total).toBe(2)
                expect(res.totals.costInCents).toBe(80)
                expect('periods' in res).toBe(false)
            } finally {
                billingRepository.findUserById = originalFindUser
                billingRepository.findManyUsageEvents = originalFindEvents
                billingRepository.countUsageEvents = originalCountEvents
                billingRepository.sumUsage = originalSumUsage
                billingRepository.sumUsageByBucket = originalSumByBucket
            }
        })
    })

    describe('handleRazorpayWebhook', () => {
        const webhookSecret = 'test_wh_secret_999'

        it('should throw AppError 400 when webhook signature is invalid', async () => {
            process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret

            const payload = { event: 'payment.captured' }
            const rawBody = JSON.stringify(payload)

            await expect(
                billingService.handleRazorpayWebhook({
                    rawBody,
                    signature: 'invalid_sig',
                    eventPayload: payload,
                })
            ).rejects.toThrow(new AppError('invalid razorpay webhook signature', 400))
        })

        it('should process payment.captured event, update transaction, and increment credits', async () => {
            process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret

            const orderId = 'order_wh_123'
            const paymentId = 'pay_wh_456'
            const payload = {
                event: 'payment.captured',
                payload: {
                    payment: {
                        entity: {
                            id: paymentId,
                            order_id: orderId,
                            amount: 190520,
                        },
                    },
                },
            }
            const rawBody = JSON.stringify(payload)
            const signature = crypto
                .createHmac('sha256', webhookSecret)
                .update(rawBody)
                .digest('hex')

            const originalFindTx = billingRepository.findWalletTransactionByOrderId
            const originalVerifyUpdate = billingRepository.verifyAndUpdateWalletTransaction
            const originalSendNotif = notificationService.sendNotificationToUser

            billingRepository.findWalletTransactionByOrderId = (async () => ({
                id: 'tx-wh-1',
                userId: 'user-wh',
                status: 'PENDING',
                amountInCents: 2000,
            })) as any

            billingRepository.verifyAndUpdateWalletTransaction = (async () => ({
                user: {
                    id: 'user-wh',
                    creditBalance: 5000,
                },
                alreadyProcessed: false,
            })) as any

            let notificationSent = false
            notificationService.sendNotificationToUser = (async () => {
                notificationSent = true
                return {} as any
            }) as any

            try {
                const res = await billingService.handleRazorpayWebhook({
                    rawBody,
                    signature,
                    eventPayload: payload,
                })

                expect(res.received).toBe(true)
                expect(res.status).toBe('processed')
                expect(res.newBalance).toBe(5000)
                expect(notificationSent).toBe(true)
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFindTx
                billingRepository.verifyAndUpdateWalletTransaction = originalVerifyUpdate
                notificationService.sendNotificationToUser = originalSendNotif
            }
        })

        it('should return already_processed if transaction status is already SUCCESS', async () => {
            process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret

            const orderId = 'order_wh_123'
            const paymentId = 'pay_wh_456'
            const payload = {
                event: 'order.paid',
                payload: {
                    order: {
                        entity: {
                            id: orderId,
                        },
                    },
                    payment: {
                        entity: {
                            id: paymentId,
                            order_id: orderId,
                        },
                    },
                },
            }
            const rawBody = JSON.stringify(payload)
            const signature = crypto
                .createHmac('sha256', webhookSecret)
                .update(rawBody)
                .digest('hex')

            const originalFindTx = billingRepository.findWalletTransactionByOrderId
            billingRepository.findWalletTransactionByOrderId = (async () => ({
                id: 'tx-wh-1',
                userId: 'user-wh',
                status: 'SUCCESS',
                amountInCents: 2000,
            })) as any

            try {
                const res = await billingService.handleRazorpayWebhook({
                    rawBody,
                    signature,
                    eventPayload: payload,
                })

                expect(res.received).toBe(true)
                expect(res.status).toBe('already_processed')
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFindTx
            }
        })

        it('should record failure on payment.failed event', async () => {
            process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret

            const orderId = 'order_wh_fail'
            const paymentId = 'pay_wh_fail'
            const payload = {
                event: 'payment.failed',
                payload: {
                    payment: {
                        entity: {
                            id: paymentId,
                            order_id: orderId,
                            error_description: 'Payment was declined by bank',
                        },
                    },
                },
            }
            const rawBody = JSON.stringify(payload)
            const signature = crypto
                .createHmac('sha256', webhookSecret)
                .update(rawBody)
                .digest('hex')

            const originalFindTx = billingRepository.findWalletTransactionByOrderId
            const originalMarkFailed = billingRepository.markWalletTransactionFailed

            let markedError = ''
            billingRepository.findWalletTransactionByOrderId = (async () => ({
                id: 'tx-wh-fail',
                userId: 'user-wh',
                status: 'PENDING',
                amountInCents: 2000,
            })) as any

            billingRepository.markWalletTransactionFailed = (async (_id: string, data: any) => {
                markedError = data.error
                return true
            }) as any

            try {
                const res = await billingService.handleRazorpayWebhook({
                    rawBody,
                    signature,
                    eventPayload: payload,
                })

                expect(res.received).toBe(true)
                expect(res.status).toBe('failed_recorded')
                expect(markedError).toBe('Payment was declined by bank')
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFindTx
                billingRepository.markWalletTransactionFailed = originalMarkFailed
            }
        })
    })

    describe('listTransactions', () => {
        it('maps the rows of the page and answers the total of all rows', async () => {
            const originalList = billingRepository.listTransactions
            const originalCount = billingRepository.countTransactions
            let asked: any = null
            billingRepository.listTransactions = (async (data: any) => {
                asked = data
                return [
                    {
                        id: 'a',
                        createdAt: new Date('2026-03-11T10:00:00.000Z'),
                        amountInCents: 1000,
                        status: 'SUCCESS',
                        provider: 'RAZORPAY',
                        code: null,
                    },
                    {
                        id: 'b',
                        createdAt: new Date('2026-03-10T10:00:00.000Z'),
                        amountInCents: 250,
                        status: 'SUCCESS',
                        provider: 'CODE',
                        code: 'HELLO',
                    },
                ]
            }) as any
            billingRepository.countTransactions = (async () => 12) as any

            try {
                const res = await billingService.listTransactions({
                    userId: 'user-1',
                    limit: 2,
                    offset: 4,
                })
                expect(asked).toEqual({ userId: 'user-1', limit: 2, offset: 4 })
                expect(res.total).toBe(12)
                expect(res.limit).toBe(2)
                expect(res.offset).toBe(4)
                expect(res.items.map((item) => [item.kind, item.hasReceipt, item.code])).toEqual([
                    ['payment', true, null],
                    ['code', false, 'HELLO'],
                ])
            } finally {
                billingRepository.listTransactions = originalList
                billingRepository.countTransactions = originalCount
            }
        })
    })

    describe('handleRazorpayWebhook: payment.failed on a row that is not pending', () => {
        it('answers ignored when the row was paid in the meantime', async () => {
            process.env.RAZORPAY_WEBHOOK_SECRET = 'test_wh_secret_999'
            const payload = {
                event: 'payment.failed',
                payload: { payment: { entity: { id: 'pay_f', order_id: 'order_f' } } },
            }
            const rawBody = JSON.stringify(payload)
            const signature = crypto
                .createHmac('sha256', 'test_wh_secret_999')
                .update(rawBody)
                .digest('hex')
            const originalFind = billingRepository.findWalletTransactionByOrderId
            const originalMark = billingRepository.markWalletTransactionFailed
            billingRepository.findWalletTransactionByOrderId = (async () => ({
                id: 'tx-f',
                userId: 'user-f',
                status: 'PENDING',
                amountInCents: 1000,
            })) as any
            billingRepository.markWalletTransactionFailed = (async () => false) as any
            try {
                const res = await billingService.handleRazorpayWebhook({
                    rawBody,
                    signature,
                    eventPayload: payload,
                })
                expect(res.status).toBe('ignored')
            } finally {
                billingRepository.findWalletTransactionByOrderId = originalFind
                billingRepository.markWalletTransactionFailed = originalMark
            }
        })
    })

    describe('requestFreeCredits: the admin notice', () => {
        it('answers the saved request when the admin notice fails', async () => {
            const originalContact = billingRepository.findUserContact
            const originalFind = billingRepository.findCreditRequestByEmail
            const originalCreate = billingRepository.createCreditRequest
            const originalNotify = notificationService.sendNotificationToAdmins
            billingRepository.findUserContact = (async () => ({
                id: 'u1',
                email: 'A.B+x@gmail.com',
                name: 'A',
            })) as any
            billingRepository.findCreditRequestByEmail = (async () => null) as any
            let saved: any = null
            billingRepository.createCreditRequest = (async (data: any) => {
                saved = data
                return {
                    status: 'PENDING',
                    createdAt: new Date(),
                    reviewedAt: null,
                    rejectReason: 'not shown',
                }
            }) as any
            notificationService.sendNotificationToAdmins = (async () => {
                throw new Error('inbox down')
            }) as any
            try {
                const res = await billingService.requestFreeCredits({
                    userId: 'u1',
                    buildPlan: 'a game',
                    heardFrom: 'a friend',
                    userAgent: 'x'.repeat(900),
                })
                expect(res.status).toBe('PENDING')
                // the reason of another state is never sent for a pending request
                expect(res.rejectReason).toBeNull()
                expect(saved.normalizedEmail).toBe('ab@gmail.com')
                expect(saved.userAgent).toHaveLength(500)
            } finally {
                billingRepository.findUserContact = originalContact
                billingRepository.findCreditRequestByEmail = originalFind
                billingRepository.createCreditRequest = originalCreate
                notificationService.sendNotificationToAdmins = originalNotify
            }
        })

        it('answers 409 for an email that asked before, and a race on the unique email is 409 too', async () => {
            const originalContact = billingRepository.findUserContact
            const originalFind = billingRepository.findCreditRequestByEmail
            const originalCreate = billingRepository.createCreditRequest
            billingRepository.findUserContact = (async () => ({
                id: 'u1',
                email: 'a@example.com',
                name: 'A',
            })) as any
            billingRepository.findCreditRequestByEmail = (async () => ({
                status: 'REJECTED',
            })) as any
            try {
                await expect(
                    billingService.requestFreeCredits({
                        userId: 'u1',
                        buildPlan: 'a game',
                        heardFrom: 'x',
                    })
                ).rejects.toThrow(new AppError('free credits were declined for this email', 409))

                billingRepository.findCreditRequestByEmail = (async () => null) as any
                billingRepository.createCreditRequest = (async () => {
                    throw Object.assign(new Error('unique'), { code: 'P2002' })
                }) as any
                await expect(
                    billingService.requestFreeCredits({
                        userId: 'u1',
                        buildPlan: 'a game',
                        heardFrom: 'x',
                    })
                ).rejects.toThrow(
                    new AppError('free credits were already requested for this email', 409)
                )
            } finally {
                billingRepository.findUserContact = originalContact
                billingRepository.findCreditRequestByEmail = originalFind
                billingRepository.createCreditRequest = originalCreate
            }
        })
    })

    describe('updateLimits', () => {
        it('changes only the amounts that were sent', async () => {
            const originalUpdate = billingRepository.updateLimits
            let changes: any = null
            billingRepository.updateLimits = (async (_userId: string, data: any) => {
                changes = data
                return {
                    lowBalanceAlertCents: 100,
                    sessionLimitCents: null,
                    dayLimitCents: 2000,
                }
            }) as any
            const { auditService } = await import('../../src/modules/audit/audit.service')
            const originalAudit = auditService.recordForUser
            auditService.recordForUser = (async () => undefined) as any
            try {
                await billingService.updateLimits({
                    userId: 'u1',
                    sessionLimitCents: null,
                    dayLimitCents: 2000,
                })
                expect(changes).toEqual({ sessionLimitCents: null, dayLimitCents: 2000 })
            } finally {
                billingRepository.updateLimits = originalUpdate
                auditService.recordForUser = originalAudit
            }
        })
    })
})

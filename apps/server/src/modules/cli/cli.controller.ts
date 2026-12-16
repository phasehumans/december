import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'
import { billingUrl } from '../../shared/urls'

import { ChatCompletionsSchema } from './cli.schema'
import { cliService } from './cli.service'

import type { Request, Response } from 'express'

const chatCompletions = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId
    if (!userId) {
        throw new AppError('Unauthorized', 401)
    }

    const body = ChatCompletionsSchema.parse(req.body)

    const hasBalance = await cliService.verifyWalletBalance({ userId })
    if (!hasBalance) {
        throw new AppError(
            `Insufficient credits in December Wallet. Please add credits at ${billingUrl()} or configure Bring Your Own Key (BYOK) via \`/login\` to continue using December.`,
            402
        )
    }

    await cliService.proxyChatCompletions({ userId, body, res })
})

/** the models December credits run, for the model menu of the terminal */
const listModels = asyncHandler(async (req: Request, res: Response) => {
    if (!req.user?.userId) {
        throw new AppError('Unauthorized', 401)
    }
    const result = await cliService.listCreditModels()
    return sendSuccess(res, 'credits models fetched successfully', result)
})

export const cliController = {
    chatCompletions,
    listModels,
}

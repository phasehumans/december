import { z } from 'zod'

import { pluginNameParamsSchema } from '../plugin/plugin.schema'

export const signInPluginSchema = pluginNameParamsSchema.strict()

// what the server of the tool sends the browser back with. a code or an error
export const signInCallbackQuerySchema = z.object({
    state: z.string().max(200).optional(),
    code: z.string().min(1).max(4000).optional(),
    iss: z.string().max(500).optional(),
})

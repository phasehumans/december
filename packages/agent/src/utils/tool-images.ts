import { modelReadsImages } from '@december/providers'
import { hasToolImages, replaceToolImages, TOOL_IMAGE_NOT_SHOWN } from '@december/shared'

import type { Message } from '@december/shared'

/**
 * The messages for a provider call: unchanged when no tool returned images or the model reads
 * images; else every image becomes TOOL_IMAGE_NOT_SHOWN (a model switched mid-session to one
 * without image input still gets a request it can take).
 */
export function toolImagesForModel<T extends Message>(
    messages: T[],
    model: string | undefined,
    provider?: string
): T[] {
    if (!Array.isArray(messages) || !messages.some(hasToolImages)) return messages
    if (model && modelReadsImages(model, provider)) return messages
    return replaceToolImages(messages, TOOL_IMAGE_NOT_SHOWN)
}

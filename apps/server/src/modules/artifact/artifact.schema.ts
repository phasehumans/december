import { z } from 'zod'

export const listArtifactsParamsSchema = z.object({
    id: z.string().uuid('session id is not valid'),
})

export const artifactParamsSchema = z.object({
    id: z.string().uuid('session id is not valid'),
    artifactId: z.string().uuid('artifact id is not valid'),
})

export const artifactContentQuerySchema = z.object({
    // ?download=1 saves the file; any other value or none opens it in place
    download: z.string().max(10).optional(),
})

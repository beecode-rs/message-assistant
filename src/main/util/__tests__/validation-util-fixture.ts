import { z } from 'zod'

export const providerIdPayloadSchema = z.object({
  providerId: z.string().min(1),
})

export const recheckPayloadSchema = z
  .object({
    modelReference: z.string().optional(),
    text: z.string().optional(),
  })
  .default({})

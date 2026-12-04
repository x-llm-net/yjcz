import type { TFunction } from 'i18next'
import { z } from 'zod'

export const modelPromotionAudiences = [
  'all',
  'personal',
  'enterprise',
] as const
export type ModelPromotionAudience = (typeof modelPromotionAudiences)[number]

export function promotionAudienceLabel(
  audience: ModelPromotionAudience | undefined,
  t: TFunction
) {
  if (audience === 'personal') return t('Personal account')
  if (audience === 'enterprise') return t('Enterprise account')
  return t('All accounts')
}

export function modelPromotionSchema(t: TFunction) {
  const invalid = t('Invalid campaign settings')
  const selectModels = t('Select up to 100 models.')
  return z.object({
    title: z
      .string()
      .trim()
      .min(1, t('Enter an activity name.'))
      .max(100, invalid),
    description: z.string().trim().max(500, invalid),
    audience: z.enum(modelPromotionAudiences),
    model_names: z
      .array(z.string())
      .min(1, selectModels)
      .max(100, selectModels),
    percent: z
      .string()
      .regex(/^\d{1,2}(\.\d{1,2})?$/, invalid)
      .refine((value) => Number(value) > 0, invalid),
    start: z.string().min(1, invalid),
    end: z.string().min(1, invalid),
  })
}

export type PromotionFields = z.infer<ReturnType<typeof modelPromotionSchema>>

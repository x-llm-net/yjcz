/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { z } from 'zod'

import type { Model } from '../types'
import { parseModelTags as parseTagsFromUtils } from './model-utils'

export const MODEL_INPUT_MODALITIES = [
  'text',
  'image',
  'audio',
  'video',
  'file',
] as const

// ============================================================================
// Model Form Schema
// ============================================================================

/**
 * Model form validation schema
 */
export const modelFormSchema = z
  .object({
    id: z.number().optional(),
    model_name: z.string().min(1, 'Model name is required'),
    description: z.string().default(''),
    public_display_name: z.string().default(''),
    public_description: z.string().trim().default(''),
    context_length: z.number().nullable().default(null),
    max_output_tokens: z.number().nullable().default(null),
    input_modalities: z.array(z.enum(MODEL_INPUT_MODALITIES)),
    icon: z.string().default(''),
    tags: z.array(z.string()).default([]),
    vendor_id: z.number(),
    endpoints: z.string().default(''),
    name_rule: z.number().min(0).max(3).default(0),
    status: z.boolean().default(true),
    sync_official: z.boolean().default(true),
    enable_groups: z.array(z.string()).default([]),
    quota_types: z.array(z.number()).default([]),
  })
  .refine(
    (values) =>
      values.name_rule !== 0 || [...values.public_description].length <= 300,
    {
      path: ['public_description'],
      message: 'Public model description must be 300 characters or fewer.',
    }
  )
  .superRefine((values, ctx) => {
    if (values.name_rule !== 0) return

    if (
      [...values.public_display_name.trim()].length > 80 ||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(values.public_display_name)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['public_display_name'],
        message:
          'Use one line and up to 80 characters for the public model name.',
      })
    }

    const context = values.context_length ?? 0
    const output = values.max_output_tokens ?? 0
    let invalid = false
    for (const [field, count] of [
      ['context_length', context],
      ['max_output_tokens', output],
    ] as const) {
      if (!Number.isInteger(count) || count < 0 || count > 2147483647) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: 'Enter a whole number between 0 and 2,147,483,647.',
        })
        invalid = true
      }
    }
    if (!invalid && context > 0 && output > context) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_output_tokens'],
        message: 'Max output cannot exceed the context window.',
      })
    }
  })

export type ModelFormValues = z.infer<typeof modelFormSchema>

export const MODEL_FORM_DEFAULT_VALUES: ModelFormValues = {
  model_name: '',
  description: '',
  public_display_name: '',
  public_description: '',
  context_length: null,
  max_output_tokens: null,
  input_modalities: [],
  icon: '',
  tags: [],
  vendor_id: 0,
  endpoints: '',
  name_rule: 0,
  status: true,
  sync_official: true,
  enable_groups: [],
  quota_types: [],
}

// ============================================================================
// Vendor Form Schema
// ============================================================================

/**
 * Vendor form validation schema
 */
export const vendorFormSchema = z.object({
  id: z.number().optional(),
  name: z.string().min(1, 'Vendor name is required'),
  description: z.string().default(''),
  icon: z.string().default(''),
  status: z.number().default(1),
})

export type VendorFormValues = z.infer<typeof vendorFormSchema>

// ============================================================================
// Form Data Transformation
// ============================================================================

/**
 * Transform model to form default values
 */
export function transformModelToFormDefaults(model: Model): ModelFormValues {
  return {
    id: model.id,
    model_name: model.model_name,
    description: model.description || '',
    public_display_name: model.public_display_name ?? '',
    public_description: model.public_description ?? '',
    context_length: model.context_length || null,
    max_output_tokens: model.max_output_tokens || null,
    input_modalities: model.input_modalities ?? [],
    icon: model.icon || '',
    tags: parseTagsFromUtils(model.tags),
    vendor_id: model.vendor_id ?? 0,
    endpoints: model.endpoints || '',
    name_rule: model.name_rule || 0,
    status: model.status === 1,
    sync_official: model.sync_official === 1,
    enable_groups: model.enable_groups || [],
    quota_types: model.quota_types || [],
  }
}

/**
 * Transform form data to model create/update payload
 */
export function transformFormDataToModelPayload(
  formData: ModelFormValues
): Partial<Model> {
  return {
    id: formData.id,
    model_name: formData.model_name,
    description: formData.description || '',
    ...(formData.name_rule === 0 && {
      public_display_name: formData.public_display_name.trim(),
      public_description: formData.public_description,
      context_length: formData.context_length ?? 0,
      max_output_tokens: formData.max_output_tokens ?? 0,
      input_modalities: formData.input_modalities,
    }),
    icon: formData.icon || '',
    tags: formatTagsArray(formData.tags),
    vendor_id: formData.vendor_id,
    endpoints: formData.endpoints || '',
    name_rule: formData.name_rule,
    status: formData.status ? 1 : 0,
    sync_official: formData.sync_official ? 1 : 0,
    enable_groups: formData.enable_groups,
    quota_types: formData.quota_types,
  }
}

// ============================================================================
// Parsing and Formatting Helpers
// ============================================================================

/**
 * Format tags array to string
 */
export function formatTagsArray(tags: string[]): string {
  return tags.filter(Boolean).join(',')
}

/**
 * Validate JSON string
 */
export function validateJSON(value: string): boolean {
  if (!value || value.trim() === '') return true

  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}

/**
 * Validate endpoints JSON
 */
export function validateEndpoints(endpoints: string): boolean {
  return validateJSON(endpoints)
}

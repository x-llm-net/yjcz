import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { getDynamicPricingTiers } from '@/features/pricing/lib/dynamic-price'
import { calculateTokenPrice } from '@/features/pricing/lib/price'
import type { Modality, PricingModel } from '@/features/pricing/types'
import { api } from '@/lib/api'
import { formatBillingCurrencyFromUSD } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'

import { isDomesticLocalPreview } from './demo-access'

export const publicFamilies = [
  {
    key: 'deepseek',
    name: 'DeepSeek',
    icon: 'DeepSeek.Color',
    match: /^(deepseek-)(chat|reasoner|r1|v[234]|coder)/i,
  },
  {
    key: 'qwen',
    name: 'Qwen',
    icon: 'Qwen.Color',
    match: /^(qwen([2-5]|-|$)|qwq-|qvq-)/i,
  },
  {
    key: 'kimi',
    name: 'Kimi',
    icon: 'Kimi.Color',
    match: /^(kimi-|moonshot-v)/i,
  },
  {
    key: 'glm',
    name: 'Z.ai',
    icon: 'Zhipu.Color',
    match: /^(glm-[45]|cogview-|cogvideo-)/i,
  },
  {
    key: 'minimax',
    name: 'MiniMax',
    icon: 'Minimax.Color',
    match: /^minimax-(m|text|speech|hailuo|music|video|image)/i,
  },
  {
    key: 'doubao',
    name: 'Doubao',
    icon: 'Doubao.Color',
    match: /^(doubao-(seed|pro|lite|vision|embedding)|seedance-|seedream-)/i,
  },
] as const

export type PublicFamily = (typeof publicFamilies)[number]
export type MediaPrice = {
  kind:
    | 'output_image'
    | 'output_video'
    | 'reference_image'
    | 'reference_video'
    | 'request'
  usd_per_unit: number
  resolution?: string
  generation_mode?: 'standard' | 'layers'
  included_units?: number
}
export type PublicModelPromotion = {
  title: string
  description: string
  basis_points: number
  ends_at: number
  audience?: 'all' | 'personal' | 'enterprise'
}

type PublicPricing = {
  gemini_stream_only?: boolean
  public_description?: string
  pricing_available?: boolean
  media_prices?: MediaPrice[]
  promotion?: PublicModelPromotion
  audience_promotions?: PublicModelPromotion[]
}
type PublicOutputModality = Modality | 'embeddings' | 'rerank'
export type PublicModel = {
  name: string
  id: string
  family: PublicFamily
  record: PricingModel & PublicPricing
  outputModalities: PublicOutputModality[]
}
type CatalogRow = Partial<PricingModel> &
  PublicPricing & {
    model_name: string
    public_display_name?: string
    family: PublicFamily['key']
    pricing_available: boolean
  }
export const modelHref = (id: string) =>
  `/portal/models/${encodeURIComponent(id)}`

export function publicTextEndpoint(endpoints?: readonly string[] | null) {
  if (!endpoints) return
  if (endpoints.includes('openai') || endpoints.includes('openai-chat')) {
    return '/v1/chat/completions'
  }
  // Media models can also advertise Responses as a bridge for generation.
  if (
    endpoints.includes('openai-response') &&
    !endpoints.includes('image-generation') &&
    !endpoints.includes('openai-video')
  ) {
    return '/v1/responses'
  }
}

export function publicPlaygroundModes(endpoints?: readonly string[] | null) {
  const modes: ('text' | 'image' | 'video')[] = []
  if (publicTextEndpoint(endpoints)) modes.push('text')
  if (endpoints?.includes('image-generation')) modes.push('image')
  if (endpoints?.includes('openai-video')) modes.push('video')
  return modes
}

function catalogOutputModalities(
  endpoints: readonly string[]
): PublicOutputModality[] {
  const outputs: PublicOutputModality[] = []
  const image = endpoints.includes('image-generation')
  const video = endpoints.includes('openai-video')
  if (
    endpoints.includes('openai') ||
    endpoints.includes('openai-chat') ||
    endpoints.includes('anthropic') ||
    (!image &&
      !video &&
      (endpoints.includes('openai-response') || endpoints.includes('gemini')))
  ) {
    outputs.push('text')
  }
  if (image) outputs.push('image')
  if (video) outputs.push('video')
  if (endpoints.includes('embeddings')) outputs.push('embeddings')
  if (endpoints.includes('jina-rerank')) outputs.push('rerank')
  return outputs
}

const previewRows = [
  ['DeepSeek V3.2', 'deepseek-chat', 0, 128000, 8192, 0.16, 0.32, 0.016],
  ['Qwen3 Max', 'qwen3-max', 1, 262144, 32768, 0.6, 2.4, 0.15],
  ['Kimi K2.5', 'kimi-k2.5', 2, 262144, 32768, 0.6, 3, 0.1],
  ['GLM-4.7', 'glm-4.7', 3, 200000, 65536, 0.4, 1.6, 0.1],
  ['MiniMax M2.5', 'MiniMax-M2.5', 4, 204800, 65536, 0.3, 1.2, 0.03],
  ['Doubao Seed 1.6', 'doubao-seed-1-6', 5, 256000, 16384, 0.2, 1.2, 0.04],
] as const

export const publicPreview = previewRows.map<PublicModel>(
  (
    [name, id, family, context, output, inputPrice, outputPrice, cachePrice],
    index
  ) => ({
    id,
    name,
    family: publicFamilies[family],
    outputModalities: ['text'],
    record: {
      id: index + 1,
      model_name: id,
      quota_type: 0,
      model_ratio: inputPrice / 2,
      completion_ratio: outputPrice / inputPrice,
      cache_ratio: cachePrice / inputPrice,
      context_length: context,
      max_output_tokens: output,
      enable_groups: [],
      supported_endpoint_types: ['openai'],
      input_modalities: [1, 2, 5].includes(index)
        ? ['text', 'image']
        : ['text'],
    },
  })
)

export function usePublicModels() {
  const pricing = useQuery({
    queryKey: ['domestic-public-catalog'],
    queryFn: async () => {
      const { data } = await api.get<{ success: boolean; data?: CatalogRow[] }>(
        '/api/domestic/catalog',
        { skipErrorHandler: true }
      )
      return requireServerSuccess(data).data ?? []
    },
    staleTime: 60_000,
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) => {
      const now = Date.now()
      const ends = (query.state.data ?? []).flatMap((row) => {
        return [row.promotion, ...(row.audience_promotions ?? [])].flatMap(
          (promotion) => {
            const end = (promotion?.ends_at ?? 0) * 1000
            return end > now ? [end - now] : []
          }
        )
      })
      return Math.max(1000, Math.min(60_000, ...ends))
    },
  })
  const live = useMemo(
    () =>
      (pricing.data ?? []).flatMap<PublicModel>((row, index) => {
        const id = row.model_name
        const leaf = id.split('/').at(-1) || ''
        const family = publicFamilies.find((entry) => entry.key === row.family)
        if (!family) return []
        const record = {
          ...row,
          id: index + 1,
          quota_type: row.quota_type ?? -1,
          model_ratio: row.model_ratio ?? 0,
          completion_ratio: row.completion_ratio ?? 0,
          enable_groups: [],
        }
        return [
          {
            id,
            name: row.public_display_name?.trim() || leaf,
            family,
            record,
            outputModalities: catalogOutputModalities(
              row.supported_endpoint_types ?? []
            ),
          },
        ]
      }),
    [pricing.data]
  )
  const preview =
    isDomesticLocalPreview() &&
    !pricing.isLoading &&
    !pricing.error &&
    live.length === 0
  return {
    models: preview ? publicPreview : live,
    preview,
    loading: pricing.isLoading,
    error: pricing.error,
    retry: pricing.refetch,
  }
}

export function usePublicLabels() {
  const { t } = useTranslation()
  const modalities = {
    text: t('Text', { defaultValue: '文本' }),
    image: t('Image', { defaultValue: '图像' }),
    audio: t('Audio', { defaultValue: '音频' }),
    video: t('Video', { defaultValue: '视频' }),
    file: t('File', { defaultValue: '文件' }),
  }
  return {
    authors: {
      deepseek: t('DeepSeek', { defaultValue: '深度求索' }),
      qwen: t('Alibaba Cloud', { defaultValue: '阿里云' }),
      kimi: t('Moonshot AI', { defaultValue: '月之暗面' }),
      glm: t('Zhipu AI', { defaultValue: '智谱' }),
      minimax: 'MiniMax',
      doubao: t('ByteDance', { defaultValue: '字节跳动' }),
    },
    modalities,
    outputModalities: {
      ...modalities,
      embeddings: t('Embeddings'),
      rerank: t('Rerank'),
    },
  }
}

const priceFields = {
  input: 'inputPrice',
  output: 'outputPrice',
  cache: 'cacheReadPrice',
  request: 'fixedPrice',
} as const

export function publicModelPromotions(record: PublicModel['record']) {
  if (record.pricing_available === false) return []
  const now = Date.now() / 1000
  return [record.promotion, ...(record.audience_promotions ?? [])].filter(
    (promotion): promotion is PublicModelPromotion =>
      !!promotion &&
      Number.isInteger(promotion.basis_points) &&
      promotion.basis_points > 0 &&
      promotion.basis_points < 10000 &&
      promotion.ends_at > now
  )
}

export function publicModelPriceMultiplier(record: PublicModel['record']) {
  const shared = publicModelPromotions(record).find(
    (promotion) => !promotion.audience || promotion.audience === 'all'
  )
  return (shared?.basis_points ?? 10000) / 10000
}

export function publicPriceRange(
  record: PublicModel['record'],
  type: keyof typeof priceFields,
  tiers = getDynamicPricingTiers(record),
  multiplier = publicModelPriceMultiplier(record)
) {
  if (
    hasPublicMediaPricing(record) ||
    record.pricing_available === false ||
    record.billing_plugin_variants?.length
  ) {
    return
  }
  if (record.billing_expr) {
    const amounts = tiers.flatMap((tier) => {
      if ('unitPrices' in tier || (type === 'request' && tier.imageCount)) {
        return []
      }
      const amount = tier[priceFields[type]]
      return typeof amount === 'number' &&
        Number.isFinite(amount) &&
        amount >= 0
        ? [amount * multiplier]
        : []
    })
    if (amounts.length) {
      return [Math.min(...amounts), Math.max(...amounts)] as const
    }
    return
  }
  const amount =
    type === 'request'
      ? record.model_price
      : calculateTokenPrice(record, type, 1)
  if (
    (type === 'request') !== (record.quota_type === 1) ||
    amount == null ||
    !Number.isFinite(amount)
  ) {
    return
  }
  const effective = amount * multiplier
  return [effective, effective] as const
}

export function publicPrice(
  record: PublicModel['record'],
  type: keyof typeof priceFields,
  tiers?: ReturnType<typeof getDynamicPricingTiers>,
  multiplier?: number
) {
  const range = publicPriceRange(record, type, tiers, multiplier)
  if (!range) return '—'
  const options = {
    digitsLarge: 4,
    digitsSmall: 6,
    abbreviate: false,
  }
  const low = formatBillingCurrencyFromUSD(range[0], options)
  const high = formatBillingCurrencyFromUSD(range[1], options)
  return low === high ? low : `${low} – ${high}`
}

export function hasPublicMediaPricing(record: PublicModel['record']) {
  return (
    record.media_prices !== undefined ||
    (record.pricing_available === false &&
      record.supported_endpoint_types?.some(
        (type) => type === 'image-generation' || type === 'openai-video'
      ))
  )
}

export function publicContext(tokens: number | undefined) {
  if (!tokens) return '—'
  if (tokens >= 1000000) return `${Math.round(tokens / 100000) / 10}M`
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}K` : String(tokens)
}

export function publicTokenCount(tokens: number | undefined, locale?: string) {
  return tokens && tokens > 0 ? formatNumber(tokens, locale) : null
}

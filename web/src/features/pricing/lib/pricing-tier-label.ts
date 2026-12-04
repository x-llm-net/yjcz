import type { TFunction } from 'i18next'

export function formatPricingTierLabel(label: string, t: TFunction): string {
  const generated = /^tier_(\d+)$/.exec(label)
  if (generated) return t('Pricing tier {{name}}', { name: generated[1] })
  return label === 'base' ? t('Default price') : label
}

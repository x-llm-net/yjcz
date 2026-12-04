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
import { useTranslation } from 'react-i18next'

import { ComparableUnitPrice } from '@/features/pricing/components/comparable-unit-price'
import { formatBillingCurrencyFromUSD } from '@/lib/currency'

import { publicModelPriceMultiplier, type PublicModel } from './public-models'

function mediaUnitPrice(usd: number) {
  return formatBillingCurrencyFromUSD(usd, {
    digitsLarge: 4,
    digitsSmall: 14,
    abbreviate: false,
  })
}

export function PublicMediaPrices(props: {
  record: PublicModel['record']
  compact?: boolean
  priceMultiplier?: number
}) {
  const { t } = useTranslation()
  const multiplier =
    props.priceMultiplier ?? publicModelPriceMultiplier(props.record)
  const labels = {
    output_image: t('Per successful image'),
    output_video: t('Per delivered video second'),
    reference_image: t('Per reference image'),
    reference_video: t('Per reference video second'),
    request: t('Price per request'),
  }
  const rates =
    props.record.pricing_available === false
      ? []
      : (props.record.media_prices ?? []).filter(
          (row) =>
            Object.hasOwn(labels, row.kind) &&
            Number.isFinite(row.usd_per_unit) &&
            row.usd_per_unit >= 0
        )
  if (!rates.length) return <span>{t('Pricing unavailable')}</span>
  if (props.compact) {
    const first = rates[0]
    if (
      rates.length !== 1 ||
      first.resolution ||
      first.included_units ||
      first.generation_mode
    ) {
      return <span>{t('View media rates')}</span>
    }
    return (
      <span>
        {labels[first.kind]} · {mediaUnitPrice(first.usd_per_unit * multiplier)}
      </span>
    )
  }
  return (
    <dl className='grid gap-2'>
      {rates.map((row) => {
        let resolution = row.resolution
        if (resolution === 'up_to_1_5k') resolution = t('Up to 1.5K')
        if (resolution === 'above_1_5k') resolution = t('Above 1.5K')
        return (
          <div
            key={JSON.stringify([
              row.kind,
              row.resolution,
              row.generation_mode,
              row.included_units,
              row.usd_per_unit,
            ])}
            className='flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b py-2'
          >
            <dt>
              {labels[row.kind]}
              {resolution && <span> · {resolution}</span>}
              {row.generation_mode === 'standard' && (
                <span> · {t('Standard generation')}</span>
              )}
              {row.generation_mode === 'layers' && (
                <span> · {t('Layered generation')}</span>
              )}
              {row.included_units !== undefined && row.included_units > 0 && (
                <small className='block'>
                  {t('Included units per request: {{units}}', {
                    units: row.included_units,
                  })}
                </small>
              )}
            </dt>
            <dd className='font-semibold'>
              <ComparableUnitPrice
                current={mediaUnitPrice(row.usd_per_unit * multiplier)}
                regular={
                  multiplier < 1 ? mediaUnitPrice(row.usd_per_unit) : undefined
                }
              />
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

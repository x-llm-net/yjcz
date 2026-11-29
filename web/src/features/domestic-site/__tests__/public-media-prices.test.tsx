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
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { PublicMediaPrices } from '../public-media-prices'
import {
  publicPreview,
  publicPrice,
  hasPublicMediaPricing,
} from '../public-models'

test('resolution bands, output duration and included reference units keep their distinct USD prices', () => {
  const record = {
    ...publicPreview[0].record,
    media_prices: [
      { kind: 'output_video' as const, usd_per_unit: 0.03, resolution: '768P' },
      {
        kind: 'reference_image' as const,
        usd_per_unit: 0.009,
        included_units: 2,
      },
    ],
  }
  const view = render(<PublicMediaPrices record={record} />)
  expect(screen.getByText(/Per delivered video second/)).toHaveTextContent(
    '768P'
  )
  expect(screen.getByText('$0.03')).toBeVisible()
  expect(screen.getByText(/Per reference image/)).toHaveTextContent(
    'Included units per request: 2'
  )
  expect(screen.getByText('$0.009')).toBeVisible()
  expect(publicPrice(record, 'input')).toBe('—')
  view.rerender(<PublicMediaPrices record={record} compact />)
  expect(screen.getByText('View media rates')).toBeVisible()
})
test('standard and layered generation are labeled separately and tiny USD rates convert at the configured CNY exchange rate', () => {
  const state = useSystemConfigStore.getState()
  const original = state.config.currency
  try {
    state.setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CNY',
        usdExchangeRate: 7,
      },
    })
    const record = {
      ...publicPreview[0].record,
      media_prices: [
        {
          kind: 'output_image' as const,
          generation_mode: 'standard' as const,
          usd_per_unit: 0.000000125,
        },
        {
          kind: 'output_image' as const,
          generation_mode: 'layers' as const,
          usd_per_unit: 0.4,
        },
      ],
    }
    render(<PublicMediaPrices record={record} />)
    expect(screen.getByText(/Standard generation/)).toBeVisible()
    expect(screen.getByText(/Layered generation/)).toBeVisible()
    expect(screen.getByText('¥0.000000875')).toBeVisible()
    expect(screen.getByText('¥2.8')).toBeVisible()
  } finally {
    state.setConfig({ currency: original })
  }
})
test('a published fixed request price or legacy public expression keeps its existing renderer', () => {
  const record = {
    ...publicPreview[0].record,
    supported_endpoint_types: ['image-generation'],
    pricing_available: true,
    quota_type: 1,
    model_price: 0.48,
  }
  expect(hasPublicMediaPricing(record)).toBeFalsy()
  expect(publicPrice(record, 'request')).toBe('$0.48')
  expect(
    hasPublicMediaPricing({ ...record, billing_expr: 'fixed(0.48)' })
  ).toBeFalsy()
})
test('an image-generation record without a published tariff cannot inherit a token or per-request price', () => {
  const record = {
    ...publicPreview[0].record,
    supported_endpoint_types: ['image-generation'],
    quota_type: 1,
    model_price: 5,
    pricing_available: false,
  }
  expect(hasPublicMediaPricing(record)).toBe(true)
  expect(publicPrice(record, 'request')).toBe('—')
  render(<PublicMediaPrices record={record} />)
  expect(screen.getByText('Pricing unavailable')).toBeVisible()
})

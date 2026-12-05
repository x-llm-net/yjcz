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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'

import { DomesticPublicPages } from '../public-pages'

function renderHome(endsAt: number) {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-test',
        public_display_name: 'DeepSeek Test',
        family: 'deepseek',
        context_length: 32_768,
        supported_endpoint_types: ['openai'],
        pricing_available: true,
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("standard", p * 1 + c * 2 + cr * 0.1)',
        promotion: {
          audience: 'all',
          title: 'DeepSeek promotion',
          basis_points: 5000,
          ends_at: endsAt,
        },
      },
    ]
  )
  return render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='home' />
    </QueryClientProvider>
  )
}

test('the homepage provides a direct path to pricing and an on-page link to the enterprise example', () => {
  renderHome(0)

  expect(
    screen.getByRole('link', { name: 'View models and pricing' })
  ).toHaveAttribute('href', '/portal/models')
  expect(
    screen.getByRole('link', { name: 'See how enterprises use it' })
  ).toHaveAttribute('href', '#team-use')
  const team = screen.getByRole('region', {
    name: 'Fund one enterprise account, track costs by project',
  })
  expect(team).toHaveAttribute('id', 'team-use')
  expect(
    within(team).getByRole('figure', { name: 'Enterprise account' })
  ).toHaveTextContent('Example')
  expect(
    within(team).getByRole('link', {
      name: 'Learn about enterprise verification',
    })
  ).toHaveAttribute('href', '/portal/account/identity')
  expect(
    screen.getByRole('link', { name: 'API integration guide' })
  ).toHaveAttribute('href', '/portal/docs')
})

test('an active offer links to its published model price beyond the hero', () => {
  renderHome(Date.now() / 1000 + 3600)

  const hero = screen.getByRole('heading', { level: 1 }).closest('section')
  const offer = screen.getByRole('region', {
    name: 'Limited-time offers',
  })

  expect(hero?.nextElementSibling).toBe(offer)
  expect(within(offer).getByRole('link')).toHaveAttribute(
    'href',
    '/portal/models/deepseek-test#pricing'
  )
  expect(offer).toHaveTextContent('DeepSeek Test')
})

test('an expired offer vanishes and the model card keeps its link to full pricing', () => {
  renderHome(0)

  expect(
    screen.queryByRole('region', { name: 'Limited-time offers' })
  ).not.toBeInTheDocument()
  const model = screen.getByRole('link', { name: /DeepSeek Test/ })
  expect(model).toHaveAttribute('href', '/portal/models/deepseek-test')
  expect(model).toHaveTextContent('Input / 1M tokens')
  expect(model).toHaveTextContent('Output / 1M tokens')
  expect(model).not.toHaveTextContent('Cache read / 1M tokens')
})

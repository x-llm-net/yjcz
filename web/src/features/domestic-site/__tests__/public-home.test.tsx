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
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  })
  client.setQueryData(['domestic-homepage-slides'], null)
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-v4.1-flash',
        public_display_name: 'DeepSeek V4.1 Flash',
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

test('the homepage links to live model information and online testing', () => {
  renderHome(0)

  const hero = screen.getByRole('region', { name: 'Homepage carousel' })
  expect(
    within(hero).getByRole('link', { name: 'View models and pricing' })
  ).toHaveAttribute('href', '/portal/models')
  expect(
    within(hero).getByRole('link', { name: 'Try models online' })
  ).toHaveAttribute('href', '/portal/playground')
  expect(screen.getByText('Illustrative example')).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Intelligent conversational apps' })
  ).toBeVisible()
})

test('an active offer above the carousel links to its published model price', () => {
  renderHome(Date.now() / 1000 + 3600)

  const offer = screen.getByRole('region', { name: 'Limited-time offers' })
  const hero = screen.getByRole('region', { name: 'Homepage carousel' })
  expect(offer.parentElement?.nextElementSibling).toBe(hero)
  expect(within(offer).getByRole('link')).toHaveAttribute(
    'href',
    '/portal/models/deepseek-v4.1-flash#pricing'
  )
  expect(offer).toHaveTextContent('DeepSeek V4.1 Flash')
})

test('an expired offer vanishes and the model card keeps its link to full pricing', () => {
  renderHome(0)

  expect(
    screen.queryByRole('region', { name: 'Limited-time offers' })
  ).not.toBeInTheDocument()
  const model = screen.getByRole('link', { name: /DeepSeek V4.1 Flash/ })
  expect(model).toHaveAttribute('href', '/portal/models/deepseek-v4.1-flash')
  expect(model).toHaveTextContent(
    'Frequent conversations and content generation'
  )
})

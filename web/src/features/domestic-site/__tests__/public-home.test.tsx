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
import i18next from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, test } from 'vitest'

import zh from '@/i18n/locales/zh.json'

import { DomesticPublicPages } from '../public-pages'

function renderHome(endsAt: number, i18n = i18next) {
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
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <DomesticPublicPages view='home' />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

test('the Chinese first slide makes the platform the headline and the slogan its subtitle', async () => {
  const i18n = i18next.createInstance()
  await i18n.init({ lng: 'zh', resources: { zh } })
  renderHome(0, i18n)

  const hero = screen.getByRole('region', {
    name: zh.translation['Homepage carousel'],
  })
  const title = within(hero).getByRole('heading', {
    level: 1,
    name: '国产大模型服务平台',
  })
  expect(title).toHaveTextContent('国产大模型服务平台')
  expect(title.nextElementSibling).toHaveTextContent(
    '光年之外的想象，今天就能实现。'
  )
})

test('the homepage presents online testing before model pricing in the first slide', () => {
  renderHome(0)

  const hero = screen.getByRole('region', { name: 'Homepage carousel' })
  const [tryModels, viewPricing] = within(hero).getAllByRole('link')
  expect(tryModels).toHaveAccessibleName('Try models online')
  expect(tryModels).toHaveAttribute('href', '/portal/playground')
  expect(viewPricing).toHaveAccessibleName('View models and pricing')
  expect(viewPricing).toHaveAttribute('href', '/portal/models')
  expect(screen.getByText('Illustrative example')).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Intelligent conversational apps' })
  ).toBeVisible()
})

test('services link directly to the catalog, playground and project console', () => {
  renderHome(0)
  const services = within(
    screen.getByRole('region', { name: 'From model selection to integration' })
  )
  expect(
    services.getByRole('link', { name: /Domestic model services/ })
  ).toHaveAttribute('href', '/portal/models')
  expect(
    services.getByRole('link', { name: /Try models online/ })
  ).toHaveAttribute('href', '/portal/playground')
  expect(
    services.getByRole('link', { name: /Enterprise project management/ })
  ).toHaveAttribute('href', '/sign-in?redirect=%2Fportal%2Faccount')
})

test('the featured model slide exposes previous and next controls', () => {
  renderHome(0)

  const hero = screen.getByRole('region', { name: 'Homepage carousel' })
  expect(
    within(hero).getByRole('button', { name: 'Previous slide' })
  ).toBeVisible()
  expect(within(hero).getByRole('button', { name: 'Next slide' })).toBeVisible()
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

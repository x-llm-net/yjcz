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
import { render, screen, fireEvent } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { OnlineRecharge } from '../workspace-recharge-online'

const gateway = vi.hoisted(() => ({
  quote: vi.fn(),
  pay: vi.fn(),
  stripe: false,
  compliance: false,
}))
vi.mock('@/hooks/use-system-config', () => ({
  useSystemConfig: () => ({ currency: { quotaDisplayType: 'USD' } }),
}))
vi.mock('@/features/wallet/hooks', () => ({
  useTopupInfo: () => ({
    loading: false,
    topupInfo: {
      payment_compliance_confirmed: gateway.compliance,
      enable_online_topup: false,
      enable_stripe_topup: gateway.stripe,
      stripe_min_topup: 3,
      min_topup: 1,
      pay_methods: [
        { name: 'Stripe', type: 'stripe' },
        { name: 'Epay X', type: 'alipay' },
      ],
    },
  }),
  usePayment: () => ({ processing: false, processPayment: gateway.pay }),
  useCreemPayment: () => ({ processing: false }),
  useWaffoPayment: () => ({ processing: false }),
  useWaffoPancakePayment: () => ({ processing: false }),
}))
vi.mock('@/features/wallet/hooks/use-payment', () => ({
  requestPaymentAmount: gateway.quote,
}))
test('uses enabled provider flags before quoting and requires a successful quote before checkout', async () => {
  const view = () => (
    <QueryClientProvider client={client}>
      <OnlineRecharge refresh={vi.fn()} />
    </QueryClientProvider>
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  gateway.stripe = true
  const { rerender } = render(view())
  expect(
    screen.getByText(
      'Online payment is not enabled. Please contact the administrator.'
    )
  ).toBeVisible()
  expect(gateway.quote).not.toHaveBeenCalled()
  gateway.compliance = true
  rerender(view())
  expect(
    screen.queryByRole('button', { name: 'Epay X' })
  ).not.toBeInTheDocument()
  gateway.quote.mockResolvedValueOnce(0).mockResolvedValueOnce(3.75)
  fireEvent.click(screen.getByRole('button', { name: 'Stripe' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not retrieve the payment quote.'
  )
  expect(gateway.pay).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Stripe' }))
  expect(await screen.findByRole('alertdialog')).toBeVisible()
  expect(gateway.quote).toHaveBeenCalledWith(3, 'stripe')
  gateway.pay.mockResolvedValue(true)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm Payment' }))
  expect(gateway.pay).toHaveBeenCalledWith(3, 'stripe')
})

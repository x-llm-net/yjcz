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
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

import { OnlineRecharge } from '../workspace-recharge-online'

const gateway = vi.hoisted(() => ({
  quote: vi.fn(),
  pay: vi.fn(),
  stripe: false,
  online: false,
  compliance: false,
  amountOptions: [] as number[],
}))
vi.mock('@/hooks/use-system-config', () => ({
  useSystemConfig: () => ({ currency: { quotaDisplayType: 'USD' } }),
}))
vi.mock('@/features/wallet/hooks', () => ({
  useTopupInfo: () => ({
    loading: false,
    topupInfo: {
      payment_compliance_confirmed: gateway.compliance,
      enable_online_topup: gateway.online,
      enable_stripe_topup: gateway.stripe,
      stripe_min_topup: 3,
      min_topup: 1,
      amount_options: gateway.amountOptions,
      pay_methods: [
        { name: 'Stripe', type: 'stripe' },
        { name: 'Epay X', type: 'alipay', min_topup: 5 },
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
beforeEach(() => {
  gateway.quote.mockReset()
  gateway.pay.mockReset()
  gateway.stripe = false
  gateway.online = false
  gateway.compliance = false
  gateway.amountOptions = []
})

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

test('uses configured quick amounts accepted by available methods and permits a custom amount', async () => {
  gateway.stripe = true
  gateway.online = true
  gateway.compliance = true
  gateway.amountOptions = [2, 3, 6, 6, 7.5, Number.MAX_SAFE_INTEGER + 1]
  gateway.quote.mockResolvedValue(7.25)
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <OnlineRecharge refresh={vi.fn()} />
    </QueryClientProvider>
  )
  const quickOptions = within(
    screen.getByRole('group', { name: 'Quick options' })
  )
  expect(quickOptions.getAllByRole('button')).toHaveLength(2)
  const amount = screen.getByRole('spinbutton', { name: 'Topup Amount' })
  const stripe = screen.getByRole('button', { name: 'Stripe' })
  const epay = screen.getByRole('button', { name: 'Epay X' })
  const selectMinimum = quickOptions.getByRole('button', { name: '3' })
  fireEvent.click(selectMinimum)
  expect(amount).toHaveValue(3)
  expect(selectMinimum).toHaveAttribute('aria-pressed', 'true')
  expect(stripe).toBeEnabled()
  expect(epay).toBeDisabled()

  fireEvent.click(quickOptions.getByRole('button', { name: '6' }))
  expect(amount).toHaveValue(6)
  expect(epay).toBeEnabled()
  expect(gateway.quote).not.toHaveBeenCalled()
  fireEvent.change(amount, { target: { value: '8' } })
  expect(quickOptions.getByRole('button', { name: '6' })).toHaveAttribute(
    'aria-pressed',
    'false'
  )
  fireEvent.click(epay)
  expect(await screen.findByRole('alertdialog')).toBeVisible()
  expect(gateway.quote).toHaveBeenCalledExactlyOnceWith(8, 'alipay')
  expect(gateway.pay).not.toHaveBeenCalled()
})

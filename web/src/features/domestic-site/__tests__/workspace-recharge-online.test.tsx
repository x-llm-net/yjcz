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
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { OnlineRecharge } from '../workspace-recharge-online'

test('offers only Alipay and submits the custom amount in fen', () => {
  const pay = vi.fn()
  render(<OnlineRecharge enabled pending={false} onPay={pay} />)
  fireEvent.click(screen.getByRole('button', { name: '¥100' }))
  expect(
    screen.getByRole('button', { name: '¥100', pressed: true })
  ).toBeVisible()
  expect(screen.getByText('¥100.00')).toBeVisible()
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Amount (CNY)' }), {
    target: { value: '12.34' },
  })
  expect(screen.getByText('Alipay', { selector: 'span' })).toBeVisible()
  expect(screen.queryByText('Stripe')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Proceed to payment' }))
  expect(pay).toHaveBeenCalledWith(1234)
})

test('keeps unavailable checkout and invalid amounts from creating orders', () => {
  const pay = vi.fn()
  const view = render(
    <OnlineRecharge enabled={false} pending={false} onPay={pay} />
  )
  expect(
    screen.getByRole('button', { name: 'Proceed to payment' })
  ).toBeDisabled()
  view.rerender(<OnlineRecharge enabled pending={false} onPay={pay} />)
  fireEvent.change(screen.getByRole('spinbutton'), {
    target: { value: '12.345' },
  })
  expect(
    screen.getByRole('button', { name: 'Proceed to payment' })
  ).toBeDisabled()
  expect(pay).not.toHaveBeenCalled()
})

test('explains the missing public address to the administrator', () => {
  const saved = useAuthStore.getState().auth.user
  useAuthStore
    .getState()
    .auth.setUser({ ...saved, id: 1, role: ROLE.SUPER_ADMIN } as NonNullable<
      typeof saved
    >)
  try {
    render(
      <OnlineRecharge
        enabled={false}
        originMissing
        pending={false}
        onPay={vi.fn()}
      />
    )
    expect(screen.getByText(/requires a public site address/)).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Proceed to payment' })
    ).toBeDisabled()
  } finally {
    useAuthStore.getState().auth.setUser(saved)
  }
})

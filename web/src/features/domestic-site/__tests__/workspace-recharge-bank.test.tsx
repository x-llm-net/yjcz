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
import {
  render,
  screen,
  within,
  fireEvent,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  BankOrders,
  DomesticBankReconciliation,
} from '../workspace-recharge-bank'

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: http }))
const ok = (data: unknown) => ({ data: { success: true, data } })
const recipient = {
  account_name: 'Local enterprise',
  bank_name: 'Bank',
  account_number: '778800',
}
const pending = {
  id: 14,
  account_id: 4,
  company_name: 'Payer A',
  order_no: 'BT-LOCAL',
  status: 'pending',
  amount_fen: 1205,
  recipient,
}
function provider(view: React.ReactNode) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {view}
    </QueryClientProvider>
  )
}
test('company order retains its bank instructions and transfer memo with an exact integer fen payload', async () => {
  let created = false
  http.get.mockImplementation(async (url: string) =>
    ok(
      url.endsWith('/recipient')
        ? { ...recipient, enabled: true }
        : { items: created ? [pending] : [], total: created ? 1 : 0 }
    )
  )
  http.post.mockImplementation(async () => {
    created = true
    return ok(pending)
  })
  provider(<BankOrders userId={9} accountId={4} />)
  const field = await screen.findByRole('spinbutton', { name: 'Amount (CNY)' })
  fireEvent.change(field, { target: { value: '12.055' } })
  expect(
    screen.getByRole('button', { name: 'Create transfer order' })
  ).toBeDisabled()
  fireEvent.change(field, { target: { value: '12.05' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create transfer order' }))
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getByText('BT-LOCAL')).toBeVisible()
  expect(within(detail).getByText('778800')).toBeVisible()
  expect(http.post).toHaveBeenCalledWith(
    '/api/domestic/workspaces/4/bank-topups',
    { amount_fen: 1205 },
    expect.anything()
  )
})
test('a receiver confirms only with matching cash and independent statement reference', async () => {
  let confirmed = false
  http.get.mockImplementation(async () =>
    ok({ items: confirmed ? [] : [pending], total: confirmed ? 0 : 1 })
  )
  http.post.mockImplementation(async () => {
    confirmed = true
    return ok({ ...pending, status: 'completed' })
  })
  useAuthStore
    .getState()
    .auth.setUser({ id: 11, role: ROLE.SUPER_ADMIN, username: 'root' })
  provider(<DomesticBankReconciliation />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Reconcile payment' })
  )
  const dialog = screen.getByRole('dialog')
  const money = within(dialog).getByRole('spinbutton')
  const approve = within(dialog).getByRole('button', {
    name: 'Confirm receipt',
  })
  fireEvent.change(money, { target: { value: '12.04' } })
  fireEvent.change(within(dialog).getByRole('textbox'), {
    target: { value: 'LOCAL-1842' },
  })
  expect(approve).toBeDisabled()
  fireEvent.change(money, { target: { value: '12.05' } })
  fireEvent.click(approve)
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(http.post).toHaveBeenCalledWith(
    '/api/domestic/admin/bank-topups/14/confirm',
    { amount_fen: 1205, statement_reference: 'LOCAL-1842' },
    expect.anything()
  )
})
test('ordinary admin cannot request the bank ledger', () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 11, role: ROLE.ADMIN, username: 'ops' })
  provider(<DomesticBankReconciliation />)
  expect(screen.getByRole('alert')).toBeVisible()
  expect(http.get).not.toHaveBeenCalled()
})

test('the reconciliation page shows a compact empty state and switches to completed records', async () => {
  const user = userEvent.setup()
  http.get.mockImplementation(async (_url, config) =>
    ok(
      config.params.status === 'completed'
        ? { items: [{ ...pending, status: 'completed' }], total: 1 }
        : { items: [], total: 0 }
    )
  )
  useAuthStore.getState().auth.setUser({
    id: 11,
    role: ROLE.SUPER_ADMIN,
    username: 'root',
  })
  provider(<DomesticBankReconciliation />)

  expect(await screen.findByText('No records')).toBeVisible()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Pending', pressed: true })
  ).toBeVisible()
  const completed = screen.getByRole('button', { name: 'Completed' })
  completed.focus()
  await user.keyboard('{Enter}')

  expect(completed).toHaveAttribute('aria-pressed', 'true')
  expect(
    await screen.findByRole('row', { name: /BT-LOCAL.*Payer A/ })
  ).toBeVisible()
})

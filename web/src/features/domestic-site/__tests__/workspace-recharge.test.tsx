import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

import { DomesticRecharge } from '../workspace-recharge'

const http = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: http }))
const success = (data: unknown) => ({ data: { success: true, data } })
const order = {
  id: 21,
  order_no: 'BT-ORDER-21',
  amount_fen: 2000,
  status: 'pending',
}

function mount() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DomesticRecharge userId={9} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  http.get.mockReset()
  http.get.mockImplementation(async (path: string) => {
    if (path === '/api/user/self') return success({ quota: 2000 })
    if (path === '/api/domestic/workspace') {
      return success({
        account: { id: 4, kind: 'enterprise', owner_user_id: 9 },
        membership: { role: 'owner' },
        projects: [],
      })
    }
    if (path.endsWith('/campaign-grant')) return success(null)
    if (path.endsWith('/recipient')) return success({ enabled: false })
    if (path.endsWith('/bank-topups')) {
      return success({ items: [order], total: 1 })
    }
    if (path === '/api/user/topup/info') return success({})
    if (path.startsWith('/api/user/topup/self?')) {
      return success({
        items: [
          {
            id: 103,
            trade_no: 'EPAY-ORDER-103',
            money: 20,
            payment_method: 'alipay',
            status: 'success',
            create_time: Date.UTC(2026, 10, 29, 16, 10) / 1000,
          },
        ],
        total: 1,
      })
    }
    throw new Error(path)
  })
})

test('refreshes an enterprise bank order after reconciliation', async () => {
  const read = http.get.getMockImplementation()
  let reconciled = false
  http.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspaces/4/bank-topups' && reconciled) {
      return success({ items: [{ ...order, status: 'completed' }], total: 1 })
    }
    return read?.(path)
  })
  mount()
  const row = await screen.findByRole('row', { name: /BT-ORDER-21/ })
  expect(within(row).getByText('Pending')).toBeVisible()

  reconciled = true
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await within(row).findByText('Completed')).toBeVisible()
})

test('shows the recharge order creation date in Beijing time', async () => {
  mount()
  const table = await screen.findByRole('table', {
    name: 'Online recharge history',
  })
  expect(
    within(table).getByRole('columnheader', { name: 'Created at' })
  ).toBeVisible()
  const row = within(table).getByRole('row', { name: /EPAY-ORDER-103/ })
  expect(within(row).getByText(/11\/30\/26, 12:10:00/)).toBeVisible()
})

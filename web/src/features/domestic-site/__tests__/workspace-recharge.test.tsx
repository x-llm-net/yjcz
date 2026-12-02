import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'

import { DomesticRecharge } from '../workspace-recharge'

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: http }))
const success = (data: unknown) => ({ data: { success: true, data } })
const online = {
  order_no: 'CZ0123456789abcdef0123456789abcdef',
  amount_fen: 10000,
  method: 'alipay',
  provider: 'epay',
  status: 'pending',
  created_at: Date.UTC(2026, 10, 29, 16, 10) / 1000,
  can_pay: true,
}
const bank = {
  order_no: 'BT0123456789ABCDEF0123456789ABCDEF',
  amount_fen: 2000,
  method: 'bank',
  provider: 'bank',
  status: 'pending',
  created_at: Date.UTC(2026, 10, 29, 15, 10) / 1000,
  recipient: {
    account_name: 'Fixture',
    bank_name: 'Fixture bank',
    account_number: '0001',
  },
}
const base = '/api/domestic/workspaces/4'
let enterprise: boolean
let reconciled: boolean
let paid: boolean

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
  enterprise = true
  reconciled = false
  paid = false
  http.post.mockReset()
  http.get.mockReset()
  http.get.mockImplementation(async (path: string) => {
    if (path === '/api/user/self') return success({ quota: 2000 })
    if (path === '/api/domestic/workspace' || path === base) {
      return success({
        account: {
          id: 4,
          name: 'Fixture',
          kind: enterprise ? 'enterprise' : 'personal',
        },
        membership: { role: 'owner' },
        projects: [],
      })
    }
    if (path === '/api/domestic/workspaces') return success([])
    if (path.endsWith('/campaign-grant')) return success(null)
    if (path.endsWith('/recipient')) return success({ enabled: true })
    if (path === `${base}/recharge`) {
      const transfer = { ...bank, status: reconciled ? 'completed' : 'pending' }
      return success({
        items: enterprise ? [online, transfer] : [online],
        total: enterprise ? 2 : 1,
        online_enabled: true,
      })
    }
    if (path === `${base}/recharge/${bank.order_no}`) return success(bank)
    if (path === `${base}/recharge/${online.order_no}`) {
      return success(
        paid ? { ...online, status: 'success', can_pay: false } : online
      )
    }
    throw new Error(path)
  })
})

test('shows both methods in one ledger and refreshes the reconciled bank order', async () => {
  mount()
  const table = await screen.findByRole('table', { name: 'Recharge history' })
  const bankRow = within(table).getByRole('row', {
    name: /Corporate bank transfer/,
  })
  expect(within(bankRow).getByText('Pending reconciliation')).toBeVisible()
  const onlineRow = within(table).getByRole('row', { name: /Alipay/ })
  expect(within(onlineRow).getByText(/11\/30\/26, 12:10:00/)).toBeVisible()
  reconciled = true
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await within(bankRow).findByText('Credited')).toBeVisible()
})

test('personal owners can resume payment but have no bank transfer controls', async () => {
  enterprise = false
  mount()
  const table = await screen.findByRole('table', { name: 'Recharge history' })
  expect(
    screen.queryByRole('button', { name: 'Corporate bank transfer' })
  ).not.toBeInTheDocument()
  fireEvent.click(within(table).getByRole('button', { name: 'Details' }))
  expect(
    await screen.findByRole('button', { name: 'Continue to payment' })
  ).toBeVisible()
})

test('a credited order keeps its copy button beside the number and copies the full value', async () => {
  const user = userEvent.setup()
  paid = true
  enterprise = false
  mount()
  const table = await screen.findByRole('table', { name: 'Recharge history' })
  await user.click(within(table).getByRole('button', { name: 'Details' }))

  const dialog = within(
    await screen.findByRole('dialog', { name: 'Recharge order' })
  )
  expect(await dialog.findByText('Credited')).toBeVisible()
  const number = dialog.getByText(online.order_no)
  const copy = dialog.getByRole('button', { name: 'Copy to clipboard' })
  const valueCell = number.closest('dd')
  expect(valueCell).toHaveClass('flex', 'flex-nowrap')
  expect(valueCell).toContainElement(copy)
  await user.click(copy)
  expect(await navigator.clipboard.readText()).toBe(online.order_no)
})

test('creating a bank order opens the saved payment instructions', async () => {
  http.post.mockResolvedValue(success({ order_no: bank.order_no }))
  mount()
  fireEvent.click(
    await screen.findByRole('button', { name: 'Corporate bank transfer' })
  )
  fireEvent.change(
    await screen.findByRole('spinbutton', { name: 'Transfer amount' }),
    { target: { value: '20' } }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Create transfer order' }))
  expect(await screen.findByText('Fixture bank')).toBeVisible()
  expect(http.post).toHaveBeenCalledWith(`${base}/bank-topups`, {
    amount_fen: 2000,
  })
})

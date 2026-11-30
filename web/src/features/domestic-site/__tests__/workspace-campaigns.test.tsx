import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { DomesticCampaigns } from '../workspace-campaigns'

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api: transport }))
const url = '/api/domestic/admin/campaigns'
const ok = (data: unknown) => ({ data: { success: true, data } })

function show(role: number) {
  useAuthStore.getState().auth.setUser({ id: 7, username: 'operator', role })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DomesticCampaigns />
    </QueryClientProvider>
  )
}

afterEach(() => {
  vi.clearAllMocks()
})

test('standard admins cannot load grant recipients or access campaign controls', () => {
  show(ROLE.ADMIN)
  expect(screen.getByRole('alert')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Create activity' })
  ).not.toBeInTheDocument()
  expect(transport.get).not.toHaveBeenCalled()
})

test('creation sends integer fen and interprets the entered wall clock in Beijing', async () => {
  transport.get.mockResolvedValue(
    ok({ items: [], page: 1, page_size: 20, total: 0 })
  )
  transport.post.mockResolvedValue(ok({ id: 3 }))
  show(ROLE.SUPER_ADMIN)
  fireEvent.click(screen.getByRole('button', { name: 'Create activity' }))
  const dialog = within(screen.getByRole('dialog'))
  for (const [label, value] of [
    ['Activity name', 'First offer'],
    ['Public invitation code', 'm390'],
    ['Award per account (CNY)', '1.15'],
    ['Starts at (Beijing time)', '2027-01-02T00:00'],
    ['Ends at (Beijing time)', '2027-01-03T00:00'],
  ]) {
    fireEvent.change(dialog.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
  await waitFor(() =>
    expect(transport.post).toHaveBeenCalledWith(
      url,
      {
        title: 'First offer',
        code: 'M390',
        amount_fen: 115,
        starts_at: Date.UTC(2027, 0, 1, 16) / 1000,
        ends_at: Date.UTC(2027, 0, 2, 16) / 1000,
      },
      expect.anything()
    )
  )
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Activity created.'
  )
})

test('selected campaign filters the server ledger and pausing persists before displaying Resume', async () => {
  let enabled = true
  const recipient = {
    id: 22,
    account_id: 9987,
    user_id: 124,
    created_at: 1856000000,
    amount_fen: 100,
    code: 'Y390',
  }
  transport.get.mockImplementation(
    async (path: string, config: { params: { campaign_id?: number } }) => {
      if (path !== url) {
        const items = config.params.campaign_id === 3 ? [recipient] : []
        return ok({ page: 1, page_size: 20, total: items.length, items })
      }
      return ok({
        page: 1,
        page_size: 20,
        total: 1,
        items: [
          {
            id: 3,
            title: 'Offer',
            code: 'Y390',
            starts_at: 1,
            ends_at: 4102444800,
            amount_fen: 100,
            issued_count: 1,
            issued_amount_fen: 100,
            enabled,
          },
        ],
      })
    }
  )
  transport.patch.mockImplementation(async () => {
    enabled = false
    return ok(null)
  })
  show(ROLE.SUPER_ADMIN)
  const list = within(
    await screen.findByRole('table', { name: 'Registration activities' })
  )
  fireEvent.click(list.getByRole('button', { name: 'Award ledger' }))
  expect(await screen.findByRole('cell', { name: '9987' })).toBeVisible()
  fireEvent.click(list.getByRole('button', { name: 'Pause' }))
  expect(await list.findByRole('button', { name: 'Resume' })).toBeVisible()
  expect(transport.patch).toHaveBeenCalledWith(
    `${url}/3`,
    { enabled: false },
    expect.anything()
  )
})

test('copies a registration link for the selected activity using the current origin', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  })
  try {
    transport.get.mockImplementation(async (path: string) => {
      const items =
        path === url
          ? ['Y390', '1E02'].map((code, index) => ({
              id: index + 1,
              title: `Offer ${code}`,
              code,
              starts_at: 1,
              ends_at: 4102444800,
              amount_fen: 100,
              issued_count: 0,
              issued_amount_fen: 0,
              enabled: true,
            }))
          : []
      return ok({ page: 1, page_size: 20, total: items.length, items })
    })
    show(ROLE.SUPER_ADMIN)
    const row = await screen.findByRole('row', { name: /Offer 1E02/ })
    fireEvent.click(
      within(row).getByRole('button', { name: 'Copy registration link' })
    )
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledExactlyOnceWith(
        `${window.location.origin}/sign-up?campaign=%221E02%22`
      )
    )
    expect(transport.post).not.toHaveBeenCalled()
    expect(transport.patch).not.toHaveBeenCalled()
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

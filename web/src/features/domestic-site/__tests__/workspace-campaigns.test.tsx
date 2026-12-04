import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
        new QueryClient({
          defaultOptions: {
            queries: { retry: false, refetchOnWindowFocus: false },
          },
        })
      }
    >
      <DomesticCampaigns />
    </QueryClientProvider>
  )
}

afterEach(() => {
  focusManager.setFocused(undefined)
  vi.useRealTimers()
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
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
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
    ['Starts at (Beijing time)', '2026-12-30T00:00'],
    ['Ends at (Beijing time)', '2026-12-31T00:00'],
  ]) {
    fireEvent.change(dialog.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
  expect(await dialog.findByText('Invalid campaign settings')).toBeVisible()
  expect(transport.post).not.toHaveBeenCalled()
  fireEvent.change(dialog.getByLabelText('Starts at (Beijing time)'), {
    target: { value: '2027-01-02T00:00' },
  })
  fireEvent.change(
    dialog.getByLabelText('Ends at (Beijing time)', {
      exact: false,
    }),
    {
      target: { value: '2027-01-03T00:00' },
    }
  )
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

test('model discount activity saves selected models, public copy and dates as a paused promotion', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/catalog') {
      return ok([
        {
          model_name: 'deepseek-chat',
          family: 'deepseek',
          pricing_available: true,
        },
      ])
    }
    return ok({ items: [], page: 1, page_size: 20, total: 0 })
  })
  transport.post.mockResolvedValue(ok(null))
  show(ROLE.SUPER_ADMIN)
  fireEvent.click(
    screen.getByRole('tab', { name: 'Model discount activities' })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Create activity' }))
  const dialog = within(screen.getByRole('dialog'))
  const models = dialog.getByRole('combobox', { name: 'Select models' })
  await waitFor(() => expect(models).toBeEnabled())
  const user = userEvent.setup()
  await user.type(models, 'deepseek')
  await user.click(await screen.findByRole('option', { name: 'deepseek-chat' }))
  await user.selectOptions(
    dialog.getByLabelText('Eligible accounts'),
    'enterprise'
  )
  for (const [label, value] of [
    ['Activity name', 'DeepSeek week'],
    ['Public activity description', 'Launch week pricing for all accounts.'],
    ['Percent of list price (%)', '50'],
    ['Starts at (Beijing time)', '2027-01-02T00:00'],
    ['Ends at (Beijing time)', '2027-01-03T00:00'],
  ]) {
    fireEvent.change(dialog.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(
    dialog.getByRole('button', { name: 'Create paused activity' })
  )
  await waitFor(() =>
    expect(transport.post).toHaveBeenCalledWith(
      `${url}/model-promotions`,
      {
        title: 'DeepSeek week',
        description: 'Launch week pricing for all accounts.',
        model_names: ['deepseek-chat'],
        audience: 'enterprise',
        basis_points: 5000,
        starts_at: Date.UTC(2027, 0, 1, 16) / 1000,
        ends_at: Date.UTC(2027, 0, 2, 16) / 1000,
      },
      expect.anything()
    )
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
})

test('an open campaign list updates at the start and end without making new requests', async () => {
  vi.useFakeTimers()
  const baseline = new Date('2027-01-01T00:00:00Z')
  vi.setSystemTime(baseline)
  const start = baseline.getTime() / 1000 + 20
  const end = start + 10
  transport.get.mockImplementation(async (path: string) => {
    const items =
      path === url
        ? [
            {
              id: 3,
              title: 'Timed offer',
              code: 'T390',
              starts_at: start,
              ends_at: end,
              amount_fen: 100,
              issued_count: 0,
              issued_amount_fen: 0,
              enabled: true,
            },
          ]
        : []
    return ok({ page: 1, page_size: 20, total: items.length, items })
  })
  show(ROLE.SUPER_ADMIN)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10)
  })
  const row = within(screen.getByRole('row', { name: /Timed offer/ }))
  expect(row.getByText('Upcoming')).toBeVisible()
  const initialRequests = transport.get.mock.calls.length

  await act(async () => {
    await vi.advanceTimersByTimeAsync(19990)
  })
  expect(row.getByText('Active')).toBeVisible()
  expect(row.getByRole('button', { name: 'Pause' })).toBeVisible()

  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000)
  })
  expect(row.getByText('Ended')).toBeVisible()
  expect(row.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument()
  expect(transport.get).toHaveBeenCalledTimes(initialRequests)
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

test('returning to activity management refreshes both totals and the award ledger', async () => {
  let issued = false
  transport.get.mockImplementation(async (path: string) => {
    if (path === url) {
      return ok({
        page: 1,
        page_size: 20,
        total: 1,
        items: [
          {
            id: 3,
            title: 'Offer',
            code: 'BACK',
            starts_at: 1,
            ends_at: 4102444800,
            amount_fen: 300,
            issued_count: issued ? 1 : 0,
            issued_amount_fen: issued ? 300 : 0,
            enabled: true,
          },
        ],
      })
    }
    const recipient = {
      id: 4,
      account_id: 9987,
      user_id: 146,
      created_at: 1856000000,
      amount_fen: 300,
      code: 'BACK',
    }
    const items = issued ? [recipient] : []
    return ok({ page: 1, page_size: 20, total: items.length, items })
  })
  show(ROLE.SUPER_ADMIN)
  const row = within(await screen.findByRole('row', { name: /Offer/ }))
  expect(row.getByRole('cell', { name: '0' })).toBeVisible()
  expect(await screen.findByText('No awards issued yet')).toBeVisible()

  act(() => focusManager.setFocused(false))
  issued = true
  act(() => focusManager.setFocused(true))
  expect(await row.findByRole('cell', { name: '1' })).toBeVisible()
  expect(await screen.findByRole('cell', { name: '9987' })).toBeVisible()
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

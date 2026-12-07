import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import DomesticPromotions from '../workspace-promotions'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }))
vi.mock('@/lib/api', () => ({ api }))

const link = {
  id: 1,
  code: 'GEO1',
  channel: 'GEO',
  partner_username: 'creator',
  enabled: true,
  tiers: [{ through_month: 3, basis_points: 1000 }],
  visits: 30,
  signups: 3,
  paying: 1,
  net_cash_fen: 10000,
  commission_fen: 1000,
}
const response = (data: unknown) => ({ data: { success: true, data } })

function show(admin: boolean) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DomesticPromotions userId={9} admin={admin} />
    </QueryClientProvider>
  )
}

afterEach(() => vi.resetAllMocks())

test('the withdrawal table offers the next action only while a withdrawal is active', async () => {
  const user = userEvent.setup()
  api.get.mockResolvedValue(
    response({
      links: [],
      orders: [],
      available_fen: 0,
      withdrawals: [
        { id: 1, partner_username: 'pending-partner', status: 'pending' },
        { id: 2, partner_username: 'processing-partner', status: 'processing' },
        { id: 3, partner_username: 'paid-partner', status: 'paid' },
      ].map((item) => ({
        ...item,
        amount_fen: 150,
        created_at: 1796544000,
      })),
    })
  )
  show(true)
  await user.click(await screen.findByRole('button', { name: 'Withdrawals' }))
  const pending = within(screen.getByRole('row', { name: /pending-partner/ }))
  const processing = within(
    screen.getByRole('row', { name: /processing-partner/ })
  )
  const paid = within(screen.getByRole('row', { name: /paid-partner/ }))
  const start = pending.getByRole('button', { name: 'Start processing' })
  expect(pending.getByRole('button', { name: 'Reject' })).toBeVisible()
  expect(
    processing.getByRole('button', { name: 'Record payout' })
  ).toBeVisible()
  expect(paid.queryByRole('button')).not.toBeInTheDocument()

  start.focus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('dialog', { name: 'Start processing' })).toBeVisible()
})

test('a partner can request an available commission and see the pending withdrawal', async () => {
  const user = userEvent.setup()
  let submitted = false
  api.get.mockImplementation(async () =>
    response({
      links: [link],
      orders: [],
      available_fen: submitted ? 0 : 1000,
      withdrawals: submitted
        ? [
            {
              id: 1,
              amount_fen: 1000,
              status: 'pending',
              created_at: 1796544000,
            },
          ]
        : [],
    })
  )
  api.post.mockImplementation(async () => {
    submitted = true
    return response(null)
  })
  show(false)
  await user.click(
    await screen.findByRole('button', { name: 'Request withdrawal' })
  )
  const dialog = screen.getByRole('alertdialog')
  expect(within(dialog).getByText(/1–10 business days/)).toBeVisible()
  await user.click(
    within(dialog).getByRole('button', { name: 'Request withdrawal' })
  )
  expect(api.post).toHaveBeenCalledWith('/api/domestic/promotion/withdrawals', {
    amount_fen: 1000,
  })
  expect(
    await screen.findByText('You have a withdrawal in progress.')
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Request withdrawal' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Withdrawals' }))
  expect(screen.getByText('Pending review')).toBeVisible()
})

test('an administrator selects an eligible partner before saving a commission link', async () => {
  const user = userEvent.setup()
  api.get.mockImplementation(async (path, config) =>
    path === '/api/domestic/admin/promotion/partners'
      ? response(config.params.keyword === 'cre' ? ['creator'] : [])
      : response({ links: [], orders: [], withdrawals: [], available_fen: 0 })
  )
  api.put.mockResolvedValue(response(null))
  show(true)
  await user.click(
    await screen.findByRole('button', { name: 'Create promotion link' })
  )
  const dialog = screen.getByRole('dialog')
  await user.type(within(dialog).getByLabelText('Promotion code'), 'GEO1')
  await user.type(
    within(dialog).getByLabelText('Channel', { exact: true }),
    'GEO'
  )
  const partner = within(dialog).getByRole('combobox', {
    name: 'Partner username',
  })
  const save = within(dialog).getByRole('button', { name: 'Save' })
  await user.type(partner, 'unknown')
  expect(await screen.findByText('No results found')).toBeVisible()
  expect(save).toBeDisabled()
  await user.clear(partner)
  await user.type(partner, 'cre')
  await user.click(await screen.findByRole('option', { name: 'creator' }))
  expect(partner).toHaveValue('creator')
  await user.click(within(dialog).getByRole('button', { name: 'Add tier' }))
  await user.click(save)
  expect(api.put).toHaveBeenCalledWith('/api/domestic/admin/promotion/links', {
    id: 0,
    code: 'GEO1',
    channel: 'GEO',
    partner_username: 'creator',
    enabled: true,
    tiers: [
      { through_month: 3, basis_points: 1000 },
      { through_month: 12, basis_points: 500 },
    ],
  })
})

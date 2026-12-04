import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { DomesticInvoicePage, type Invoice } from '../workspace-invoices'

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: http }))

const request: Invoice = {
  id: 12,
  account_id: 4,
  title: 'Example Company',
  billing_month: '2025-01',
  tax_id: '9123456789ABCDEF12',
  email: 'billing@example.com',
  status: 'pending',
  amount_fen: 0,
  created_at: 1738368000,
}
const ok = (data: unknown) => ({ data: { success: true, data } })

function show(review: boolean) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DomesticInvoicePage userId={9} review={review} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  useAuthStore.getState().auth.setUser(null)
  vi.resetAllMocks()
})

test('an enterprise administrator submits the billing month and delivery details and sees the request', async () => {
  let submitted = false
  http.get.mockImplementation(async (url: string) => {
    if (url === '/api/domestic/workspace') {
      return ok({
        account: { id: 4, kind: 'enterprise' },
        membership: { role: 'admin' },
        projects: [],
      })
    }
    if (url === '/api/domestic/workspaces') return ok([])
    return ok({ items: submitted ? [request] : [], total: submitted ? 1 : 0 })
  })
  http.post.mockImplementation(async () => {
    submitted = true
    return ok(request)
  })
  const user = userEvent.setup()
  show(false)
  await user.click(
    await screen.findByRole('button', { name: 'Apply for an invoice' })
  )
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('Billing month'), {
    target: { value: '2025-01' },
  })
  await user.type(
    dialog.getByRole('textbox', { name: 'Invoice title' }),
    request.title
  )
  await user.type(
    dialog.getByRole('textbox', { name: 'Tax ID' }),
    request.tax_id
  )
  await user.type(
    dialog.getByRole('textbox', { name: 'Email address' }),
    request.email
  )
  await user.click(dialog.getByRole('button', { name: 'Submit' }))

  expect(
    await screen.findByRole('row', { name: /Example Company.*Pending review/ })
  ).toBeVisible()
  expect(http.post).toHaveBeenCalledWith(
    '/api/domestic/workspaces/4/invoices',
    {
      billing_month: '2025-01',
      title: request.title,
      tax_id: request.tax_id,
      email: request.email,
    },
    expect.anything()
  )
})

test('finance records the invoice number and exact RMB amount and the result is visible in details', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 9, username: 'finance', role: ROLE.SUPER_ADMIN })
  let row = request
  http.get.mockImplementation(async () => ok({ items: [row], total: 1 }))
  http.post.mockImplementation(async () => {
    row = {
      ...row,
      status: 'issued',
      amount_fen: 1205,
      invoice_number: 'TEST-12',
    }
    return ok(row)
  })
  const user = userEvent.setup()
  show(true)
  await user.click(
    await screen.findByRole('button', { name: 'Invoice review' })
  )
  const dialog = within(screen.getByRole('dialog'))
  const save = dialog.getByRole('button', { name: 'Save' })
  expect(save).toBeDisabled()
  await user.type(
    dialog.getByRole('textbox', { name: 'Amount (CNY)' }),
    '12.05'
  )
  await user.type(
    dialog.getByRole('textbox', { name: 'Invoice number' }),
    'TEST-12'
  )
  await user.click(save)

  expect(
    await screen.findByRole('row', { name: /Invoice issued.*¥12\.05/ })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Details' }))
  expect(within(screen.getByRole('dialog')).getByText('TEST-12')).toBeVisible()
  expect(http.post).toHaveBeenCalledWith(
    '/api/domestic/admin/invoices/12/review',
    {
      status: 'issued',
      amount_fen: 1205,
      invoice_number: 'TEST-12',
    },
    expect.anything()
  )
})

test('a regular enterprise member does not load financial application records', async () => {
  http.get.mockImplementation(async (url: string) =>
    ok(
      url === '/api/domestic/workspace'
        ? {
            account: { id: 4, kind: 'enterprise' },
            membership: { role: 'member' },
            projects: [],
          }
        : []
    )
  )
  show(false)
  expect(
    await screen.findByText(
      /available to enterprise account owners and administrators/
    )
  ).toBeVisible()
  expect(http.get).not.toHaveBeenCalledWith(
    '/api/domestic/workspaces/4/invoices',
    expect.anything()
  )
})

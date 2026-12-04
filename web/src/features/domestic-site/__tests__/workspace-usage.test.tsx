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
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { formatLogQuota } from '@/lib/format'

import { DomesticWorkspaceUsage } from '../workspace-usage'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { get } }))

test('a bill row shows its recorded price tier and token counts with the posted charge', async () => {
  get.mockImplementation(async (path: string) => ({
    data: {
      success: true,
      data:
        path === '/api/domestic/workspace'
          ? { projects: [] }
          : {
              page: 1,
              page_size: 20,
              total: 1,
              items: [
                {
                  id: 1,
                  project_id: 7,
                  request_id: 'recorded-charge',
                  created_at: 1796308800,
                  key_id: 9,
                  key_name: 'app',
                  model_name: 'deepseek-v4.1-flash',
                  matched_tier: 'off_peak',
                  discount_basis_points: 9000,
                  event_type: 'charge',
                  quota: 2500,
                  input_tokens: 1200,
                  output_tokens: 80,
                },
              ],
            },
    },
  }))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceUsage userId={4} mode='bills' />
    </QueryClientProvider>
  )

  const bill = within(
    await screen.findByRole('row', { name: /recorded-charge/ })
  )
  expect(bill.getByRole('cell', { name: 'deepseek-v4.1-flash' })).toBeVisible()
  expect(bill.getByRole('cell', { name: 'Off-peak pricing' })).toBeVisible()
  expect(
    screen.getByRole('columnheader', { name: 'Input tokens' })
  ).toBeVisible()
  expect(
    screen.getByRole('columnheader', { name: 'Output tokens' })
  ).toBeVisible()
  expect(bill.getByRole('cell', { name: '1,200' })).toBeVisible()
  expect(bill.getByRole('cell', { name: '80' })).toBeVisible()
  expect(bill.getByRole('cell', { name: '90%' })).toBeVisible()
  expect(bill.getByText(formatLogQuota(2500))).toBeVisible()
})

test('the account ledger keeps its server totals across pages and filters by project for Beijing calendar dates', async () => {
  const user = userEvent.setup()
  const firstRequestId = '202612020722556258400008268d9d6JkqGRVIv'
  const reads: { path: string; params: Record<string, number> }[] = []
  get.mockImplementation(
    async (path: string, config: { params: Record<string, number> }) => {
      if (path === '/api/domestic/workspace') {
        return {
          data: {
            success: true,
            data: { projects: [{ id: 7, name: 'Lab', is_default: false }] },
          },
        }
      }
      const params = config.params
      reads.push({ path, params })
      return {
        data: {
          success: true,
          data: {
            page: params.page,
            page_size: params.page_size,
            total: 21,
            charged_quota: 35000,
            refunded_quota: 7000,
            net_quota: 28000,
            input_tokens: 125,
            output_tokens: 25,
            items: [
              {
                id: params.page,
                project_id: 7,
                request_id:
                  params.page === 1 ? firstRequestId : `request-${params.page}`,
                created_at: 1893456000,
                key_id: 9,
                key_name: 'app',
                model_name: 'deepseek-chat',
                event_type: params.page === 1 ? 'charge' : 'refund',
                quota: params.page === 1 ? 2000 : 300,
                input_tokens: 18,
                output_tokens: 9,
              },
            ],
          },
        },
      }
    }
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceUsage userId={4} mode='usage' />
    </QueryClientProvider>
  )

  const requestCell = await screen.findByRole('cell', {
    name: new RegExp(firstRequestId),
  })
  expect(requestCell).toBeVisible()
  expect(within(requestCell).getByText(firstRequestId)).toHaveClass(
    'whitespace-nowrap'
  )
  const copyRequest = within(requestCell).getByRole('button', {
    name: 'Copy Request ID',
  })
  copyRequest.focus()
  await user.keyboard('{Enter}')
  expect(await navigator.clipboard.readText()).toBe(firstRequestId)
  expect(reads[0].path).toBe('/api/domestic/usage')
  expect(reads[0].params).toMatchObject({ daily: true })
  const filter = screen.getByRole('button', { name: 'Filter' })
  expect(filter).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.queryByRole('button', { name: /^Clear$/ })
  ).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Request ID' })).toBeNull()
  expect(
    screen.queryByRole('combobox', { name: 'Member' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('cell', { name: 'Lab' })).toBeVisible()
  expect(screen.getByText(formatLogQuota(28000))).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
  expect(await screen.findByText('request-2')).toBeVisible()
  expect(screen.getByRole('cell', { name: 'Refund' })).toBeVisible()
  expect(screen.getByText(formatLogQuota(28000))).toBeVisible()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Per page' }),
    '50'
  )
  await waitFor(() =>
    expect(reads.at(-1)?.params).toMatchObject({ page: 1, page_size: 50 })
  )

  fireEvent.click(filter)
  expect(filter).toHaveAttribute('aria-expanded', 'true')
  const project = screen.getByRole('combobox', { name: 'Project' })
  expect(project).toHaveDisplayValue('All projects')
  await user.selectOptions(project, '7')
  await waitFor(() =>
    expect(reads.at(-1)).toMatchObject({
      path: '/api/domestic/projects/7/usage',
      params: { page: 1 },
    })
  )
  fireEvent.change(screen.getByLabelText('Start'), {
    target: { value: '2030-01-01' },
  })
  fireEvent.change(screen.getByLabelText('End'), {
    target: { value: '2030-01-01' },
  })
  await waitFor(() =>
    expect(reads.at(-1)?.params).toMatchObject({
      start_timestamp: 1893427200,
      end_timestamp: 1893513600,
    })
  )
  const beforeInvalidRange = reads.length
  fireEvent.change(screen.getByLabelText('Start'), {
    target: { value: '2030-01-02' },
  })
  expect(screen.getByRole('alert')).toBeVisible()
  expect(reads).toHaveLength(beforeInvalidRange)
})

test('applying analytics filters collapses the filter tray', async () => {
  const usageReads: Record<string, unknown>[] = []
  get.mockImplementation(
    async (path: string, config?: { params?: Record<string, unknown> }) => {
      if (path === '/api/domestic/workspace') {
        return { data: { success: true, data: { projects: [] } } }
      }
      const params = config?.params ?? {}
      usageReads.push(params)
      return {
        data: {
          success: true,
          data: {
            items: [],
            page: 1,
            page_size: 20,
            total: 0,
            charged_quota: 0,
            refunded_quota: 0,
            net_quota: 0,
            input_tokens: 0,
            output_tokens: 0,
            filters: { keys: [{ id: 9, name: 'app' }], models: [] },
            daily: [],
          },
        },
      }
    }
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DomesticWorkspaceUsage userId={4} mode='usage' />
    </QueryClientProvider>
  )

  const filter = await screen.findByRole('button', { name: 'Filter' })
  expect(filter).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(filter)
  const requestFilter = await screen.findByRole('textbox', {
    name: 'Request ID',
  })
  fireEvent.change(requestFilter, {
    target: { value: 'req-9' },
  })
  expect(requestFilter).toHaveValue('req-9')
  const apply = screen.getByRole('button', { name: 'Apply' })
  expect(apply).toBeEnabled()
  fireEvent.click(apply)
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Filter' })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
  )
  await waitFor(() => expect(usageReads.at(-1)?.request_id).toBe('req-9'))
  expect(
    screen.queryByRole('textbox', { name: 'Request ID' })
  ).not.toBeInTheDocument()
})

test('querying bills with the same filters fetches new records immediately', async ({
  onTestFinished,
}) => {
  let requestId = 'initial-charge'
  get.mockImplementation(
    async (path: string, options?: { params?: { page_size: number } }) => ({
      data: {
        success: true,
        data:
          path === '/api/domestic/workspace'
            ? { projects: [] }
            : {
                items:
                  options?.params?.page_size === 1
                    ? []
                    : [
                        {
                          id: 1,
                          request_id: requestId,
                          created_at: 1835452800,
                        },
                      ],
                total: 1,
                page: 1,
                page_size: options?.params?.page_size,
              },
      },
    })
  )
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DomesticWorkspaceUsage userId={4} mode='bills' />
    </QueryClientProvider>
  )
  onTestFinished(() => view.unmount())

  expect(await screen.findByText('initial-charge')).toBeVisible()
  requestId = 'manually-refreshed-charge'
  const query = screen.getByRole('button', { name: 'Query' })
  expect(query).toBeEnabled()
  query.focus()
  await userEvent.setup().keyboard('{Enter}')
  expect(await screen.findByText('manually-refreshed-charge')).toBeVisible()
})

test('open bills refresh the applied filters while visible and preserve unsubmitted edits', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2028-03-11T12:00:00+08:00'))
  focusManager.setFocused(true)
  onTestFinished(() => {
    focusManager.setFocused(undefined)
    vi.useRealTimers()
  })
  let requestId = 'initial-charge'
  get.mockImplementation(
    async (
      path: string,
      options?: { params?: { page_size: number; request_id?: string } }
    ) => ({
      data: {
        success: true,
        data:
          path === '/api/domestic/workspace'
            ? { projects: [] }
            : {
                items:
                  options?.params?.page_size === 1 ||
                  options?.params?.request_id
                    ? []
                    : [
                        {
                          id: 1,
                          request_id: requestId,
                          created_at: 1835452800,
                        },
                      ],
                total: 1,
                page: 1,
                page_size: options?.params?.page_size,
              },
      },
    })
  )
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <DomesticWorkspaceUsage userId={4} mode='bills' />
    </QueryClientProvider>
  )
  onTestFinished(() => view.unmount())

  await act(() => vi.advanceTimersByTimeAsync(10))
  expect(screen.getByText('initial-charge')).toBeVisible()
  const draft = screen.getByRole('textbox', { name: 'Request ID' })
  fireEvent.change(draft, { target: { value: 'typed-draft' } })
  requestId = 'automatically-refreshed-charge'
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(screen.getByText('automatically-refreshed-charge')).toBeVisible()
  expect(draft).toHaveValue('typed-draft')

  act(() => focusManager.setFocused(false))
  requestId = 'charge-while-away'
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(screen.queryByText('charge-while-away')).not.toBeInTheDocument()

  await act(async () => {
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(10)
  })
  expect(screen.getByText('charge-while-away')).toBeVisible()
})

test('billing defaults to the current Beijing month and keeps custom dates separate from usage', async ({
  onTestFinished,
}) => {
  const now = vi
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2028-02-29T16:00:00Z'))
  onTestFinished(() => now.mockRestore())
  const requestId = 'billing-request-with-a-long-identifier-0001'
  get.mockImplementation(
    async (
      path: string,
      options: { params: { page: number; page_size: number } }
    ) => ({
      data: {
        success: true,
        data:
          path === '/api/domestic/workspace'
            ? { projects: [] }
            : {
                page: options.params.page,
                page_size: options.params.page_size,
                total: 1,
                charged_quota: 120,
                refunded_quota: 0,
                net_quota: 120,
                input_tokens: 7,
                output_tokens: 1,
                items: [
                  {
                    id: 1,
                    project_id: 7,
                    request_id: requestId,
                    created_at: 1835452800,
                    key_id: 9,
                    key_name: 'app',
                    model_name: 'deepseek-chat',
                    event_type: 'charge',
                    quota: 120,
                    input_tokens: 7,
                    output_tokens: 1,
                  },
                ],
              },
      },
    })
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceUsage userId={5} mode='bills' />
    </QueryClientProvider>
  )
  const monthly = await screen.findByRole('table', {
    name: 'Monthly statements',
  })
  expect(within(monthly).getByRole('row', { name: /2028\/03/ })).toBeVisible()
  expect(within(monthly).getByRole('row', { name: /2028\/02/ })).toBeVisible()
  expect(
    within(monthly).queryByRole('columnheader', { name: 'Actions' })
  ).not.toBeInTheDocument()
  expect(
    within(monthly).queryByRole('button', { name: 'View details' })
  ).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Billing month')).not.toBeInTheDocument()
  expect(await screen.findByLabelText('Start')).toHaveValue('2028-03-01')
  expect(screen.getByLabelText('End')).toHaveValue('2028-03-31')
  const request = await screen.findByText(requestId)
  expect(request).toHaveClass('whitespace-nowrap')
  expect(
    within(screen.getByRole('cell', { name: new RegExp(requestId) })).getByRole(
      'button',
      { name: 'Copy Request ID' }
    )
  ).toBeVisible()
  expect(
    screen.getByText('Totals update as charges and refunds are recorded.')
  ).toBeVisible()
  fireEvent.change(screen.getByLabelText('Start'), {
    target: { value: '2028-02-01' },
  })
  fireEvent.change(screen.getByLabelText('End'), {
    target: { value: '2028-02-29' },
  })
  expect(screen.getByLabelText('Start')).toHaveValue('2028-02-01')
  expect(screen.getByLabelText('End')).toHaveValue('2028-02-29')
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/domestic/usage',
      expect.objectContaining({
        params: expect.objectContaining({
          start_timestamp: Date.parse('2028-01-31T16:00:00Z') / 1000,
          end_timestamp: Date.parse('2028-02-29T16:00:00Z') / 1000,
          page: 1,
          page_size: 20,
        }),
      })
    )
  )
  fireEvent.change(screen.getByLabelText('End'), {
    target: { value: '2028-02-18' },
  })
  view.rerender(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceUsage userId={5} mode='usage' />
    </QueryClientProvider>
  )
  expect(screen.getByLabelText('Start')).toHaveValue('2028-02-01')
  expect(screen.getByLabelText('End')).toHaveValue('2028-03-01')
  view.rerender(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceUsage userId={5} mode='bills' />
    </QueryClientProvider>
  )
  expect(screen.getByLabelText('Start')).toHaveValue('2028-02-01')
  expect(screen.getByLabelText('End')).toHaveValue('2028-02-18')
  fireEvent.click(screen.getByRole('button', { name: 'Clear dates' }))
  expect(screen.getByLabelText('Start')).toHaveValue('')
  expect(screen.getByLabelText('End')).toHaveValue('')
})

test('the project summary drills into a bill while retaining the accounting month and filters', async () => {
  get.mockImplementation(
    async (path: string, config: { params: Record<string, unknown> }) => {
      if (path === '/api/domestic/workspace') {
        return {
          data: {
            success: true,
            data: {
              account: { id: 28, kind: 'enterprise' },
              membership: { role: 'owner' },
              projects: [
                { id: 7, name: 'Lab', is_default: false },
                { id: 9, name: 'Production', is_default: false },
              ],
            },
          },
        }
      }
      if (path === '/api/domestic/workspaces') {
        return { data: { success: true, data: [] } }
      }
      return {
        data: {
          success: true,
          data: {
            page: config.params.page,
            page_size: config.params.page_size,
            total: 21,
            charged_quota: 50000,
            refunded_quota: 150000,
            net_quota: -100000,
            items: [],
            filters: {
              keys: [{ id: 19, name: 'media' }],
              models: ['seedream'],
              members: [{ id: 17, name: 'Former member' }],
            },
            ...(config.params.project_summary
              ? {
                  project_summary: [
                    {
                      project_id: 9,
                      project_name: 'Production',
                      charged_quota: 50000,
                      refunded_quota: 150000,
                      net_quota: -100000,
                    },
                  ],
                }
              : {}),
          },
        },
      }
    }
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceUsage userId={8} mode='bills' />
    </QueryClientProvider>
  )
  fireEvent.change(await screen.findByLabelText('Start'), {
    target: { value: '2028-02-01' },
  })
  fireEvent.change(screen.getByLabelText('End'), {
    target: { value: '2028-02-29' },
  })
  const summary = await screen.findByRole('table', { name: 'Project summary' })
  const row = within(summary).getByRole('row', { name: /Production/ })
  for (const amount of [50000, 150000, -100000]) {
    expect(
      within(row).getByRole('cell', { name: formatLogQuota(amount) })
    ).toBeVisible()
  }

  fireEvent.change(screen.getByRole('combobox', { name: 'Member' }), {
    target: { value: '17' },
  })
  fireEvent.change(screen.getByLabelText('API Key'), {
    target: { value: '19' },
  })
  fireEvent.change(screen.getByLabelText('Model'), {
    target: { value: 'seedream' },
  })
  fireEvent.change(screen.getByLabelText('Task ID'), {
    target: { value: 'task_A' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Query' }))
  const activeFilters = {
    start_timestamp: Date.parse('2028-01-31T16:00:00Z') / 1000,
    end_timestamp: Date.parse('2028-02-29T16:00:00Z') / 1000,
    member_id: 17,
    token_id: 19,
    model_name: 'seedream',
    task_id: 'task_A',
  }
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/domestic/usage',
      expect.objectContaining({
        params: expect.objectContaining({
          ...activeFilters,
          page: 1,
          project_summary: true,
        }),
      })
    )
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Next page' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/domestic/usage',
      expect.objectContaining({ params: expect.objectContaining({ page: 2 }) })
    )
  )
  const drilldown = await within(
    await screen.findByRole('table', { name: 'Project summary' })
  ).findByRole('button', { name: 'Production' })
  fireEvent.click(drilldown)
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/domestic/projects/9/usage',
      expect.objectContaining({
        params: expect.objectContaining({ ...activeFilters, page: 1 }),
      })
    )
  )
  expect(get.mock.lastCall?.[1].params).not.toHaveProperty('project_summary')
  expect(screen.getByLabelText('Project')).toHaveValue('9')
  expect(screen.getByLabelText('Project')).toHaveFocus()
  expect(
    screen.queryByRole('table', { name: 'Project summary' })
  ).not.toBeInTheDocument()
})

test('the Beijing seven-day trend drills into a refund day with the same filters', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2028-02-29T16:00:00Z'))
  const user = userEvent.setup()
  const refundDay = {
    date: '2028-02-27',
    charged_quota: 0,
    refunded_quota: 7000,
    net_quota: -7000,
  }
  const chargeDay = {
    date: '2028-02-29',
    charged_quota: 25000,
    refunded_quota: 0,
    net_quota: 25000,
  }
  const drillStart = Date.UTC(2028, 1, 26, 16) / 1000
  const drillEnd = Date.UTC(2028, 1, 27, 16) / 1000
  get.mockImplementation(
    async (path: string, config: { params: Record<string, unknown> }) => {
      if (path === '/api/domestic/workspace') {
        return {
          data: {
            success: true,
            data: { projects: [{ id: 7, name: 'Lab', is_default: false }] },
          },
        }
      }
      const drill = config.params.start_timestamp === drillStart
      return {
        data: {
          success: true,
          data: {
            items: [],
            total: 0,
            page: 1,
            page_size: 20,
            charged_quota: 25000,
            refunded_quota: 7000,
            net_quota: 18000,
            input_tokens: 0,
            output_tokens: 0,
            ...(config.params.daily === true && {
              daily: drill ? [refundDay] : [refundDay, chargeDay],
            }),
          },
        },
      }
    }
  )
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DomesticWorkspaceUsage userId={4} mode='usage' />
    </QueryClientProvider>
  )

  fireEvent.click(await screen.findByRole('button', { name: 'Filter' }))
  fireEvent.change(await screen.findByLabelText('Project'), {
    target: { value: '7' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Request ID' }), {
    target: { value: 'request-42' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  expect(
    await screen.findByRole('heading', { name: 'Daily cost trend' })
  ).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }))
  const date = await screen.findByRole('combobox', { name: 'Date' })
  expect(date).toHaveValue('2028-02-29')
  expect(get).toHaveBeenCalledWith(
    '/api/domestic/projects/7/usage',
    expect.objectContaining({
      params: expect.objectContaining({
        daily: true,
        request_id: 'request-42',
        start_timestamp: Date.UTC(2028, 1, 23, 16) / 1000,
        end_timestamp: Date.UTC(2028, 2, 1, 16) / 1000,
      }),
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }))
  expect(screen.getByLabelText('Start')).toHaveValue('2028-02-01')
  expect(screen.getByLabelText('End')).toHaveValue('2028-03-01')
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/domestic/projects/7/usage',
      expect.objectContaining({
        params: expect.objectContaining({
          daily: true,
          request_id: 'request-42',
          start_timestamp: Date.UTC(2028, 0, 31, 16) / 1000,
          end_timestamp: Date.UTC(2028, 2, 1, 16) / 1000,
        }),
      })
    )
  )
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Date' }),
    refundDay.date
  )
  expect(screen.getByText(formatLogQuota(-7000))).toBeVisible()
  screen.getByRole('combobox', { name: 'Date' }).focus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'View details' })).toHaveFocus()
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/domestic/projects/7/usage',
      expect.objectContaining({
        params: expect.objectContaining({
          daily: true,
          request_id: 'request-42',
          start_timestamp: drillStart,
          end_timestamp: drillEnd,
          page: 1,
        }),
      })
    )
  )
  expect(screen.getByLabelText('Start')).toHaveFocus()
  expect(screen.getByLabelText('End')).toHaveValue(refundDay.date)
  expect(await screen.findByRole('combobox', { name: 'Date' })).toHaveValue(
    refundDay.date
  )

  fireEvent.change(screen.getByLabelText('Start'), {
    target: { value: '2027-08-01' },
  })
  await waitFor(() => {
    const call = get.mock.lastCall
    expect(call?.[0]).toBe('/api/domestic/projects/7/usage')
    expect(call?.[1].params).toMatchObject({
      start_timestamp: Date.UTC(2027, 6, 31, 16) / 1000,
      request_id: 'request-42',
    })
    expect(call?.[1].params).not.toHaveProperty('daily')
  })
  expect(
    screen.queryByRole('heading', { name: 'Daily cost trend' })
  ).not.toBeInTheDocument()
})

test('applied member, key, model and receipt filters constrain totals, rows and CSV', async () => {
  const file = new Blob(['request_id,quota\r\n'], {
    type: 'text/csv;charset=utf-8',
  })
  const blobUrl = vi.fn(() => 'blob:usage-export')
  const revoke = vi.fn()
  const download = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {})
  const originalURL = URL
  vi.stubGlobal(
    'URL',
    Object.assign(class extends originalURL {}, {
      createObjectURL: blobUrl,
      revokeObjectURL: revoke,
    })
  )
  let finish: (() => void) | undefined
  try {
    get.mockImplementation(
      async (path: string, config: { params?: Record<string, unknown> }) => {
        if (path === '/api/domestic/workspace') {
          return {
            data: {
              success: true,
              data: {
                account: { id: 29, kind: 'enterprise' },
                membership: { role: 'owner' },
                projects: [{ id: 21, name: 'App', is_default: false }],
              },
            },
          }
        }
        if (path === '/api/domestic/workspaces') {
          return { data: { success: true, data: [] } }
        }
        if (path.endsWith('/export')) {
          await new Promise<void>((resolve) => {
            finish = resolve
          })
          return { data: file }
        }
        const filtered =
          config?.params?.member_id === 17 &&
          config?.params?.token_id === 9 &&
          config?.params?.model_name === 'deepseek-chat' &&
          config?.params?.request_id === 'Request-42' &&
          config?.params?.task_id === 'task_47'
        return {
          data: {
            success: true,
            data: {
              items: filtered
                ? [
                    {
                      id: 42,
                      project_id: 21,
                      request_id: 'Request-42',
                      task_id: 'task_47',
                      created_at: 1833033600,
                      key_id: 9,
                      key_name: 'service',
                      model_name: 'deepseek-chat',
                      event_type: 'charge',
                      quota: 42000,
                    },
                  ]
                : [],
              filters: {
                keys: [{ id: 9, name: 'service' }],
                models: ['deepseek-chat'],
                members: [{ id: 17, name: 'Former member' }],
              },
              total: filtered ? 1 : 0,
              page: 1,
              page_size: 20,
              charged_quota: filtered ? 42000 : 100000,
              refunded_quota: 0,
              net_quota: 0,
              input_tokens: 0,
              output_tokens: 0,
            },
          },
        }
      }
    )
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <DomesticWorkspaceUsage userId={11} mode='bills' />
      </QueryClientProvider>
    )
    fireEvent.change(await screen.findByLabelText('Project'), {
      target: { value: '21' },
    })
    fireEvent.change(screen.getByLabelText('Start'), {
      target: { value: '2028-02-01' },
    })
    fireEvent.change(screen.getByLabelText('End'), {
      target: { value: '2028-02-29' },
    })
    const button = screen.getByRole('button', { name: /CSV/ })
    await waitFor(() => expect(button).toBeEnabled())
    const monthly = await screen.findByRole('table', {
      name: 'Monthly statements',
    })
    expect(within(monthly).getAllByText(formatLogQuota(100000))).toHaveLength(2)
    const apply = screen.getByRole('button', { name: 'Query' })
    expect(apply).toBeEnabled()
    const member = screen.getByRole('combobox', { name: 'Member' })
    expect(member).toHaveAccessibleDescription(/creator of personal API keys/)
    fireEvent.change(member, { target: { value: '17' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'API Key' }), {
      target: { value: '9' },
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), {
      target: { value: 'deepseek-chat' },
    })
    const request = screen.getByRole('textbox', { name: 'Request ID' })
    const task = screen.getByRole('textbox', { name: 'Task ID' })
    fireEvent.change(request, { target: { value: '例'.repeat(22) } })
    expect(request).toHaveAttribute('aria-invalid', 'true')
    expect(apply).toBeDisabled()
    fireEvent.change(request, { target: { value: '  Request-42  ' } })
    expect(request).not.toHaveAttribute('aria-invalid')
    fireEvent.change(task, { target: { value: `task_${'例'.repeat(63)}` } })
    expect(task).toHaveAttribute('aria-invalid', 'true')
    expect(apply).toBeDisabled()
    fireEvent.change(task, { target: { value: 'TASK_47' } })
    expect(task).toHaveAttribute('aria-invalid', 'true')
    expect(apply).toBeDisabled()
    fireEvent.change(task, { target: { value: '  task_47  ' } })
    expect(task).not.toHaveAttribute('aria-invalid')
    expect(apply).toBeEnabled()
    expect(screen.queryByText(formatLogQuota(42000))).not.toBeInTheDocument()
    fireEvent.click(apply)
    expect(await screen.findByText('Request-42')).toBeVisible()
    expect(screen.getByRole('cell', { name: 'task_47' })).toBeVisible()
    const details = screen.getByRole('region', { name: 'Consumption details' })
    expect(within(details).getByText(formatLogQuota(42000))).toBeVisible()
    expect(within(monthly).getAllByText(formatLogQuota(100000))).toHaveLength(2)
    expect(request).toHaveValue('Request-42')
    fireEvent.click(button)
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(button).toBeDisabled()
    expect(get).toHaveBeenCalledWith(
      '/api/domestic/projects/21/usage/export',
      expect.objectContaining({
        responseType: 'blob',
        params: {
          member_id: 17,
          token_id: 9,
          model_name: 'deepseek-chat',
          request_id: 'Request-42',
          task_id: 'task_47',
          start_timestamp: Date.UTC(2028, 0, 31, 16) / 1000,
          end_timestamp: Date.UTC(2028, 1, 29, 16) / 1000,
        },
      })
    )
    finish?.()
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    expect(blobUrl).toHaveBeenCalledWith(file)
    expect(revoke).toHaveBeenCalledWith('blob:usage-export')
    const anchor = download.mock.instances[0]
    expect(anchor).toMatchObject({
      download: 'bills-project-21-2028-02-01-2028-02-29.csv',
      href: 'blob:usage-export',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() =>
      expect(within(monthly).getAllByText(formatLogQuota(100000))).toHaveLength(
        2
      )
    )
    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveValue('21')
    expect(screen.getByLabelText('Start')).toHaveValue('2028-02-01')
    expect(screen.getByLabelText('End')).toHaveValue('2028-02-29')
    expect(screen.getByRole('combobox', { name: 'Member' })).toHaveValue('0')
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveValue('0')
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('')
    expect(request).toHaveValue('')
    expect(task).toHaveValue('')
  } finally {
    download.mockRestore()
    vi.unstubAllGlobals()
  }
})

test('request ID links follow browser history and authorized workspaces', async () => {
  const personal = { id: 1, kind: 'personal', role: 'owner' }
  const enterprise = { id: 28, kind: 'enterprise', role: 'member' }
  const project = { id: 9, name: 'Service', project_role: 'member' }
  let releaseProjectFilterOptions: (() => void) | undefined
  const projectFilterOptions = new Promise<void>((resolve) => {
    releaseProjectFilterOptions = resolve
  })
  get.mockImplementation(
    async (
      path: string,
      options?: {
        params?: { request_id?: string; skip_filter_options?: boolean }
      }
    ) => {
      let data: unknown
      switch (path) {
        case '/api/domestic/workspace':
          data = { account: personal, projects: [] }
          break
        case '/api/domestic/workspaces':
          data = [personal, enterprise]
          break
        case '/api/domestic/workspaces/28':
          data = {
            account: enterprise,
            membership: { role: 'member' },
            projects: [project],
          }
          break
        case '/api/domestic/usage':
        case '/api/domestic/projects/9/usage':
          if (
            path === '/api/domestic/projects/9/usage' &&
            options?.params?.request_id === 'Request_%' &&
            !options.params.skip_filter_options
          ) {
            await projectFilterOptions
          }
          data = {
            items: [],
            page: 1,
            page_size: 20,
            total: 0,
            charged_quota: 0,
            refunded_quota: 0,
            net_quota: 0,
            input_tokens: 0,
            output_tokens: 0,
            filters: options?.params?.skip_filter_options
              ? { keys: [], models: [] }
              : { keys: [{ id: 2, name: 'Historic key' }], models: [] },
          }
          break
        default:
          throw new Error(path)
      }
      return { data: { success: true, data } }
    }
  )
  const history = createMemoryHistory({
    initialEntries: ['/portal/account/bills?request_id=%20Request_%25%20'],
  })
  const root = createRootRoute()
  const route = createRoute({
    getParentRoute: () => root,
    path: '/portal/account/bills',
    component: () => <DomesticWorkspaceUsage userId={4} mode='bills' />,
  })
  const router = createRouter({ routeTree: root.addChildren([route]), history })
  await router.load()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const expectLedger = (scope: string, requestId: string, compact = false) =>
    waitFor(() => {
      const calls = get.mock.calls.filter(([path]) => path.endsWith('/usage'))
      expect(calls.at(-1)).toMatchObject([
        scope,
        { params: { request_id: requestId, page: 1 } },
      ])
      expect(calls.at(-1)?.[1].params.skip_filter_options).toBe(
        compact ? true : undefined
      )
    })
  await expectLedger('/api/domestic/usage', 'Request_%', true)
  const requestField = await screen.findByRole('textbox', {
    name: 'Request ID',
  })
  expect(requestField).toHaveValue('Request_%')
  expect(screen.getByLabelText('Billing month')).toHaveValue('')
  fireEvent.change(await screen.findByLabelText('Workspaces'), {
    target: { value: '28' },
  })
  await expectLedger('/api/domestic/projects/9/usage', 'Request_%', true)
  expect(screen.getByRole('textbox', { name: 'Request ID' })).toHaveValue(
    'Request_%'
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '导出 CSV' })).toBeEnabled()
  )
  expect(screen.getByRole('button', { name: 'Filters' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
  await expectLedger('/api/domestic/projects/9/usage', 'Request_%')
  expect(screen.getByRole('table')).toBeVisible()
  expect(screen.getByRole('button', { name: '导出 CSV' })).toBeEnabled()
  expect(screen.getByRole('combobox', { name: 'API Key' })).toBeDisabled()
  releaseProjectFilterOptions?.()
  await screen.findByRole('option', { name: 'Historic key · #2' })
  fireEvent.change(screen.getByRole('combobox', { name: 'API Key' }), {
    target: { value: '2' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Request ID' }), {
    target: { value: 'Next-ID' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Query' }))
  await expectLedger('/api/domestic/projects/9/usage', 'Next-ID')
  expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveValue('2')
  expect(new URLSearchParams(history.location.search).get('request_id')).toBe(
    'Next-ID'
  )
  act(() => history.back())
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Request ID' })).toHaveValue(
      'Request_%'
    )
  )
  act(() => history.forward())
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Request ID' })).toHaveValue(
      'Next-ID'
    )
  )
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(screen.getByRole('textbox', { name: 'Request ID' })).toHaveValue('')
  expect(new URLSearchParams(history.location.search).has('request_id')).toBe(
    false
  )
  fireEvent.change(screen.getByLabelText('Workspaces'), {
    target: { value: '1' },
  })
  expect(
    await screen.findByRole('textbox', { name: 'Request ID' })
  ).toHaveValue('')
})

test('exact receipt filters show the recorded media units and identify the billing stage', async () => {
  const history = createMemoryHistory({
    initialEntries: ['/portal/account/usage?task_id=task_video'],
  })
  const root = createRootRoute()
  const route = createRoute({
    getParentRoute: () => root,
    path: '/portal/account/usage',
    component: () => <DomesticWorkspaceUsage userId={4} mode='usage' />,
  })
  const router = createRouter({ routeTree: root.addChildren([route]), history })
  await router.load()
  const row = {
    project_id: 7,
    key_id: 9,
    key_name: 'app',
    created_at: 1893456000,
    event_type: 'charge',
    quota: 1,
    input_tokens: 0,
    output_tokens: 0,
  }
  get.mockImplementation(
    async (path: string, config?: { params?: Record<string, string> }) => {
      if (!path.endsWith('/usage')) {
        return { data: { success: true, data: { projects: [] } } }
      }
      const video = [
        {
          ...row,
          id: 1,
          model_name: 'MiniMax-H3',
          request_id: 'precharge',
          task_id: 'task_video',
          media_usage: { seconds: 10, resolution: '768P' },
          media_usage_stage: 'estimated',
        },
        {
          ...row,
          id: 2,
          model_name: 'MiniMax-H3',
          request_id: 'adjustment',
          task_id: 'task_video',
          event_type: 'refund',
          media_usage: { seconds: 6.5, resolution: '768P' },
          media_usage_stage: 'settled',
        },
      ]
      const image = {
        ...row,
        id: 3,
        model_name: 'seedream',
        request_id: 'image',
        media_usage: {
          image_count: 3,
          images_up_to_1_5k: 1,
          images_above_1_5k: 2,
        },
        media_usage_stage: 'settled',
      }
      const items = config?.params?.request_id ? [image] : video
      return {
        data: {
          success: true,
          data: {
            items,
            total: items.length,
            page: 1,
            page_size: 20,
            charged_quota: 2,
            refunded_quota: 1,
            net_quota: 1,
            input_tokens: 0,
            output_tokens: 0,
          },
        },
      }
    }
  )
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>
  )

  expect(
    await screen.findByRole('columnheader', { name: 'Billable media usage' })
  ).toBeVisible()
  const estimated = screen.getByRole('row', { name: /precharge/ })
  expect(within(estimated).getByText('Estimated media usage')).toBeVisible()
  expect(estimated).toHaveTextContent('10 seconds')
  const settled = screen.getByRole('row', { name: /adjustment/ })
  expect(within(settled).getByText('Settled media usage')).toBeVisible()
  expect(settled).toHaveTextContent('6.5 seconds')
  expect(settled).toHaveTextContent('768P')

  act(() => history.push('/portal/account/usage?request_id=image'))
  const imageRow = await screen.findByRole('row', { name: /seedream/ })
  expect(imageRow).toHaveTextContent('Billable image count 3')
  expect(imageRow).toHaveTextContent('Up to 1.5K 1')
  expect(imageRow).toHaveTextContent('Above 1.5K 2')
  expect(
    screen.getByRole('columnheader', { name: 'Input tokens' })
  ).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(await screen.findByRole('row', { name: /precharge/ })).toBeVisible()
  expect(
    screen.queryByRole('columnheader', { name: 'Billable media usage' })
  ).not.toBeInTheDocument()
})

test.each([
  {
    query: 'request_id=Req%2BCase%2F1',
    param: 'request_id',
    id: 'Req+Case/1',
    result: 'found',
  },
  {
    query: 'task_id=task_video%2B1',
    param: 'task_id',
    id: 'task_video+1',
    result: 'found',
  },
  {
    query: 'request_id=pending',
    param: 'request_id',
    id: 'pending',
    result: 'missing',
  },
  {
    query: 'task_id=task_404',
    param: 'task_id',
    id: 'task_404',
    result: 'error',
  },
  {
    query: 'request_id=reserved&account_id=28&project_id=9',
    param: 'request_id',
    id: 'reserved',
    result: 'explicit',
  },
])(
  'opens the $result playground receipt in the correct ledger for $query',
  async ({ query, param, id, result }) => {
    const unscoped = '/api/domestic/usage'
    const enterprise = '/api/domestic/projects/9/usage'
    let resolveLocation!: () => void
    const locationReady = new Promise<void>((resolve) => {
      resolveLocation = resolve
    })
    get.mockClear()
    get.mockImplementation(async (path: string) => {
      const personal = { id: 1, kind: 'personal', role: 'owner' }
      const team = { id: 28, kind: 'enterprise', role: 'member' }
      let data: unknown
      switch (path) {
        case '/api/domestic/usage/locate':
          await locationReady
          if (result === 'error') throw new Error('Endpoint unavailable')
          data = result === 'found' ? { account_id: 28, project_id: 9 } : null
          break
        case '/api/domestic/workspace':
          data = { account: personal, projects: [] }
          break
        case '/api/domestic/workspaces':
          data = [personal, team]
          break
        case '/api/domestic/workspaces/28':
          data = {
            account: team,
            membership: { role: 'member' },
            projects: [{ id: 9, name: 'Research', project_role: 'member' }],
          }
          break
        case unscoped:
        case enterprise:
          data = {
            items: [],
            charged_quota: 0,
            refunded_quota: 0,
            net_quota: 0,
            input_tokens: 0,
            output_tokens: 0,
            total: 0,
            page: 1,
            page_size: 20,
          }
          break
        default:
          throw new Error(path)
      }
      return { data: { success: true, data } }
    })
    const path = '/portal/account/usage'
    const history = createMemoryHistory({
      initialEntries: [
        `${path}?${query}&locate_receipt=1&source=playground#receipt`,
      ],
    })
    const root = createRootRoute()
    const route = createRoute({
      getParentRoute: () => root,
      path,
      component: () => <DomesticWorkspaceUsage userId={4} mode='usage' />,
    })
    const router = createRouter({
      routeTree: root.addChildren([route]),
      history,
    })
    await router.load()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    if (result !== 'explicit') {
      await waitFor(() =>
        expect(get).toHaveBeenCalledWith('/api/domestic/usage/locate', {
          params: { [param]: id },
          signal: expect.any(AbortSignal),
          skipErrorHandler: true,
          timeout: expect.any(Number),
        })
      )
      expect(
        get.mock.calls.filter(([url]) => [unscoped, enterprise].includes(url))
      ).toHaveLength(0)
      expect(screen.queryByLabelText('Workspaces')).not.toBeInTheDocument()
      expect(screen.queryByLabelText('Project')).not.toBeInTheDocument()
    }
    await act(async () => resolveLocation())
    const found = result === 'found' || result === 'explicit'
    await screen.findByRole('table')
    const calls = get.mock.calls.filter(([url]) =>
      [unscoped, enterprise].includes(url)
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject([
      found ? enterprise : unscoped,
      { params: { [param]: id, skip_filter_options: true } },
    ])
    expect(
      get.mock.calls.filter(([url]) => url.endsWith('/locate'))
    ).toHaveLength(result === 'explicit' ? 0 : 1)
    const url = new URLSearchParams(history.location.search)
    expect(url.get('source')).toBe('playground')
    expect(history.location.hash).toBe('#receipt')
    expect(url.get(param)).toBe(id)
    if (result !== 'explicit') expect(url.has('locate_receipt')).toBe(false)
    expect(url.get('account_id')).toBe(found ? '28' : null)
    expect(url.get('project_id')).toBe(found ? '9' : null)
  }
)

test.each(['usage', 'bills'] as const)(
  'recorded exceptions are requested and displayed only by the exact lookup on %s',
  async (mode) => {
    get.mockImplementation(async (path: string) => {
      if (path === '/api/domestic/workspace') {
        return { data: { success: true, data: { projects: [] } } }
      }
      return {
        data: {
          success: true,
          data: {
            items: [],
            page: 1,
            page_size: 20,
            total: 0,
            charged_quota: 0,
            refunded_quota: 0,
            net_quota: 0,
            input_tokens: 0,
            output_tokens: 0,
            has_recorded_error: true,
          },
        },
      }
    })
    const path = `/portal/account/${mode}`
    const history = createMemoryHistory({
      initialEntries: [`${path}?request_id=req-known`],
    })
    const root = createRootRoute()
    const route = createRoute({
      getParentRoute: () => root,
      path,
      component: () => <DomesticWorkspaceUsage userId={4} mode={mode} />,
    })
    const router = createRouter({
      routeTree: root.addChildren([route]),
      history,
    })
    await router.load()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    await screen.findByRole('table')
    const notice =
      'An error was recorded for this request. A later attempt may have succeeded.'
    const call = get.mock.calls.find(
      ([url, config]) =>
        url === '/api/domestic/usage' &&
        config.params.request_id === 'req-known'
    )
    expect(call?.[1].params.request_id).toBe('req-known')
    if (mode === 'bills') {
      expect(call?.[1].params).not.toHaveProperty('include_recorded_error')
      expect(screen.queryByText(notice)).toBeNull()
      return
    }
    expect(call?.[1].params.include_recorded_error).toBe(true)
    expect(screen.getByText(notice)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(screen.queryByText(notice)).toBeNull())
  }
)

test('a Task ID link opens all dates and clears linked filters together', async () => {
  const history = createMemoryHistory({
    initialEntries: [
      '/portal/account/bills?task_id=task_Video%2B43&request_id=Request-42',
    ],
  })
  const root = createRootRoute()
  const route = createRoute({
    getParentRoute: () => root,
    path: '/portal/account/bills',
    component: () => <DomesticWorkspaceUsage userId={4} mode='bills' />,
  })
  const router = createRouter({ routeTree: root.addChildren([route]), history })
  await router.load()
  get.mockImplementation(async (path: string) => ({
    data: {
      success: true,
      data: path.endsWith('/usage') ? { items: [] } : { projects: [] },
    },
  }))
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const taskField = await screen.findByRole('textbox', { name: 'Task ID' })
  const requestField = screen.getByRole('textbox', { name: 'Request ID' })
  expect(taskField).toHaveValue('task_Video+43')
  expect(requestField).toHaveValue('Request-42')
  expect(screen.getByLabelText('Billing month')).toHaveValue('')
  await waitFor(() => {
    const latest = get.mock.calls.find(([path]) => path.endsWith('/usage'))
    expect(latest).toMatchObject([
      '/api/domestic/usage',
      {
        params: {
          task_id: 'task_Video+43',
          request_id: 'Request-42',
          skip_filter_options: true,
          start_timestamp: undefined,
          end_timestamp: undefined,
          page: 1,
        },
      },
    ])
  })
  act(() => history.push('/portal/account/bills?task_id=task_Another%2BTask'))
  await waitFor(() => expect(taskField).toHaveValue('task_Another+Task'))
  expect(requestField).toHaveValue('')
  expect(screen.getByLabelText('Billing month')).toHaveValue('')
  await waitFor(() => {
    const latest = get.mock.lastCall
    expect(latest?.[0]).toBe('/api/domestic/usage')
    expect(latest?.[1].params).toMatchObject({
      task_id: 'task_Another+Task',
      page: 1,
    })
    expect(latest?.[1].params).not.toHaveProperty('request_id')
  })
  act(() => history.back())
  await waitFor(() => expect(taskField).toHaveValue('task_Video+43'))
  expect(requestField).toHaveValue('Request-42')

  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(taskField).toHaveValue('')
  expect(requestField).toHaveValue('')
  expect(history.location.search).toBe('')
})

test.each([
  ['Request ID', 'request_id=first&request_id=second'],
  ['Request ID', 'request_id=%00'],
  ['Request ID', `request_id=${encodeURIComponent('例'.repeat(22))}`],
  ['Task ID', 'task_id=task_first&task_id=task_second'],
  ['Task ID', 'task_id=task_%00'],
  ['Task ID', 'task_id=TASK_wrong_case'],
  ['Task ID', `task_id=task_${encodeURIComponent('例'.repeat(63))}`],
])('ignores invalid %s searches %s', async (label, search) => {
  window.history.replaceState(null, '', `/portal/account/usage?${search}`)
  try {
    get.mockImplementation(async (path: string) => ({
      data: {
        success: true,
        data: path.endsWith('/usage') ? { items: [] } : { projects: [] },
      },
    }))
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <DomesticWorkspaceUsage userId={4} mode='usage' />
      </QueryClientProvider>
    )
    await waitFor(() => {
      const usageCall = get.mock.calls.find(
        ([path]) => path === '/api/domestic/usage'
      )
      expect(usageCall).toBeDefined()
      expect(usageCall?.[1].params).not.toHaveProperty('request_id')
      expect(usageCall?.[1].params).not.toHaveProperty('task_id')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    expect(screen.getByRole('textbox', { name: label })).toHaveValue('')
  } finally {
    window.history.replaceState(null, '', '/')
  }
})

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

import DomesticPaymentSettings from '../workspace-payment-settings'

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }))
vi.mock('@/lib/api', () => ({ api }))

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticPaymentSettings userId={1} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  api.get.mockResolvedValue({
    data: {
      success: true,
      data: [
        { key: 'PayMethods', value: '[{"type":"wxpay","name":"WeChat Pay"}]' },
        { key: 'payment_setting.epay_sign_type', value: 'MD5' },
        { key: 'general_setting.quota_display_type', value: 'USD' },
        { key: 'USDExchangeRate', value: '7.3' },
      ],
    },
  })
  api.put.mockResolvedValue({ data: { success: true } })
})

test('shows compliance confirmation first in payment settings', async () => {
  mount()
  await screen.findByRole('heading', {
    name: 'Compliance confirmation required',
  })

  const headings = screen.getAllByRole('heading', { level: 2 })
  expect(headings[0]).toHaveTextContent('Compliance confirmation required')
})

test('switches the balance to CNY without resaving the merchant or the exchange rate', async () => {
  mount()
  const form = within(
    await screen.findByRole('form', { name: 'Currency & Display' })
  )
  const mode = form.getByRole('combobox', { name: 'Balance currency' })
  expect(mode).toHaveValue('USD')
  fireEvent.change(mode, { target: { value: 'CNY' } })
  fireEvent.click(form.getByRole('button', { name: 'Save' }))

  await waitFor(() => {
    expect(api.put.mock.calls).toEqual([
      [
        '/api/option/',
        { key: 'general_setting.quota_display_type', value: 'CNY' },
      ],
    ])
  })
})

test('rejects a zero recharge exchange rate and saves a valid correction', async () => {
  mount()
  const form = within(
    await screen.findByRole('form', { name: 'Currency & Display' })
  )
  const rate = form.getByRole('spinbutton', { name: 'CNY per USD' })
  const save = form.getByRole('button', { name: 'Save' })
  expect(rate).toHaveValue(7.3)
  fireEvent.change(rate, { target: { value: '0' } })
  fireEvent.click(save)
  expect(await form.findByRole('alert')).toHaveTextContent(
    'Exchange rate must be greater than 0'
  )
  expect(api.put).not.toHaveBeenCalled()

  fireEvent.change(rate, { target: { value: '7.25' } })
  fireEvent.click(save)
  await waitFor(() => {
    expect(api.put.mock.calls).toEqual([
      ['/api/option/', { key: 'USDExchangeRate', value: '7.25' }],
    ])
  })
})

test('saves credentials without a site address and preserves the configured payment methods', async () => {
  mount()
  const endpoint = await screen.findByRole('textbox', { name: 'Epay endpoint' })
  fireEvent.change(endpoint, { target: { value: 'https://pay.example.test/' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Epay merchant ID' }), {
    target: { value: 'merchant' },
  })
  expect(
    screen.queryByRole('textbox', { name: 'Server Address' })
  ).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Epay secret key'), {
    target: { value: 'test-key' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => {
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'PayMethods',
      value:
        '[{"type":"wxpay","name":"WeChat Pay"},{"type":"alipay","name":"支付宝","icon":"SiAlipay"}]',
    })
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'EpayKey',
    value: 'test-key',
  })
  expect(api.put).not.toHaveBeenCalledWith(
    '/api/option/',
    expect.objectContaining({ key: 'ServerAddress' })
  )
  await waitFor(() =>
    expect(screen.getByLabelText('Epay secret key')).toHaveValue('')
  )
})

test('rejects a callback path before saving any option', async () => {
  mount()
  fireEvent.change(
    await screen.findByRole('textbox', { name: 'Epay endpoint' }),
    { target: { value: 'https://pay.example.test' } }
  )
  fireEvent.change(screen.getByRole('textbox', { name: 'Epay merchant ID' }), {
    target: { value: 'merchant' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Callback address' }), {
    target: { value: 'https://site.example.test/api/user/epay/notify' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid URL')
  expect(api.put).not.toHaveBeenCalled()
})

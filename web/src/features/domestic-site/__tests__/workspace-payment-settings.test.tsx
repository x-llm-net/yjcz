import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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
      ],
    },
  })
  api.put.mockResolvedValue({ data: { success: true } })
})

test('saves signing credentials and adds Alipay while preserving existing methods', async () => {
  mount()
  const endpoint = await screen.findByRole('textbox', { name: 'Epay endpoint' })
  fireEvent.change(endpoint, { target: { value: 'https://pay.example.test/' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Epay merchant ID' }), {
    target: { value: 'merchant' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Server Address' }), {
    target: { value: 'https://site.example.test/' },
  })
  fireEvent.change(screen.getByLabelText('Epay secret key'), {
    target: { value: 'test-key' },
  })
  expect(
    screen.getByText('https://site.example.test/api/user/epay/notify')
  ).toBeVisible()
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
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'ServerAddress',
    value: 'https://site.example.test',
  })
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
  fireEvent.change(screen.getByRole('textbox', { name: 'Server Address' }), {
    target: { value: 'https://site.example.test' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Callback address' }), {
    target: { value: 'https://site.example.test/api/user/epay/notify' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid URL')
  expect(api.put).not.toHaveBeenCalled()
})

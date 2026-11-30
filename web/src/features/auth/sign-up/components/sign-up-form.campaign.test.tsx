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
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { SignUpForm } from './sign-up-form'

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
const useStatus = vi.hoisted(() => vi.fn())
const nextToken = vi.hoisted(() => vi.fn<() => string>())
vi.mock('@/lib/api', () => ({ api: http }))
vi.mock('@/hooks/use-status', () => ({ useStatus }))
vi.mock('@/features/auth/hooks/use-auth-redirect', () => ({
  useAuthRedirect: () => ({ redirectToLogin: vi.fn() }),
}))
vi.mock('@/components/turnstile', () => ({
  Turnstile: ({ onVerify }: { onVerify: (token: string) => void }) => {
    const [verified, setVerified] = useState(false)
    if (verified) return null
    return (
      <button
        type='button'
        onClick={() => {
          onVerify(nextToken())
          setVerified(true)
        }}
      >
        Verify human
      </button>
    )
  },
}))

beforeEach(() => {
  http.get.mockReset()
  http.post.mockReset()
  useStatus.mockReturnValue({ status: { oauth_register_enabled: false } })
  nextToken.mockReset().mockReturnValueOnce('first').mockReturnValueOnce('next')
})

afterEach(() => {
  focusManager.setFocused(undefined)
  vi.useRealTimers()
})

test('renews human verification after a campaign ends during signup and preserves the form on retry', async () => {
  useStatus.mockReturnValue({
    status: {
      oauth_register_enabled: false,
      turnstile_check: true,
      turnstile_site_key: 'test-key',
    },
  })
  const failure = (messageKey: string) => ({
    success: false,
    message_key: messageKey,
  })
  http.post.mockImplementation(
    async (
      path: string,
      payload: { code?: string; campaign_code?: string }
    ) => {
      if (path === '/api/domestic/campaigns/preview') {
        if (payload.code === 'PAUS') {
          throw Object.assign(new Error('Bad request'), {
            response: { data: failure('This campaign is paused.') },
          })
        }
        return {
          data: { success: true, data: { title: 'Launch', amount_fen: 300 } },
        }
      }
      return {
        data: payload.campaign_code
          ? failure('This campaign has ended.')
          : { success: true },
      }
    }
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignUpForm />
    </QueryClientProvider>
  )
  fireEvent.change(screen.getByLabelText('Username'), {
    target: { value: 'customer' },
  })
  for (const label of ['Password', 'Confirm password']) {
    fireEvent.change(screen.getByLabelText(label, { exact: true }), {
      target: { value: 'Correct-Horse-A9' },
    })
  }
  const code = screen.getByRole('textbox', { name: /Campaign invitation code/ })
  fireEvent.change(code, { target: { value: 'paus' } })
  expect(await screen.findByText('This campaign is paused.')).toBeVisible()
  expect(code).toHaveAttribute('aria-invalid', 'true')

  fireEvent.change(code, { target: { value: 'good' } })
  expect(await screen.findByText(/Launch.*3\.00/)).toBeVisible()
  const submit = screen.getByRole('button', { name: 'Create account' })
  expect(submit).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Verify human' }))
  fireEvent.click(submit)
  expect(await screen.findByText('This campaign has ended.')).toBeVisible()
  expect(screen.queryByText(/Launch.*3\.00/)).not.toBeInTheDocument()
  expect(http.post).toHaveBeenCalledWith(
    '/api/user/register',
    expect.objectContaining({ campaign_code: 'GOOD' }),
    { params: { turnstile: 'first' } }
  )
  expect(submit).toBeDisabled()

  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(code).not.toHaveAttribute('aria-invalid')
  expect(screen.queryByText('This campaign has ended.')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Verify human' }))
  fireEvent.click(submit)
  await waitFor(() =>
    expect(http.post).toHaveBeenCalledWith(
      '/api/user/register',
      expect.objectContaining({
        campaign_code: undefined,
        username: 'customer',
        password: 'Correct-Horse-A9',
      }),
      { params: { turnstile: 'next' } }
    )
  )
})

test('renews human verification when sending the verification email fails', async () => {
  useStatus.mockReturnValue({
    status: {
      oauth_register_enabled: false,
      email_verification: true,
      turnstile_check: true,
      turnstile_site_key: 'test-key',
    },
  })
  http.get
    .mockResolvedValueOnce({ data: { success: false, message: 'SMTP error' } })
    .mockResolvedValueOnce({ data: { success: true } })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignUpForm />
    </QueryClientProvider>
  )
  fireEvent.change(screen.getByLabelText('Email (required for verification)'), {
    target: { value: 'customer@example.test' },
  })
  const send = screen.getByRole('button', { name: /send code/i })
  fireEvent.click(screen.getByRole('button', { name: 'Verify human' }))
  fireEvent.click(send)
  expect(http.get).toHaveBeenNthCalledWith(1, '/api/verification', {
    params: { email: 'customer@example.test', turnstile: 'first' },
  })

  fireEvent.click(await screen.findByRole('button', { name: 'Verify human' }))
  fireEvent.click(send)
  expect(http.get).toHaveBeenNthCalledWith(2, '/api/verification', {
    params: { email: 'customer@example.test', turnstile: 'next' },
  })
})

test('real registration sends a normalized campaign code or permits clearing it', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  http.post.mockImplementation(
    async (path: string, payload: { code?: string }) => {
      if (path === '/api/domestic/campaigns/preview') {
        return {
          data:
            payload.code === 'AB23'
              ? { success: true, data: { title: 'Launch', amount_fen: 1250 } }
              : { success: false, message: 'Unknown code' },
        }
      }
      if (path === '/api/user/register') return { data: { success: true } }
      throw new Error(path)
    }
  )
  render(
    <QueryClientProvider client={client}>
      <SignUpForm />
    </QueryClientProvider>
  )
  fireEvent.change(screen.getByLabelText('Username'), {
    target: { value: 'customer' },
  })
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), {
    target: { value: 'Correct-Horse-A9' },
  })
  fireEvent.change(screen.getByLabelText('Confirm password', { exact: true }), {
    target: { value: 'Correct-Horse-A9' },
  })
  const code = screen.getByRole('textbox', { name: /Campaign invitation code/ })
  fireEvent.change(code, { target: { value: 'ab' } })
  expect(http.post).not.toHaveBeenCalled()
  fireEvent.change(code, { target: { value: 'ab23' } })
  expect(code).toHaveValue('AB23')
  expect(await screen.findByText(/Launch.*12\.50/)).toBeVisible()
  expect(http.post).toHaveBeenCalledWith(
    '/api/domestic/campaigns/preview',
    { code: 'AB23' },
    expect.objectContaining({ skipErrorHandler: true })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
  await waitFor(() =>
    expect(http.post).toHaveBeenCalledWith(
      '/api/user/register',
      expect.objectContaining({ campaign_code: 'AB23' }),
      expect.anything()
    )
  )
  fireEvent.change(code, { target: { value: '----' } })
  expect(code).toBeInvalid()
  fireEvent.change(code, { target: { value: 'miss' } })
  expect(
    await screen.findByText('Edit or clear the campaign code to continue.')
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(code).toHaveValue('')
  expect(screen.queryByText(/Launch.*12\.50/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
  await waitFor(() =>
    expect(http.post).toHaveBeenCalledWith(
      '/api/user/register',
      expect.objectContaining({ campaign_code: undefined }),
      expect.anything()
    )
  )
})

test('previews a linked campaign as soon as registration opens, then allows removing it', async () => {
  http.post.mockResolvedValue({
    data: { success: true, data: { title: 'Launch', amount_fen: 300 } },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignUpForm initialCampaignCode='1e02' />
    </QueryClientProvider>
  )

  const code = screen.getByRole('textbox', { name: /Campaign invitation code/ })
  expect(code).toHaveValue('1E02')
  expect(await screen.findByText(/Launch.*3\.00/)).toBeVisible()
  expect(http.post).toHaveBeenCalledWith(
    '/api/domestic/campaigns/preview',
    { code: '1E02' },
    expect.anything()
  )
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(code).toHaveValue('')
  expect(screen.queryByText(/Launch.*3\.00/)).not.toBeInTheDocument()
})

test('opens ordinary registration when a link contains a malformed code', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignUpForm initialCampaignCode='ABC12' />
    </QueryClientProvider>
  )

  expect(
    screen.getByRole('textbox', { name: /Campaign invitation code/ })
  ).toHaveValue('')
  expect(http.post).not.toHaveBeenCalled()
})

test('a preview shows the campaign ending at its deadline without another request', async () => {
  vi.useFakeTimers()
  const now = new Date('2027-01-01T00:00:00Z')
  vi.setSystemTime(now)
  http.post.mockResolvedValue({
    data: {
      success: true,
      data: {
        title: 'Launch',
        amount_fen: 300,
        ends_at: now.getTime() / 1000 + 5,
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignUpForm initialCampaignCode='END4' />
    </QueryClientProvider>
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20)
  })
  expect(screen.getByText(/Launch.*3\.00/)).toBeVisible()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4980)
  })
  expect(screen.getByText('This campaign has ended.')).toBeVisible()
  expect(screen.queryByText(/Launch.*3\.00/)).not.toBeInTheDocument()
  expect(http.post).toHaveBeenCalledTimes(1)
})

test('returning to registration refreshes a recently paused campaign', async () => {
  let finishPreview: (value: unknown) => void = () => {}
  http.post
    .mockResolvedValueOnce({
      data: { success: true, data: { title: 'Launch', amount_fen: 300 } },
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPreview = resolve
        })
    )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignUpForm initialCampaignCode='PAU4' />
    </QueryClientProvider>
  )
  expect(await screen.findByText(/Launch.*3\.00/)).toBeVisible()
  act(() => focusManager.setFocused(false))
  act(() => focusManager.setFocused(true))
  await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2))
  await waitFor(() =>
    expect(screen.queryByText(/Launch.*3\.00/)).not.toBeInTheDocument()
  )
  finishPreview({
    data: { success: false, message_key: 'This campaign is paused.' },
  })
  expect(await screen.findByText('This campaign is paused.')).toBeVisible()
  expect(
    screen.getByRole('textbox', { name: /Campaign invitation code/ })
  ).toHaveValue('PAU4')
})

test('the next preview supersedes an earlier registration rejection for the same code', async () => {
  const offer = {
    success: true,
    data: { title: 'Launch', amount_fen: 300 },
  }
  http.post
    .mockResolvedValueOnce({ data: offer })
    .mockResolvedValueOnce({
      data: { success: false, message_key: 'This campaign is paused.' },
    })
    .mockResolvedValueOnce({ data: offer })
    .mockResolvedValueOnce({
      data: { success: false, message_key: 'This campaign has ended.' },
    })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignUpForm initialCampaignCode='BACK' />
    </QueryClientProvider>
  )
  expect(await screen.findByText(/Launch.*3\.00/)).toBeVisible()
  fireEvent.change(screen.getByLabelText('Username'), {
    target: { value: 'customer' },
  })
  for (const label of ['Password', 'Confirm password']) {
    fireEvent.change(screen.getByLabelText(label, { exact: true }), {
      target: { value: 'Correct-Horse-A9' },
    })
  }
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
  expect(await screen.findByText('This campaign is paused.')).toBeVisible()
  expect(screen.queryByText(/Launch.*3\.00/)).not.toBeInTheDocument()

  act(() => focusManager.setFocused(false))
  act(() => focusManager.setFocused(true))
  expect(await screen.findByText(/Launch.*3\.00/)).toBeVisible()
  expect(screen.getByLabelText('Username')).toHaveValue('customer')
  expect(
    screen.getByRole('textbox', { name: /Campaign invitation code/ })
  ).toHaveValue('BACK')

  act(() => focusManager.setFocused(false))
  act(() => focusManager.setFocused(true))
  expect(await screen.findByText('This campaign has ended.')).toBeVisible()
  expect(screen.queryByText('This campaign is paused.')).not.toBeInTheDocument()
})

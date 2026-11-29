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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { SignUpForm } from './sign-up-form'

const http = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: http }))
vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({ status: { oauth_register_enabled: false } }),
}))
vi.mock('@/features/auth/hooks/use-auth-redirect', () => ({
  useAuthRedirect: () => ({ redirectToLogin: vi.fn() }),
}))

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

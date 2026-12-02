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
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { SignIn } from '..'

const useStatus = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-status', () => ({ useStatus }))

test.each([true, false])(
  'the platform sign-in page presents the login form with registration enabled=%s',
  async (registerEnabled) => {
    useStatus.mockReturnValue({ status: { register_enabled: registerEnabled } })
    const root = createRootRoute()
    const auth = createRoute({ getParentRoute: () => root, id: '(auth)' })
    const signIn = createRoute({
      getParentRoute: () => auth,
      path: '/sign-in',
      component: SignIn,
      validateSearch: (search: Record<string, unknown>) => ({
        redirect:
          typeof search.redirect === 'string' ? search.redirect : undefined,
      }),
    })
    const router = createRouter({
      routeTree: root.addChildren([auth.addChildren([signIn])]),
      history: createMemoryHistory({
        initialEntries: ['/sign-in?redirect=%2Fportal%2Faccount%2Fkeys'],
      }),
    })
    await router.load()
    render(<RouterProvider router={router} />)

    const main = within(await screen.findByRole('main', { name: 'Sign in' }))
    expect(
      main.getByRole('heading', { level: 1, name: 'Sign in' })
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Domestic AI Platform' })
    ).toHaveAttribute('href', '/portal')
    expect(
      main.getByRole('textbox', { name: 'Username or Email' })
    ).toBeVisible()
    expect(
      main.getByRole('link', { name: 'Forgot password?' })
    ).toHaveAttribute('href', '/forgot-password')

    const password = main.getByLabelText('Password', { exact: true })
    expect(password).toHaveAttribute('type', 'password')
    const showPassword = main.getByRole('button', { name: 'Show password' })
    showPassword.focus()
    await userEvent.setup().keyboard('{Enter}')
    expect(password).toHaveAttribute('type', 'text')

    const signUp = main.queryByRole('link', { name: 'Sign up' })
    if (registerEnabled) {
      expect(signUp).toHaveAttribute(
        'href',
        '/sign-up?redirect=%2Fportal%2Faccount%2Fkeys'
      )
    } else {
      expect(signUp).not.toBeInTheDocument()
    }
  }
)

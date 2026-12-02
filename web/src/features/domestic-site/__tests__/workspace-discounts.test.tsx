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
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { DomesticDiscounts } from '../workspace-discounts'

const http = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: http }))

function mount(role: number) {
  useAuthStore.getState().auth.setUser({ id: 12, role, username: 'operator' })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DomesticDiscounts />
    </QueryClientProvider>
  )
}

test('operators without root access cannot load or change customer pricing', () => {
  mount(ROLE.ADMIN)
  expect(screen.getByRole('alert')).toBeVisible()
  expect(http.get).not.toHaveBeenCalled()
})

test('a searched personal account can receive a one-basis-point rule and restore public pricing after the model is delisted', async () => {
  const account = {
    account_id: 71,
    username: 'targetbuyer',
    kind: 'personal',
    company_name: '',
  }
  const url = '/api/domestic/admin/discounts'
  let points = 10000,
    listed = true
  http.get.mockImplementation(async (path: string, config) => {
    const page = (items: unknown[]) => ({
      items,
      total: items.length,
      page: 1,
      page_size: 20,
    })
    let data: unknown
    if (path === '/api/domestic/catalog') {
      data = listed
        ? [
            {
              model_name: 'deepseek-chat',
              family: 'deepseek',
              pricing_available: true,
            },
          ]
        : []
    } else if (path === `${url}/accounts`) {
      data = page(config.params.keyword === account.username ? [account] : [])
    } else if (path === url) {
      data = page(
        points === 10000
          ? []
          : [{ ...account, model_name: 'deepseek-chat', basis_points: points }]
      )
    } else throw new Error(path)
    return { data: { success: true, data } }
  })
  http.put.mockImplementation(async (_path, body) => {
    points = body.basis_points
    return { data: { success: true, data: null } }
  })
  mount(ROLE.SUPER_ADMIN)
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Search customer accounts' }),
    { target: { value: account.username } }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  await screen.findByRole('option', { name: /targetbuyer/ })
  fireEvent.change(screen.getByRole('combobox', { name: 'Account name' }), {
    target: { value: '71' },
  })
  const model = screen.getByRole('combobox', { name: 'Model' })
  fireEvent.focus(model)
  fireEvent.change(model, { target: { value: 'deepseek' } })
  expect(await screen.findByRole('listbox')).toBeVisible()
  expect(screen.getByRole('dialog')).not.toContainElement(
    screen.getByRole('listbox')
  )
  fireEvent.keyDown(model, { key: 'ArrowDown' })
  fireEvent.keyDown(model, { key: 'Enter' })
  const rate = screen.getByRole('spinbutton', { name: /Percent of list price/ })
  fireEvent.change(rate, { target: { value: '0.001' } })
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  fireEvent.change(rate, { target: { value: '0.01' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('cell', { name: '0.01%' })).toBeVisible()
  expect(http.put).toHaveBeenCalledWith(
    url,
    { account_id: 71, model_name: 'deepseek-chat', basis_points: 1 },
    expect.anything()
  )
  listed = false
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  fireEvent.click(
    screen.getByRole('button', { name: 'Restore default pricing' })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(
      within(screen.getByRole('table')).getByText('No results found')
    ).toBeVisible()
  )
  expect(http.put).toHaveBeenCalledWith(
    url,
    { account_id: 71, model_name: 'deepseek-chat', basis_points: 10000 },
    expect.anything()
  )
})

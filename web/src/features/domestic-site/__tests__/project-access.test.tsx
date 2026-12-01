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
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { ProjectAccess } from '../project-access'

const http = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: http }))

test.each([true, false])(
  'manage access for an existing account member as owner=%s',
  async (isOwner) => {
    const endpoint = '/api/domestic/projects/9/members'
    const members = [
      { user_id: 6, username: 'boss', role: 'owner' },
      { user_id: 7, username: 'manager', role: 'admin' },
      { user_id: 8, username: 'worker', role: '' },
      {
        user_id: 9,
        username: 'company-admin',
        role: 'admin',
        account_role: 'admin',
      },
    ]
    http.get.mockImplementation(async () => ({
      data: { success: true, data: members.map((m) => ({ ...m })) },
    }))
    http.put.mockImplementation(async (_url, data) => {
      members[2].role = data.role
      return { data: { success: true } }
    })
    http.delete.mockImplementation(async () => {
      members[2].role = ''
      return { data: { success: true } }
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <ProjectAccess
          userId={isOwner ? 6 : 7}
          projectId={9}
          projectName='Team'
          canManageProjectAdmins={isOwner}
        />
      </QueryClientProvider>
    )
    expect(http.get).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Project members' }))
    const field = await screen.findByRole('combobox', { name: /worker/ })
    expect(http.get).toHaveBeenCalledWith(endpoint, expect.anything())
    expect(
      screen.queryByRole('combobox', { name: /boss/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('combobox', { name: /company-admin/ })
    ).not.toBeInTheDocument()
    if (isOwner) {
      expect(screen.getByRole('combobox', { name: /manager/ })).toBeVisible()
      expect(
        within(field).getByRole('option', { name: 'Administrator' })
      ).toBeVisible()
    } else {
      expect(
        screen.queryByRole('combobox', { name: /manager/ })
      ).not.toBeInTheDocument()
      expect(
        within(field).queryByRole('option', { name: 'Administrator' })
      ).not.toBeInTheDocument()
    }
    const role = isOwner ? 'admin' : 'member'
    fireEvent.change(field, { target: { value: role } })
    await waitFor(() => expect(field).toHaveValue(role))
    expect(http.put).toHaveBeenCalledWith(
      `${endpoint}/8`,
      { role },
      expect.anything()
    )
    fireEvent.change(field, { target: { value: '' } })
    expect(http.delete).not.toHaveBeenCalled()
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Remove',
      })
    )
    await waitFor(() => expect(field).toHaveValue(''))
    expect(http.delete).toHaveBeenCalledWith(`${endpoint}/8`, expect.anything())
  }
)

test('an authorized manager can grant and remove access to the default project', async () => {
  const endpoint = '/api/domestic/projects/9/members'
  let role = ''
  http.get.mockImplementation(async () => ({
    data: { success: true, data: [{ user_id: 8, username: 'worker', role }] },
  }))
  http.put.mockImplementation(async (_url, data) => {
    role = data.role
    return { data: { success: true } }
  })
  http.delete.mockImplementation(async () => {
    role = ''
    return { data: { success: true } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <ProjectAccess
        userId={6}
        projectId={9}
        projectName='Default project'
        canManageProjectAdmins
      />
    </QueryClientProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Project members' }))
  const field = await screen.findByRole('combobox', { name: /worker/ })
  expect(field).toHaveValue('')
  fireEvent.change(field, { target: { value: 'admin' } })
  await waitFor(() => expect(field).toHaveValue('admin'))
  expect(http.put).toHaveBeenLastCalledWith(
    `${endpoint}/8`,
    { role: 'admin' },
    expect.anything()
  )
  fireEvent.change(field, { target: { value: 'member' } })
  await waitFor(() => expect(field).toHaveValue('member'))
  expect(http.put).toHaveBeenLastCalledWith(
    `${endpoint}/8`,
    { role: 'member' },
    expect.anything()
  )
  fireEvent.change(field, { target: { value: '' } })
  expect(http.delete).not.toHaveBeenCalled()
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Remove',
    })
  )
  await waitFor(() => expect(field).toHaveValue(''))
  expect(http.delete).toHaveBeenCalledWith(`${endpoint}/8`, expect.anything())
})

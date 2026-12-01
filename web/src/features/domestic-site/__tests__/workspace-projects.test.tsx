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
import { expect, test, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { DomesticWorkspacePage } from '../workspace-page'

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api: transport }))

test('an unnamed personal account displays the signed-in name and exposes an avatar upload action', async () => {
  const client = new QueryClient()
  const account = { id: 8, kind: 'personal', name: '', avatar: '' }
  const auth = useAuthStore.getState().auth
  auth.setUser({
    id: 23,
    username: 'sample-owner',
    display_name: 'Sample Owner',
    role: 1,
  })
  transport.get.mockImplementation(async (path: string) => ({
    data: {
      success: true,
      data: path.endsWith('/workspaces')
        ? [{ ...account, role: 'owner' }]
        : { account, membership: { role: 'owner' }, projects: [] },
    },
  }))
  const view = render(
    <QueryClientProvider client={client}>
      <DomesticWorkspacePage projects={false} userId={23} />
    </QueryClientProvider>
  )
  try {
    expect(
      await screen.findByRole('textbox', { name: 'Account name' })
    ).toHaveValue('Sample Owner')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    const file = screen.getByLabelText('Upload account avatar', {
      selector: 'input',
    })
    const openPicker = vi.spyOn(file, 'click')
    fireEvent.click(
      screen.getByRole('button', { name: 'Upload account avatar' })
    )
    expect(openPicker).toHaveBeenCalledOnce()
  } finally {
    view.unmount()
    client.clear()
    auth.setUser(auth.user)
  }
})

test('the account settings form saves the settlement account name and can retry a failed save', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const account = { id: 8, kind: 'personal', name: 'Original', avatar: '' }
  transport.get.mockImplementation(async (path: string) => ({
    data: {
      success: true,
      data: path.endsWith('/workspaces')
        ? [{ ...account, role: 'owner' }]
        : { account, membership: { role: 'owner' }, projects: [] },
    },
  }))
  transport.patch
    .mockReset()
    .mockResolvedValueOnce({
      data: { success: false, message: 'Please retry' },
    })
    .mockResolvedValueOnce({
      data: { success: true, data: { ...account, name: 'Renamed account' } },
    })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspacePage projects={false} userId={23} />
    </QueryClientProvider>
  )
  const input = await screen.findByRole('textbox', { name: 'Account name' })
  const save = screen.getByRole('button', { name: 'Save changes' })
  expect(input).toHaveValue('Original')
  expect(save).toBeDisabled()
  fireEvent.change(input, { target: { value: '中'.repeat(65) } })
  expect(save).toBeDisabled()
  fireEvent.change(input, { target: { value: ' Renamed account ' } })
  fireEvent.click(save)
  expect(await screen.findByRole('alert')).toHaveTextContent('Please retry')
  fireEvent.click(save)
  expect(await screen.findByText('Saved successfully')).toBeVisible()
  expect(input).toHaveValue('Renamed account')
  expect(screen.getByText('8')).toBeVisible()
  expect(transport.patch).toHaveBeenLastCalledWith(
    '/api/domestic/workspaces/8',
    { name: 'Renamed account' },
    expect.anything()
  )
})

test('projects follow the authorized account when switching workspaces', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const ok = (data: unknown) => ({ data: { success: true, data } })
  const choices = [
    {
      id: 2,
      role: 'member',
      kind: 'enterprise',
      company_name: 'Shared company',
    },
    { id: 8, role: 'owner', kind: 'personal', company_name: '' },
  ]
  const own = {
    account: { id: 8 },
    projects: [
      { id: 11, name: 'My own project' },
      { id: 12, name: 'Integration' },
    ],
  }
  const shared = {
    account: { id: 2 },
    projects: [{ id: 13, is_default: true, description: 'Company default' }],
  }
  let releaseShared!: (response: ReturnType<typeof ok>) => void
  const sharedPending = new Promise<ReturnType<typeof ok>>((resolve) => {
    releaseShared = resolve
  })
  let revoked = false
  transport.get.mockImplementation((path: string) => {
    if (path === '/api/domestic/workspaces') return ok(choices)
    if (path === '/api/domestic/workspace') return ok(own)
    if (path === '/api/domestic/workspaces/2') {
      if (revoked) throw new Error('Account not found')
      return sharedPending
    }
    throw new Error(path)
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspacePage projects userId={23} />
    </QueryClientProvider>
  )
  expect(await screen.findByText('My own project')).toBeVisible()
  expect(screen.getByRole('button', { name: '新建项目' })).toBeVisible()
  const search = screen.getByRole('textbox', {
    name: 'Search by project name or description',
  })
  fireEvent.change(search, { target: { value: ' OWN ' } })
  expect(screen.queryByText('Integration')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'API Keys' })).toHaveAttribute(
    'href',
    '/portal/account/keys?account_id=8&project_id=11'
  )
  fireEvent.change(search, { target: { value: 'missing project' } })
  expect(screen.getByText('No matching projects')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'API Keys' })
  ).not.toBeInTheDocument()
  const selector = screen.getByRole('combobox', { name: 'Workspaces' })
  expect(selector).toHaveValue('8')
  fireEvent.change(selector, { target: { value: '2' } })
  expect(screen.queryByText('My own project')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: '新建项目' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toBeVisible()
  releaseShared(ok(shared))
  expect(await screen.findByText('Company default')).toBeVisible()
  expect(
    screen.getByRole('textbox', {
      name: 'Search by project name or description',
    })
  ).toHaveValue('')
  expect(
    screen.queryByRole('button', { name: 'Project members' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: '新建项目' })
  ).not.toBeInTheDocument()

  revoked = true
  await act(async () => {
    await client.invalidateQueries({
      queryKey: ['domestic-scoped-workspace', 23, 2],
    })
  })
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByText('Company default')).not.toBeInTheDocument()
})

test('opening a scoped project list shows the authorized enterprise after a refresh', async () => {
  const original = window.location.href
  window.history.replaceState(
    null,
    '',
    '/portal/account/projects?account_id=28&project_id=9&create_project=1'
  )
  const ok = (data: unknown) => ({ data: { success: true, data } })
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspaces') {
      return ok([
        { id: 8, kind: 'personal', role: 'owner' },
        {
          id: 28,
          kind: 'enterprise',
          role: 'member',
          company_name: 'Shared Co',
        },
      ])
    }
    if (path === '/api/domestic/workspaces/28') {
      return ok({
        account: { id: 28 },
        membership: { role: 'member' },
        projects: [{ id: 9, name: 'Shared project', project_role: 'member' }],
      })
    }
    if (path === '/api/domestic/workspace') {
      return ok({
        account: { id: 8 },
        projects: [{ id: 2, name: 'Personal project' }],
      })
    }
    throw new Error(path)
  })
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DomesticWorkspacePage projects userId={23} />
      </QueryClientProvider>
    )
    expect(await screen.findByText('Shared project')).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Workspaces' })).toHaveValue(
      '28'
    )
    expect(screen.getByRole('button', { name: 'API Keys' })).toHaveAttribute(
      'href',
      '/portal/account/keys?account_id=28&project_id=9'
    )
    expect(
      screen.queryByRole('button', { name: '新建项目' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  } finally {
    window.history.replaceState(null, '', original)
  }
})

test('an enterprise owner can open project roles for the default project', async () => {
  const ok = (data: unknown) => ({ data: { success: true, data } })
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspaces') {
      return ok([{ id: 8, kind: 'enterprise', role: 'owner' }])
    }
    if (path === '/api/domestic/workspace') {
      return ok({
        account: { id: 8 },
        membership: { role: 'owner' },
        projects: [{ id: 11, is_default: true, project_role: 'owner' }],
      })
    }
    if (path === '/api/domestic/projects/11/members') {
      return ok([{ user_id: 43, username: 'engineer', role: 'member' }])
    }
    throw new Error(path)
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspacePage projects userId={23} />
    </QueryClientProvider>
  )
  expect(
    await screen.findByRole('button', { name: 'Members' })
  ).toHaveAttribute('href', '/portal/account/members?account_id=8')
  fireEvent.click(screen.getByRole('button', { name: 'Project members' }))
  expect(await screen.findByRole('combobox', { name: /engineer/ })).toHaveValue(
    'member'
  )
})

test('a project administrator can edit a non-default project and retry a duplicate name', async () => {
  const ok = (data: unknown) => ({ data: { success: true, data } })
  const project = {
    id: 13,
    name: 'Production',
    description: 'Old notes',
    is_default: false,
    project_role: 'admin',
  }
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspaces') {
      return ok([
        { id: 8, kind: 'personal', role: 'owner' },
        { id: 2, kind: 'enterprise', role: 'member' },
      ])
    }
    if (path === '/api/domestic/workspace') {
      return ok({ account: { id: 8 }, projects: [] })
    }
    if (path === '/api/domestic/workspaces/2') {
      return ok({
        account: { id: 2 },
        membership: { role: 'member' },
        projects: [
          { id: 10, name: 'Default', is_default: true, project_role: 'admin' },
          {
            id: 12,
            name: 'Shared project',
            is_default: false,
            project_role: 'member',
          },
          { ...project },
        ],
      })
    }
    throw new Error(path)
  })
  transport.patch.mockRejectedValueOnce({
    response: {
      status: 409,
      data: {
        success: false,
        message_key: 'A project with this name already exists',
      },
    },
  })
  transport.patch.mockImplementationOnce(async (_path, input) => {
    Object.assign(project, input)
    return ok({ ...project })
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspacePage projects userId={23} />
    </QueryClientProvider>
  )
  fireEvent.change(
    await screen.findByRole('combobox', { name: 'Workspaces' }),
    { target: { value: '2' } }
  )
  await screen.findByText('Production')
  const edit = screen.getAllByRole('button', { name: 'Edit' })
  expect(edit).toHaveLength(1)
  fireEvent.click(edit[0])
  const dialog = within(screen.getByRole('dialog', { name: 'Edit project' }))
  const name = dialog.getByRole('textbox', { name: '项目名称' })
  const description = dialog.getByRole('textbox', { name: 'Description' })
  expect(name).toHaveValue('Production')
  expect(description).toHaveValue('Old notes')
  fireEvent.change(name, { target: { value: '   ' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'Project name must contain 1 to 64 characters'
  )
  expect(transport.patch).not.toHaveBeenCalled()
  fireEvent.change(name, { target: { value: ' Existing ' } })
  fireEvent.change(description, { target: { value: ' ' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'A project with this name already exists'
  )
  expect(name).toHaveAttribute('aria-invalid', 'true')
  fireEvent.change(name, { target: { value: ' New production ' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText('New production')).toBeVisible()
  expect(transport.patch).toHaveBeenLastCalledWith(
    '/api/domestic/projects/13',
    { name: 'New production', description: '' },
    expect.anything()
  )
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.queryByText('Old notes')).not.toBeInTheDocument()
  const keyLinks = screen.getAllByRole('button', { name: 'API Keys' })
  expect(keyLinks.map((link) => link.getAttribute('href'))).toContain(
    '/portal/account/keys?account_id=2&project_id=13'
  )
})

test('the topbar project link opens the authorized enterprise dialog and clears the request on dismissal or creation', async () => {
  const ok = (data: unknown) => ({ data: { success: true, data } })
  let releaseEnterprise!: (response: ReturnType<typeof ok>) => void
  const enterprisePending = new Promise<ReturnType<typeof ok>>((resolve) => {
    releaseEnterprise = resolve
  })
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspaces') {
      return ok([
        {
          id: 2,
          kind: 'enterprise',
          role: 'admin',
          company_name: 'Shared company',
        },
        { id: 8, kind: 'personal', role: 'owner', company_name: '' },
      ])
    }
    if (path === '/api/domestic/workspace') {
      return ok({
        account: { id: 8 },
        membership: { role: 'owner' },
        projects: [],
      })
    }
    if (path === '/api/domestic/workspaces/2') {
      return enterprisePending
    }
    if (path === '/api/domestic/workspaces/2/enterprise/members') {
      return ok({
        members: [
          { user_id: 23, username: 'Current admin', role: 'admin', status: 1 },
          { user_id: 32, username: 'Company owner', role: 'owner', status: 1 },
          {
            user_id: 43,
            username: 'Project engineer',
            role: 'member',
            status: 1,
          },
          {
            user_id: 44,
            username: 'Other engineer',
            role: 'member',
            status: 1,
          },
          {
            user_id: 45,
            username: 'Disabled engineer',
            role: 'member',
            status: 2,
          },
        ],
      })
    }
    throw new Error(path)
  })
  transport.post.mockResolvedValue(ok({ id: 17 }))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const history = createMemoryHistory({
    initialEntries: ['/portal/account/projects'],
  })
  const root = createRootRoute()
  const route = createRoute({
    getParentRoute: () => root,
    path: '/portal/account/projects',
    component: () => <DomesticWorkspacePage projects userId={23} />,
  })
  const router = createRouter({ routeTree: root.addChildren([route]), history })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  fireEvent.click(await screen.findByRole('button', { name: '新建项目' }))
  expect(
    screen.queryByRole('group', { name: /Project members/ })
  ).not.toBeInTheDocument()
  expect(
    transport.get.mock.calls.some(([path]) =>
      path.endsWith('/enterprise/members')
    )
  ).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  const createProjectUrl =
    '/portal/account/projects?account_id=2&create_project=1'
  await act(async () => history.push(createProjectUrl))
  expect(await screen.findByText('Loading…')).toBeVisible()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await act(async () => {
    releaseEnterprise(
      ok({ account: { id: 2 }, membership: { role: 'admin' }, projects: [] })
    )
  })
  expect(await screen.findByRole('dialog', { name: '新建项目' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(history.location.search).toBe('?account_id=2')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await act(async () => history.push(createProjectUrl))
  expect(await screen.findByRole('dialog', { name: '新建项目' })).toBeVisible()
  fireEvent.change(screen.getByRole('textbox', { name: '项目名称' }), {
    target: { value: 'Enterprise research' },
  })
  const engineer = await screen.findByRole('checkbox', {
    name: 'Project engineer',
  })
  expect(
    screen.queryByRole('checkbox', { name: 'Disabled engineer' })
  ).not.toBeInTheDocument()
  expect(engineer).not.toBeChecked()
  expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  fireEvent.click(engineer)
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() =>
    expect(transport.post).toHaveBeenCalledWith(
      '/api/domestic/workspaces/2/projects',
      { name: 'Enterprise research', description: '', member_ids: [43] },
      expect.anything()
    )
  )
  await waitFor(() => expect(history.location.search).toBe('?account_id=2'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

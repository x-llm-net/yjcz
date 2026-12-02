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
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { DomesticWorkspaceEnterprise } from '../workspace-enterprise'

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api: transport }))
const ok = (data: unknown) => ({ data: { success: true, data } })
function ownWorkspace(kind: 'personal' | 'enterprise', id: number) {
  return ok({
    account: { kind, id },
    membership: { role: 'owner' },
    projects: [],
  })
}
test('submitting company information leaves ownership personal until the reviewed result is approved', async () => {
  let status = 'initial'
  transport.get.mockImplementation(async () =>
    ok({
      account_id: 2,
      kind: status === 'approved' ? 'enterprise' : 'personal',
      application:
        status === 'initial'
          ? null
          : {
              status,
              company_name: 'Company',
              credit_code: '91310000TETT000001',
            },
    })
  )
  transport.post.mockImplementation(async () => {
    status = 'pending'
    return ok({})
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const workspaceQueries = [
    ['domestic-workspace', 4],
    ['domestic-scoped-workspace', 4, 2],
    ['domestic-workspaces', 4],
    ['domestic-recharge-owner', 4],
  ]
  for (const key of workspaceQueries) client.setQueryData(key, {})
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceEnterprise mode='identity' userId={4} />
    </QueryClientProvider>
  )
  expect(
    screen.getByRole('heading', { name: 'Identity verification' })
  ).toBeVisible()
  expect(await screen.findByText('支付宝人脸核验暂未开通。')).toBeVisible()
  expect(screen.getByRole('button', { name: /个人认证/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull()
  fireEvent.click(
    screen.getByRole('button', { name: /Enterprise verification/ })
  )
  expect(screen.getByText('未提交申请')).toBeVisible()
  const company = screen.getByRole('textbox', { name: '企业全称' })
  fireEvent.change(company, { target: { value: 'Company' } })
  const credit = screen.getByRole('textbox', { name: '统一社会信用代码' })
  fireEvent.change(credit, { target: { value: '91310000IETT000001' } })
  expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
  fireEvent.change(credit, {
    target: { value: '91310000tett000001' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
  expect(await screen.findByRole('status')).toHaveTextContent('待审核')
  expect(screen.getByRole('button', { name: /个人认证/ })).toBeVisible()
  expect(transport.post).toHaveBeenCalledWith(
    '/api/domestic/enterprise/apply',
    { company_name: 'Company', credit_code: '91310000TETT000001' },
    expect.anything()
  )
  status = 'approved'
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText('已通过')).toBeVisible()
  expect(screen.queryByRole('button', { name: /个人认证/ })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull()
  for (const key of workspaceQueries) {
    expect(client.getQueryState(key)?.isInvalidated).toBe(true)
  }
})
test('enterprise owners search for an invitee and revoke only after confirming', async () => {
  let invited = false
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspace') return ownWorkspace('enterprise', 3)
    if (path === '/api/domestic/workspaces') return ok([])
    if (path === '/api/domestic/invitations') return ok([])
    if (path.endsWith('/invitations/candidates?keyword=help')) {
      return ok(['helper'])
    }
    return ok({
      members: [
        { user_id: 4, username: 'owner', role: 'owner', created_at: 1000 },
      ],
      invitations: invited
        ? [
            {
              id: 6,
              user_id: 8,
              username: 'helper',
              status: 'pending',
              created_at: 1000,
            },
          ]
        : [],
    })
  })
  transport.post.mockImplementation(async (path: string) => {
    invited = path === '/api/domestic/workspaces/3/enterprise/invitations'
    return ok({})
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceEnterprise mode='members' userId={4} />
    </QueryClientProvider>
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Invite members' }))
  const dialog = screen.getByRole('dialog')
  const combobox = within(dialog).getByRole('combobox', { name: 'Username' })
  const confirm = within(dialog).getByRole('button', {
    name: 'Confirm invitation',
  })
  const candidatesPath =
    '/api/domestic/workspaces/3/enterprise/invitations/candidates'
  const user = userEvent.setup()
  await user.type(combobox, ' help ')
  expect(confirm).toBeDisabled()
  expect(transport.get).not.toHaveBeenCalledWith(
    expect.stringContaining(candidatesPath),
    expect.anything()
  )
  await user.click(await screen.findByRole('option', { name: 'helper' }))
  expect(combobox).toHaveValue('helper')
  expect(
    transport.get.mock.calls.filter(([path]) => path.startsWith(candidatesPath))
  ).toHaveLength(1)
  await user.click(confirm)
  expect(await screen.findByRole('cell', { name: 'helper' })).toBeVisible()
  expect(transport.post).toHaveBeenCalledWith(
    '/api/domestic/workspaces/3/enterprise/invitations',
    { username: 'helper' },
    expect.anything()
  )
  fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
  expect(invited).toBe(true)
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Revoke',
    })
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('cell', { name: 'helper' })
    ).not.toBeInTheDocument()
  )
})
test('member search combines with role and invitation tabs search their own rows', async () => {
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspace') return ownWorkspace('enterprise', 3)
    if (path === '/api/domestic/workspaces') return ok([])
    if (path === '/api/domestic/invitations') {
      return ok([
        { id: 12, company_name: 'Enterprise A', created_at: 1000 },
        { id: 13, company_name: 'Enterprise B', created_at: 1000 },
      ])
    }
    return ok({
      members: [
        { user_id: 4, username: 'NorthLead', role: 'owner', created_at: 1000 },
        {
          user_id: 5,
          username: 'NorthDev',
          display_name: '小林',
          role: 'member',
          created_at: 1000,
        },
        {
          user_id: 6,
          username: 'SouthDev',
          display_name: '小林',
          role: 'member',
          created_at: 1000,
        },
      ],
      invitations: [
        { id: 7, username: 'Ming', status: 'pending', created_at: 1000 },
        { id: 8, username: 'Lin', status: 'pending', created_at: 1000 },
      ],
    })
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceEnterprise mode='members' userId={4} />
    </QueryClientProvider>
  )
  await screen.findByRole('cell', { name: 'NorthLead' })
  const memberSearch = screen.getByRole('textbox', {
    name: 'Search by display name or username',
  })
  fireEvent.change(memberSearch, { target: { value: '小林' } })
  expect(screen.getByRole('cell', { name: /小林 NorthDev/ })).toBeVisible()
  expect(screen.getByRole('cell', { name: /小林 SouthDev/ })).toBeVisible()
  expect(screen.queryByRole('cell', { name: 'NorthLead' })).toBeNull()
  fireEvent.change(memberSearch, { target: { value: ' NORTH ' } })
  const filter = screen.getByRole('button', { name: 'Role' })
  fireEvent.click(filter)
  const roleOptions = within(screen.getByRole('dialog', { name: 'Role' }))
  const memberFilter = roleOptions.getByRole('checkbox', { name: 'Member' })
  const ownerFilter = roleOptions.getByRole('checkbox', { name: 'Owner' })
  expect(
    roleOptions.getByRole('checkbox', { name: 'Administrator' })
  ).not.toBeChecked()
  fireEvent.click(memberFilter)
  expect(screen.getByRole('cell', { name: /小林 NorthDev/ })).toBeVisible()
  expect(screen.queryByRole('cell', { name: 'NorthLead' })).toBeNull()
  expect(screen.queryByRole('cell', { name: /SouthDev/ })).toBeNull()
  fireEvent.click(ownerFilter)
  expect(screen.getByRole('cell', { name: 'NorthLead' })).toBeVisible()
  expect(screen.getByRole('cell', { name: /小林 NorthDev/ })).toBeVisible()
  expect(memberFilter).toBeChecked()
  expect(ownerFilter).toBeChecked()
  fireEvent.click(filter)
  expect(screen.getByRole('button', { name: 'All members (3)' })).toBeVisible()

  fireEvent.click(
    screen.getByRole('button', { name: 'Pending invitations (2)' })
  )
  expect(screen.getByRole('cell', { name: 'Lin' })).toBeVisible()
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Search by username' }),
    {
      target: { value: 'min' },
    }
  )
  expect(screen.getByRole('cell', { name: 'Ming' })).toBeVisible()
  expect(screen.queryByRole('cell', { name: 'Lin' })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: /^收到的邀请/ }))
  expect(
    await screen.findByRole('cell', { name: 'Enterprise A' })
  ).toBeVisible()
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Search by company name' }),
    {
      target: { value: 'rise b' },
    }
  )
  expect(screen.queryByRole('cell', { name: 'Enterprise A' })).toBeNull()
  expect(screen.getByRole('cell', { name: 'Enterprise B' })).toBeVisible()
})
test('a personal account can accept an invitation received from an enterprise', async () => {
  let accepted = false
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspace') return ownWorkspace('personal', 7)
    if (path === '/api/domestic/workspaces') return ok([])
    if (path === '/api/domestic/invitations') {
      return ok(
        accepted
          ? []
          : [{ id: 12, company_name: 'Enterprise A', created_at: 10000 }]
      )
    }
    return ok({ members: [], invitations: [] })
  })
  transport.post.mockImplementation(async () => {
    accepted = true
    return ok({})
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceEnterprise mode='members' userId={4} />
    </QueryClientProvider>
  )
  expect(
    await screen.findByRole('link', { name: 'Go to verification' })
  ).toHaveAttribute('href', '/portal/account/identity')
  expect(
    screen.queryByRole('button', { name: 'Invite members' })
  ).not.toBeInTheDocument()
  await screen.findByText('Enterprise invitation pending')
  fireEvent.click(screen.getByRole('button', { name: /^收到的邀请/ }))
  fireEvent.click(await screen.findByRole('button', { name: '接受邀请' }))
  await waitFor(() =>
    expect(transport.post).toHaveBeenCalledWith(
      '/api/domestic/invitations/12/respond',
      { decision: 'accept' },
      expect.anything()
    )
  )
  expect(await screen.findByText('暂无邀请')).toBeVisible()
  expect(screen.getByRole('button', { name: '收到的邀请' })).toBeVisible()
  expect(screen.queryByText('Enterprise invitation pending')).toBeNull()
})

test('changing or clearing member filters returns to page one and keeps the selected page size', async () => {
  const members = [
    { user_id: 4, username: 'Team owner', role: 'owner', created_at: 1000 },
    ...Array.from({ length: 24 }, (_, index) => ({
      user_id: index + 5,
      username: `Employee ${index + 1}`,
      role: index < 12 ? 'member' : 'admin',
      created_at: 1000,
    })),
  ]
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspace') return ownWorkspace('enterprise', 3)
    if (path === '/api/domestic/workspaces') return ok([])
    if (path === '/api/domestic/invitations') return ok([])
    return ok({ members, invitations: [] })
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceEnterprise mode='members' userId={4} />
    </QueryClientProvider>
  )
  await screen.findByRole('cell', { name: 'Team owner' })
  const pageSize = screen.getByRole('combobox', { name: '每页' })
  const next = screen.getByRole('button', { name: '下一页' })
  const previous = screen.getByRole('button', { name: '上一页' })
  const search = screen.getByRole('textbox', {
    name: 'Search by display name or username',
  })

  fireEvent.change(pageSize, { target: { value: '10' } })
  fireEvent.click(next)
  expect(screen.queryByRole('cell', { name: 'Team owner' })).toBeNull()
  fireEvent.change(search, { target: { value: 'Employee' } })
  expect(screen.getByRole('cell', { name: 'Employee 1' })).toBeVisible()
  expect(previous).toBeDisabled()

  fireEvent.click(next)
  const filter = screen.getByRole('button', { name: 'Role' })
  fireEvent.click(filter)
  const memberFilter = within(
    screen.getByRole('dialog', { name: 'Role' })
  ).getByRole('checkbox', { name: 'Member' })
  fireEvent.click(memberFilter)
  fireEvent.click(filter)
  expect(screen.getByRole('cell', { name: 'Employee 1' })).toBeVisible()
  expect(previous).toBeDisabled()

  fireEvent.click(next)
  fireEvent.change(search, { target: { value: '' } })
  expect(screen.getByRole('cell', { name: 'Employee 1' })).toBeVisible()
  expect(previous).toBeDisabled()
  expect(pageSize).toHaveValue('10')
  expect(screen.getByRole('button', { name: 'All members (25)' })).toBeVisible()
  fireEvent.click(next)
  fireEvent.click(filter)
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Role' })).getByRole('checkbox', {
      name: 'Member',
    })
  )
  expect(screen.getByRole('cell', { name: 'Team owner' })).toBeVisible()
  expect(previous).toBeDisabled()
  expect(pageSize).toHaveValue('10')
})

test('the join date column sorts members before pagination and keeps tied dates stable', async () => {
  const user = userEvent.setup()
  const members = Array.from({ length: 12 }, (_, index) => ({
    user_id: index + 4,
    username: `Employee ${index + 1}`,
    role: index === 0 ? 'owner' : 'member',
    created_at: 1000 + Math.floor(index / 2) * 86400,
  })).reverse()
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspace') return ownWorkspace('enterprise', 3)
    if (path === '/api/domestic/workspaces') return ok([])
    if (path === '/api/domestic/invitations') return ok([])
    return ok({ members, invitations: [] })
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceEnterprise mode='members' userId={4} />
    </QueryClientProvider>
  )
  const header = await screen.findByRole('columnheader', { name: 'Joined at' })
  const sortButton = within(header).getByRole('button', { name: 'Joined at' })
  const pageSize = screen.getByRole('combobox', { name: '每页' })
  const next = screen.getByRole('button', { name: '下一页' })
  const previous = screen.getByRole('button', { name: '上一页' })
  await user.selectOptions(pageSize, '10')
  expect(header).toHaveAttribute('aria-sort', 'ascending')
  expect(screen.getAllByRole('row')[1]).toHaveTextContent('Employee 1')
  expect(screen.getAllByRole('row')[2]).toHaveTextContent('Employee 2')
  expect(
    screen.queryByRole('link', { name: 'Go to verification' })
  ).not.toBeInTheDocument()

  await user.click(next)
  expect(previous).toBeEnabled()
  sortButton.focus()
  await user.keyboard('{Enter}')
  expect(header).toHaveAttribute('aria-sort', 'descending')
  expect(screen.getAllByRole('row')[1]).toHaveTextContent('Employee 11')
  expect(screen.getAllByRole('row')[2]).toHaveTextContent('Employee 12')
  expect(previous).toBeDisabled()
  expect(pageSize).toHaveValue('10')
  await user.click(next)
  expect(screen.getAllByRole('row')[1]).toHaveTextContent('Employee 1')
  expect(screen.getAllByRole('row')[2]).toHaveTextContent('Employee 2')

  await user.click(
    screen.getByRole('button', { name: 'Pending invitations (0)' })
  )
  expect(
    screen.queryByRole('button', { name: 'Joined at' })
  ).not.toBeInTheDocument()
})

test('revoking the only invitation on the last page keeps the list on the available page after refresh', async () => {
  const invitations = Array.from({ length: 11 }, (_, index) => ({
    id: index + 1,
    username: `Invitee ${index + 1}`,
    status: 'pending',
    created_at: 1000,
  }))
  let current = invitations
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspace') return ownWorkspace('enterprise', 3)
    if (path === '/api/domestic/workspaces') return ok([])
    if (path === '/api/domestic/invitations') return ok([])
    return ok({ members: [], invitations: current })
  })
  transport.post.mockImplementation(async () => {
    current = invitations.slice(0, 10)
    return ok({})
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceEnterprise mode='members' userId={4} />
    </QueryClientProvider>
  )
  fireEvent.click(
    await screen.findByRole('button', { name: 'Pending invitations (11)' })
  )
  fireEvent.change(screen.getByRole('combobox', { name: '每页' }), {
    target: { value: '10' },
  })
  const next = screen.getByRole('button', { name: '下一页' })
  fireEvent.click(next)
  expect(screen.getByRole('cell', { name: 'Invitee 11' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Revoke',
    })
  )
  expect(await screen.findByRole('cell', { name: 'Invitee 1' })).toBeVisible()
  expect(next).toBeDisabled()

  current = invitations
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(next).toBeEnabled())
  expect(screen.getByRole('cell', { name: 'Invitee 1' })).toBeVisible()
  expect(screen.queryByRole('cell', { name: 'Invitee 11' })).toBeNull()
})

test('an owner can appoint an administrator and an administrator in another enterprise can remove only ordinary members', async () => {
  const members = [
    { user_id: 4, username: 'company-owner', role: 'owner', created_at: 1000 },
    { user_id: 5, username: 'candidate', role: 'member', created_at: 1000 },
  ]
  const options = [
    { id: 3, company_name: 'Owned', kind: 'enterprise', role: 'owner' },
    { id: 9, company_name: 'Managed', kind: 'enterprise', role: 'admin' },
    { id: 11, company_name: 'Other', kind: 'enterprise', role: 'member' },
  ]
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspace') return ownWorkspace('enterprise', 3)
    if (path === '/api/domestic/workspaces') return ok(options)
    if (path === '/api/domestic/workspaces/9') {
      return ok({
        account: { id: 9, kind: 'enterprise' },
        membership: { role: 'admin' },
        projects: [],
      })
    }
    if (path === '/api/domestic/invitations') return ok([])
    if (path === '/api/domestic/workspaces/3/enterprise/members') {
      return ok({ members, invitations: [] })
    }
    if (path === '/api/domestic/workspaces/9/enterprise/members') {
      return ok({
        members: [
          {
            user_id: 10,
            username: 'other-owner',
            role: 'owner',
            created_at: 1000,
          },
          {
            user_id: 11,
            username: 'peer-admin',
            role: 'admin',
            created_at: 1000,
          },
          { user_id: 12, username: 'worker', role: 'member', created_at: 1000 },
        ],
        invitations: [],
      })
    }
    throw new Error(path)
  })
  transport.put.mockImplementation(async (_path, body) => {
    members[1] = { ...members[1], role: body.role }
    return ok({})
  })
  transport.delete.mockResolvedValue(ok({}))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute()
  const portal = createRoute({
    getParentRoute: () => root,
    path: '/portal/$',
    component: () => <DomesticWorkspaceEnterprise mode='members' userId={4} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([portal]),
    history: createMemoryHistory({
      initialEntries: ['/portal/account/members'],
    }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const promote = await screen.findByRole('combobox', {
    name: 'Enterprise role for candidate',
  })
  fireEvent.change(promote, { target: { value: 'admin' } })
  await waitFor(() => expect(promote).toHaveValue('admin'))
  expect(transport.put).toHaveBeenCalledWith(
    '/api/domestic/workspaces/3/enterprise/members/5',
    { role: 'admin' },
    expect.anything()
  )
  const joined = (await screen.findByText('Other')).closest('li')
  if (!joined) throw new Error('Missing joined enterprise row')
  expect(
    within(joined).getByRole('link', { name: 'Project management' })
  ).toHaveAttribute('href', '/portal/account/projects?account_id=11')
  const picker = screen.getByRole('combobox', { name: 'Workspaces' })
  expect(within(picker).queryByRole('option', { name: /Other/ })).toBeNull()
  fireEvent.change(picker, { target: { value: '9' } })
  expect(await screen.findByRole('cell', { name: 'peer-admin' })).toBeVisible()
  expect(
    screen.queryByRole('combobox', { name: /Enterprise role for/ })
  ).toBeNull()
  expect(screen.queryByRole('button', { name: /^收到的邀请/ })).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
  fireEvent.click(
    within(screen.getByRole('row', { name: /worker/ })).getByRole('button', {
      name: 'Remove',
    })
  )
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Remove',
    })
  )
  await waitFor(() =>
    expect(transport.delete).toHaveBeenCalledWith(
      '/api/domestic/workspaces/9/enterprise/members/12',
      expect.anything()
    )
  )
})

test('an enterprise owner can set zero and clear a member monthly quota', async () => {
  let quota: number | null = null
  transport.get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/workspace') return ownWorkspace('enterprise', 3)
    if (
      path === '/api/domestic/workspaces' ||
      path === '/api/domestic/invitations'
    ) {
      return ok([])
    }
    return ok({
      members: [
        { user_id: 4, username: 'owner', role: 'owner', created_at: 1000 },
        {
          user_id: 8,
          username: 'employee',
          role: 'member',
          created_at: 1000,
          monthly_quota: quota,
          monthly_quota_used: 0,
        },
      ],
      invitations: [],
    })
  })
  transport.put.mockImplementation(
    async (_path: string, value: { monthly_quota: number | null }) => {
      quota = value.monthly_quota
      return ok({})
    }
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceEnterprise mode='members' userId={4} />
    </QueryClientProvider>
  )
  const action = await screen.findByRole('button', {
    name: 'Edit monthly quota for employee',
  })
  fireEvent.click(action)
  const form = within(screen.getByRole('dialog'))
  fireEvent.change(form.getByRole('textbox', { name: /Monthly quota/ }), {
    target: { value: '-1' },
  })
  expect(form.getByRole('button', { name: 'Save' })).toBeDisabled()
  fireEvent.change(form.getByRole('textbox', { name: /Monthly quota/ }), {
    target: { value: '0' },
  })
  fireEvent.click(form.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(transport.put).toHaveBeenLastCalledWith(
    '/api/domestic/workspaces/3/enterprise/members/8/monthly-quota',
    { monthly_quota: 0 },
    expect.anything()
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Edit monthly quota for employee' })
  )
  const edit = within(screen.getByRole('dialog'))
  fireEvent.change(edit.getByRole('textbox', { name: /Monthly quota/ }), {
    target: { value: '' },
  })
  fireEvent.click(edit.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(transport.put).toHaveBeenLastCalledWith(
      '/api/domestic/workspaces/3/enterprise/members/8/monthly-quota',
      { monthly_quota: null },
      expect.anything()
    )
  )
})

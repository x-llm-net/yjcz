import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useParams,
} from '@tanstack/react-router'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { DomesticPortalLayout, DomesticPortalPage } from '../portal-shell'

const transport = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: transport }))

vi.mock('../workspace-recharge', () => ({ DomesticRecharge: () => null }))

vi.mock('../workspace-usage', () => ({ DomesticWorkspaceUsage: () => null }))

async function openUsagePage(
  initialEntry = '/portal/account/usage?account_id=28&project_id=9&token_id=7',
  enterpriseRole: 'owner' | 'admin' | 'member' = 'owner'
) {
  const personal = {
    id: 5,
    kind: 'personal',
    role: 'owner',
    name: 'Own account',
  }
  const enterprise = {
    id: 28,
    kind: 'enterprise',
    role: enterpriseRole,
    name: 'Research account',
    company_name: 'Research Company',
  }
  transport.get.mockImplementation(async (path: string) => {
    let data: unknown
    if (path === '/api/domestic/workspaces') {
      data = [personal, enterprise]
    } else if (path === '/api/domestic/workspace') {
      data = {
        account: personal,
        membership: { role: personal.role },
        projects: [{ id: 12, name: 'Default', is_default: true }],
      }
    } else if (path === '/api/domestic/workspaces/28') {
      data = {
        account: enterprise,
        membership: { role: enterprise.role },
        ...(enterprise.role === 'admin' && { balance_quota: 500_000 }),
        projects: [
          { id: 9, name: 'Studio', is_default: false },
          { id: 11, name: 'Production', is_default: false },
        ],
      }
    } else if (
      /^\/api\/domestic\/(?:workspaces\/28|projects\/(?:9|11|12))\/keys$/.test(
        path
      )
    ) {
      data = []
    } else {
      throw new Error(`Unexpected path: ${path}`)
    }
    return { data: { success: true, data } }
  })
  const root = createRootRoute()
  const portal = createRoute({
    getParentRoute: () => root,
    path: '/portal/$',
    component: function ProjectPortalRoute() {
      const { _splat } = useParams({ strict: false })
      return (
        <DomesticPortalLayout>
          <DomesticPortalPage path={_splat ?? ''} />
        </DomesticPortalLayout>
      )
    },
  })
  const router = createRouter({
    routeTree: root.addChildren([portal]),
    history: createMemoryHistory({
      initialEntries: [initialEntry],
    }),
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
  return router
}

afterEach(() => {
  useAuthStore.getState().auth.setUser(null)
  vi.clearAllMocks()
})

test('a workspace member follows the sidebar key link to their selected project', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage(undefined, 'member')
  const keys = await screen.findByRole('link', {
    name: /Key management|密钥管理/,
  })
  expect(keys).toHaveAttribute(
    'href',
    '/portal/account/keys?account_id=28&project_id=9&key_scope=account'
  )
  fireEvent.click(keys)
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/portal/account/keys')
  )
  expect(await screen.findByText('No API keys in this project')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Create API key' })
  ).not.toBeInTheDocument()
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/workspaces/28/keys'
  )
  expect(screen.getByRole('link', { name: '用量分析' })).toHaveAttribute(
    'href',
    '/portal/account/usage?account_id=28&project_id=9'
  )
  expect(
    screen.getByRole('link', { name: /Billing statements|费用账单/ })
  ).toHaveAttribute('href', '/portal/account/bills?account_id=28&project_id=9')
  expect(
    screen.getByRole('link', { name: /Account members|账户成员/ })
  ).toHaveAttribute(
    'href',
    '/portal/account/members?account_id=28&project_id=9'
  )
  expect(
    screen.getByRole('link', { name: /Project management|项目管理/ })
  ).toHaveAttribute(
    'href',
    '/portal/account/projects?account_id=28&project_id=9'
  )
  expect(screen.getByRole('link', { name: '账户充值' })).toHaveAttribute(
    'href',
    '/portal/account/recharge?account_id=28&project_id=9'
  )
})

test('the sidebar sends an account owner to all keys while preserving project context', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage()
  const keys = await screen.findByRole('link', {
    name: /Key management|密钥管理/,
  })
  expect(keys).toHaveAttribute(
    'href',
    '/portal/account/keys?account_id=28&project_id=9&key_scope=account'
  )
  fireEvent.click(keys)
  expect(await screen.findByText('No API keys')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Create API key' })).toBeVisible()
  expect(
    within(screen.getByRole('main')).getByRole('combobox', { name: 'Project' })
  ).toHaveValue('all')
  expect(screen.getByRole('link', { name: '用量分析' })).toHaveAttribute(
    'href',
    '/portal/account/usage?account_id=28&project_id=9'
  )
})

test('the account key overview opens creation with the filtered project selected', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage(
    '/portal/account/keys?account_id=28&project_id=9&key_scope=account'
  )
  const filter = await screen.findByRole('combobox', { name: 'Project' })
  fireEvent.change(filter, { target: { value: '11' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create API key' }))
  const dialog = await screen.findByRole('dialog', { name: 'Create API key' })
  expect(
    within(dialog).getByRole('combobox', { name: 'Project' })
  ).toHaveTextContent('Production')
  expect(router.state.location.search).toMatchObject({ key_scope: 'account' })
})

test('selecting a project from the header leaves the account key overview and allows key creation', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage(
    '/portal/account/keys?account_id=28&project_id=9&key_scope=account'
  )
  const header = within(screen.getAllByRole('banner')[0])
  fireEvent.click(
    await header.findByRole('button', { name: /Project: Studio/ })
  )
  const popover = await screen.findByRole('dialog', { name: 'Project' })
  fireEvent.click(within(popover).getByRole('button', { name: 'Production' }))
  expect(
    await screen.findByRole('button', { name: 'Create API key' })
  ).toBeVisible()
  expect(router.state.location.search).toEqual({
    account_id: 28,
    project_id: 11,
  })
  expect(transport.get).toHaveBeenCalledWith(
    '/api/domestic/projects/11/keys',
    expect.anything()
  )
})

test('an explicit project keys URL still opens project key creation for an account owner', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage('/portal/account/keys?account_id=28&project_id=11')
  expect(
    await screen.findByRole('button', { name: 'Create API key' })
  ).toBeVisible()
  expect(await screen.findByText('No API keys in this project')).toBeVisible()
  expect(transport.get.mock.calls.map(([path]) => path)).toContain(
    '/api/domestic/projects/11/keys'
  )
})

test('a project-scoped key page keeps project navigation distinct from the account key aggregate', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage(
    '/portal/account/keys?account_id=28&project_id=11'
  )
  const keys = await screen.findByRole('link', { name: 'API Keys' })
  expect(keys).toHaveAttribute(
    'href',
    '/portal/account/keys?account_id=28&project_id=11'
  )
  fireEvent.click(keys)
  await waitFor(() =>
    expect(router.state.location.search).toEqual({
      account_id: 28,
      project_id: 11,
    })
  )
  expect(
    await screen.findByRole('button', { name: 'Create API key' })
  ).toBeVisible()
})

test('changing the header project updates account navigation links', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage()
  const header = within(await screen.findByRole('banner'))
  const project = await header.findByRole('button', { name: /Project: Studio/ })
  fireEvent.click(project)
  const menu = await screen.findByRole('dialog', { name: 'Project' })
  expect(within(menu).getByRole('button', { name: 'Studio' })).toHaveAttribute(
    'aria-current',
    'true'
  )
  fireEvent.click(within(menu).getByRole('button', { name: 'Production' }))
  expect(
    await header.findByRole('button', { name: /Project: Production/ })
  ).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.getByRole('link', { name: 'Basic Information' })
  ).toHaveAttribute(
    'href',
    '/portal/account/profile?account_id=28&project_id=11'
  )
})

test('changing the header account replaces the previous project with the new default', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage(
    '/portal/account/keys?account_id=28&project_id=9',
    'admin'
  )
  const header = within(screen.getAllByRole('banner')[0])
  const account = await header.findByRole('button', {
    name: /Account: Research account/,
  })
  fireEvent.click(account)
  const menu = await screen.findByRole('dialog', { name: 'Account management' })
  expect(within(menu).getByText('Current Balance')).toBeVisible()
  expect(within(menu).queryByRole('link', { name: /recharge/i })).toBeNull()
  fireEvent.click(within(menu).getByRole('button', { name: 'Switch' }))
  const dialog = await screen.findByRole('dialog', { name: 'Switch workspace' })
  fireEvent.click(within(dialog).getByRole('radio', { name: /Own account/ }))
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Confirm switch' })
  )
  expect(
    await header.findByRole('button', { name: /Account: Own account/ })
  ).toBeVisible()
  expect(
    await header.findByRole('button', { name: /Project: Default project/ })
  ).toBeVisible()
})

test('recharge keeps the owning account in the sidebar and top bar', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage('/portal/account/recharge')
  expect(
    await within(screen.getByRole('complementary')).findByText('Own account')
  ).toBeVisible()
  expect(
    within(screen.getByRole('banner')).getByRole('button', {
      name: /Account: Own account/,
    })
  ).toBeVisible()
})

test('recharge navigation preserves the selected enterprise in the header and sidebar', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage(undefined, 'member')
  const sidebar = within(screen.getByRole('complementary'))
  const header = within(screen.getByRole('banner'))
  await header.findByRole('button', { name: /Account: Research account/ })
  fireEvent.click(sidebar.getByRole('link', { name: '账户充值' }))
  await waitFor(() =>
    expect(router.state.location.href).toBe(
      '/portal/account/recharge?account_id=28&project_id=9'
    )
  )
  expect(sidebar.getByText('Research account')).toBeVisible()
  expect(
    header.getByRole('button', { name: /Account: Research account/ })
  ).toBeVisible()
})

test('guest navigation opens the unscoped account pages', async () => {
  await openUsagePage()
  expect(
    await screen.findByRole('link', { name: /Key management|密钥管理/ })
  ).toHaveAttribute('href', '/portal/account/keys')
})

test('guest navigation highlights the account profile alias', async () => {
  await openUsagePage('/portal/account/overview')
  expect(
    await screen.findByRole('link', { name: 'Basic Information' })
  ).toHaveAttribute('aria-current', 'page')
})

test.each([
  [
    '/portal/account/usage?account_id=28',
    '/portal/account/keys?account_id=28&key_scope=account',
  ],
  ['/portal/account/usage', '/portal/account/keys?key_scope=account'],
])(
  'the account navigation at %s links to all project keys',
  async (source, target) => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 3, username: 'operator', role: 1 })
    const router = await openUsagePage(source)
    const keys = await screen.findByRole('link', {
      name: /Key management|密钥管理/,
    })
    expect(keys).toHaveAttribute('href', target)
    fireEvent.click(keys)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/portal/account/keys')
    )
  }
)

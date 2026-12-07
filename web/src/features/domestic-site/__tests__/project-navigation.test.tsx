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

import { openConsoleProjectHome } from '@/routes/portal/$'
import { useAuthStore } from '@/stores/auth-store'

import { rememberConsoleProject } from '../lib/console-project'
import { beijingDate, daySeconds } from '../lib/usage-days'
import { DomesticPortalLayout, DomesticPortalPage } from '../portal-shell'

const transport = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: transport }))

vi.mock('../workspace-recharge', () => ({ DomesticRecharge: () => null }))

async function openUsagePage(
  initialEntry = '/portal/account/usage?account_id=28&project_id=9&token_id=7',
  enterpriseRole: 'owner' | 'admin' | 'member' = 'owner',
  projectUsage: 'empty' | 'unused-key' | 'recorded' = 'empty'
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
    } else if (
      path === '/api/domestic/workspace' ||
      path === '/api/domestic/workspaces/5'
    ) {
      data = {
        account: personal,
        membership: { role: personal.role },
        projects: [{ id: 12, name: 'Default', is_default: true }],
      }
    } else if (path === '/api/domestic/workspaces/77') {
      return { data: { success: false, message: 'Account not found' } }
    } else if (path === '/api/domestic/workspaces/28') {
      data = {
        account: enterprise,
        membership: { role: enterprise.role },
        ...(enterprise.role === 'admin' && { balance_quota: 500_000 }),
        projects: [
          {
            id: 9,
            name: 'Studio',
            is_default: false,
            project_role: enterpriseRole,
          },
          {
            id: 11,
            name: 'Production',
            is_default: false,
            project_role: enterpriseRole,
          },
        ],
      }
    } else if (
      /^\/api\/domestic\/(?:workspaces\/28|projects\/(?:9|11|12))\/keys$/.test(
        path
      )
    ) {
      data =
        projectUsage !== 'empty' && path === '/api/domestic/projects/9/keys'
          ? [
              {
                id: 1,
                project_id: 9,
                kind: 'personal',
                name: 'Studio test key',
                enabled: true,
                last_recorded_usage_at: projectUsage === 'recorded' ? 1 : 0,
              },
            ]
          : []
    } else if (
      /^\/api\/domestic\/(?:projects\/\d+\/|workspaces\/28\/)?usage$/.test(path)
    ) {
      const used =
        path === '/api/domestic/projects/9/usage' && projectUsage === 'recorded'
      const today = beijingDate.format(Date.now())
      const yesterday = beijingDate.format(Date.now() - daySeconds * 1000)
      data = {
        page: 1,
        page_size: 5,
        items: used
          ? [
              {
                id: 15,
                request_id: 'studio-charge',
                created_at: Math.floor(Date.now() / 1000),
                key_name: 'Studio test key',
                model_name: 'deepseek-test',
                event_type: 'charge',
                quota: 300,
              },
            ]
          : [],
        model_summary: used
          ? [{ model_name: 'deepseek-test', net_quota: 300 }]
          : [],
        total: used ? 2 : 0,
        input_tokens: used ? 1200 : 0,
        output_tokens: used ? 34 : 0,
        charged_quota: used ? 400 : 0,
        refunded_quota: used ? 100 : 0,
        net_quota: used ? 300 : 0,
        daily: [
          {
            date: yesterday,
            net_quota: used ? 100 : 0,
            charged_quota: used ? 100 : 0,
            refunded_quota: 0,
          },
          {
            date: today,
            net_quota: used ? 200 : 0,
            charged_quota: used ? 300 : 0,
            refunded_quota: used ? 100 : 0,
          },
        ],
      }
    } else {
      throw new Error(`Unexpected path: ${path}`)
    }
    return { data: { success: true, data } }
  })
  const root = createRootRoute()
  const portal = createRoute({
    getParentRoute: () => root,
    path: '/portal/$',
    beforeLoad: openConsoleProjectHome,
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
  window.localStorage.clear()
  vi.clearAllMocks()
})

test('a first visit opens the default project and gives project navigation priority', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage('/portal/account')
  const main = within(screen.getByRole('main'))
  expect(
    await main.findByRole('heading', { name: 'Default project' })
  ).toBeVisible()
  expect(router.state.location.pathname).toBe(
    '/portal/account/project-overview'
  )
  const sidebar = within(screen.getByRole('complementary'))
  const groups = within(
    sidebar.getByRole('navigation', { name: 'Console' })
  ).getAllByRole('group')
  expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual([
    'Project',
    'Finance',
    'Account',
  ])
  expect(
    within(groups[0])
      .getAllByRole('link')
      .map((link) => link.textContent)
  ).toEqual(['Project overview', 'API Keys', '用量分析', 'Project management'])
  expect(
    screen.getByRole('link', { name: 'Project management' })
  ).toHaveAttribute('href', '/portal/account/projects?project_id=12')
  fireEvent.click(screen.getByRole('link', { name: 'Basic Information' }))
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/portal/account/profile')
  )
  expect(
    screen.getByRole('link', { name: 'Project overview' })
  ).toHaveAttribute('href', '/portal/account/project-overview?project_id=12')
})

test('the console restores the signed-in user’s last project in their enterprise', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  rememberConsoleProject(3, 28, 11)
  await openUsagePage('/portal/account', 'member')
  const main = within(screen.getByRole('main'))
  expect(await main.findByRole('heading', { name: 'Production' })).toBeVisible()
  expect(main.getByText('Research account')).toBeVisible()
})

test('the project overview link restores the current project from an unscoped page', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  rememberConsoleProject(3, 28, 11)
  await openUsagePage('/portal/account/profile', 'member')
  fireEvent.click(screen.getByRole('link', { name: 'Project overview' }))
  expect(
    await within(screen.getByRole('main')).findByRole('heading', {
      name: 'Production',
    })
  ).toBeVisible()
})

test('an enterprise member opens the password dialog for their own login', async () => {
  useAuthStore.getState().auth.setUser({
    id: 3,
    username: 'operator',
    role: 1,
    has_password: true,
  })
  await openUsagePage('/portal/account/profile?account_id=28', 'member')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Change Password' })
  )

  const dialog = screen.getByRole('dialog', { name: 'Change Password' })
  expect(within(dialog).getByText('operator')).toBeVisible()
  expect(within(dialog).getByLabelText('Current Password')).toBeVisible()
})

test('the console uses the personal default for a different user on the same browser', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  rememberConsoleProject(4, 28, 11)
  await openUsagePage('/portal/account', 'member')
  expect(
    await within(screen.getByRole('main')).findByRole('heading', {
      name: 'Default project',
    })
  ).toBeVisible()
})

test('an explicit console account and project take priority over the remembered pair', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  rememberConsoleProject(3, 5, 12)
  const router = await openUsagePage(
    '/portal/account?account_id=28&project_id=9&source=docs#guide',
    'member'
  )
  expect(
    await within(screen.getByRole('main')).findByRole('heading', {
      name: 'Studio',
    })
  ).toBeVisible()
  expect(router.state.location.href).toBe(
    '/portal/account/project-overview?account_id=28&project_id=9&source=docs#guide'
  )
})

test('an unavailable saved account prompts for an account and remembers the selection', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  rememberConsoleProject(3, 77, 66)
  const router = await openUsagePage('/portal/account', 'member')
  const main = within(screen.getByRole('main'))
  const accounts = await main.findByRole('combobox', { name: 'Workspaces' })
  expect(main.getByRole('alert')).toHaveTextContent(
    'Failed to access account workspace'
  )
  expect(router.state.location.search).toMatchObject({
    account_id: 77,
    project_id: 66,
  })
  fireEvent.change(accounts, { target: { value: '28' } })
  expect(await main.findByRole('heading', { name: 'Studio' })).toBeVisible()
  await router.navigate({ href: '/portal/account' })
  expect(router.state.location.search).toEqual({
    account_id: 28,
    project_id: 9,
  })
})

test('a workspace member follows the sidebar key link to their selected project', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage(undefined, 'member')
  const keys = await screen.findByRole('link', {
    name: 'API Keys',
  })
  expect(keys).toHaveAttribute(
    'href',
    '/portal/account/keys?account_id=28&project_id=9'
  )
  fireEvent.click(keys)
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/portal/account/keys')
  )
  expect(await screen.findByText('No API keys in this project')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Create API key' })).toBeVisible()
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

test('an owner can open all account keys from the account menu while preserving project context', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage()
  fireEvent.click(
    await screen.findByRole('button', { name: 'Account: Research account' })
  )
  const accountMenu = within(
    await screen.findByRole('dialog', { name: 'Account management' })
  )
  const keys = accountMenu.getByRole('link', {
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

test('an account owner who follows the project key entry from scoped usage sees only that project', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage()
  const keys = within(screen.getByRole('complementary')).getByRole('link', {
    name: 'API Keys',
  })
  expect(keys).toHaveAttribute(
    'href',
    '/portal/account/keys?account_id=28&project_id=9'
  )
  fireEvent.click(keys)
  expect(await screen.findByText('No API keys in this project')).toBeVisible()
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/workspaces/28/keys'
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
  expect(router.state.location.pathname).toBe('/portal/account/keys')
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
  const router = await openUsagePage()
  const header = within(screen.getAllByRole('banner')[0])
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
  expect(router.state.location.pathname).toBe('/portal/account/usage')
  await router.navigate({ href: '/portal/account' })
  expect(
    await within(screen.getByRole('main')).findByRole('heading', {
      name: 'Production',
    })
  ).toBeVisible()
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
  const header = within(screen.getAllByRole('banner')[0])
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

test('the project list links to an overview that opens scoped key creation for a member', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage(
    '/portal/account/projects?account_id=28',
    'member'
  )
  const studio = await screen.findByRole('link', { name: 'Studio' })
  const overview = '/portal/account/project-overview?account_id=28&project_id=9'
  expect(studio).toHaveAttribute('href', overview)
  await router.navigate({ href: overview })

  const main = within(screen.getByRole('main'))
  expect(await main.findByRole('heading', { name: 'Studio' })).toBeVisible()
  expect(main.getByText('Research account')).toBeVisible()
  expect(main.getByText('Member')).toBeVisible()
  expect(main.queryByRole('button', { name: 'Project members' })).toBeNull()
  expect(main.queryByRole('button', { name: 'Project settings' })).toBeNull()
  fireEvent.click(await main.findByRole('link', { name: 'Create API key' }))
  const dialog = await screen.findByRole('dialog', { name: 'Create API key' })
  expect(within(dialog).getByText('Studio')).toBeVisible()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() =>
    expect(router.state.location.search).toEqual({
      account_id: 28,
      project_id: 9,
    })
  )
})

test('an unused key links to the quick start with the same project', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage(
    '/portal/account/project-overview?account_id=28',
    'owner',
    'unused-key'
  )
  const main = within(screen.getByRole('main'))
  expect(
    await main.findByRole('link', { name: 'Quick start' })
  ).toHaveAttribute(
    'href',
    '/portal/docs?account_id=28&project_id=9#quickstart'
  )
  const titleHeader = main
    .getByRole('heading', { name: 'Studio' })
    .closest('header')
  if (!titleHeader) throw new Error('Project title header is missing')
  const header = within(titleHeader)
  expect(header.getByRole('button', { name: 'Project members' })).toBeVisible()
  expect(header.getByRole('button', { name: 'Project settings' })).toBeVisible()
  expect(main.getByRole('link', { name: 'API Keys' })).toHaveAttribute(
    'href',
    '/portal/account/keys?account_id=28&project_id=9'
  )
  expect(
    main.queryByRole('heading', { name: 'Cost trend · Last 7 days' })
  ).toBeNull()
  expect(main.getByText('No usage recorded in the last 7 days')).toBeVisible()
})

test('the project cost trend opens the same project and day in usage analysis', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage(
    '/portal/account/project-overview?account_id=28&project_id=9',
    'owner',
    'recorded'
  )
  const main = within(screen.getByRole('main'))
  const yesterday = beijingDate.format(Date.now() - daySeconds * 1000)
  expect(await main.findByText('1,234')).toBeVisible()
  expect(main.getByRole('heading', { name: 'Model spending' })).toBeVisible()
  expect(main.getByRole('heading', { name: 'Recent spending' })).toBeVisible()
  const modelSpending = main
    .getByRole('heading', { name: 'Model spending' })
    .closest('section')
  if (!modelSpending) throw new Error('Model spending panel is missing')
  const modelLink = within(modelSpending).getByRole('link', {
    name: /deepseek-test/,
  })
  expect(modelLink).toHaveAttribute(
    'href',
    '/portal/account/usage?account_id=28&project_id=9&days=7&model_name=deepseek-test'
  )
  expect(
    within(main.getByRole('table')).getByRole('link', { name: 'deepseek-test' })
  ).toHaveAttribute(
    'href',
    '/portal/account/usage?account_id=28&project_id=9&request_id=studio-charge'
  )

  expect(
    main.queryByRole('heading', { name: 'Track usage and costs' })
  ).toBeNull()
  fireEvent.change(main.getByRole('combobox', { name: 'Date' }), {
    target: { value: yesterday },
  })
  fireEvent.click(main.getByRole('button', { name: 'View details' }))
  await waitFor(() =>
    expect(router.state.location.href).toBe(
      `/portal/account/usage?account_id=28&project_id=9&date=${yesterday}`
    )
  )
  const start = Date.parse(`${yesterday}T00:00:00+08:00`) / 1000
  await waitFor(() =>
    expect(transport.get).toHaveBeenCalledWith(
      '/api/domestic/projects/9/usage',
      expect.objectContaining({
        params: expect.objectContaining({
          start_timestamp: start,
          end_timestamp: start + daySeconds,
          page_size: 20,
        }),
      })
    )
  )
})

test('a mismatched project URL does not request data from a different account', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  rememberConsoleProject(3, 28, 12)
  await openUsagePage('/portal/account', 'member')
  expect(
    await screen.findByText(
      'This project is unavailable in the current account.'
    )
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Choose a project' })
  ).toHaveAttribute('href', '/portal/account/projects?account_id=28')
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/projects/12/keys'
  )
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/projects/12/usage'
  )
})

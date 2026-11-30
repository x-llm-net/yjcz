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

vi.mock('../workspace-keys', () => ({ DomesticWorkspaceKeys: () => null }))
vi.mock('../workspace-usage', () => ({ DomesticWorkspaceUsage: () => null }))

async function openUsagePage(
  initialEntry = '/portal/account/usage?account_id=28&project_id=9&token_id=7'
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
    role: 'admin',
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
        projects: [
          { id: 9, name: 'Studio', is_default: false },
          { id: 11, name: 'Production', is_default: false },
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

test('project navigation keeps the selected enterprise project and scopes account links', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  const router = await openUsagePage()
  const keys = await screen.findByRole('link', { name: 'API Keys' })
  expect(keys).toHaveAttribute(
    'href',
    '/portal/account/keys?account_id=28&project_id=9'
  )
  fireEvent.click(keys)
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/portal/account/keys')
  )
  expect(screen.getByRole('link', { name: '用量分析' })).toHaveAttribute(
    'href',
    '/portal/account/usage?account_id=28&project_id=9'
  )
  expect(screen.getByRole('link', { name: '费用账单' })).toHaveAttribute(
    'href',
    '/portal/account/bills?account_id=28&project_id=9'
  )
  expect(screen.getByRole('link', { name: '成员' })).toHaveAttribute(
    'href',
    '/portal/account/members?account_id=28&project_id=9'
  )
  expect(screen.getByRole('link', { name: '项目管理' })).toHaveAttribute(
    'href',
    '/portal/account/projects?account_id=28&project_id=9'
  )
  expect(screen.getByRole('link', { name: '账户充值' })).toHaveAttribute(
    'href',
    '/portal/account/recharge?account_id=28&project_id=9'
  )
})

test('changing the header project updates account navigation links', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage()
  const header = within(await screen.findByRole('banner'))
  const project = header.getByRole('combobox', { name: 'Project' })
  await waitFor(() => expect(project).toHaveValue('9'))
  fireEvent.change(project, { target: { value: '11' } })
  await waitFor(() => expect(project).toHaveValue('11'))
  expect(
    screen.getByRole('link', { name: 'Basic Information' })
  ).toHaveAttribute(
    'href',
    '/portal/account/profile?account_id=28&project_id=11'
  )
})

test('changing the header account replaces the previous project with the new default', async () => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'operator', role: 1 })
  await openUsagePage('/portal/account/keys?account_id=28&project_id=9')
  const header = within(await screen.findByRole('banner'))
  const account = header.getByRole('combobox', { name: 'Workspaces' })
  await waitFor(() => expect(account).toHaveValue('28'))
  expect(header.getByRole('option', { name: 'Research account' })).toBeVisible()
  fireEvent.change(account, { target: { value: '5' } })
  await waitFor(() => expect(account).toHaveValue('5'))
  expect(header.getByRole('combobox', { name: 'Project' })).toHaveValue('12')
  expect(
    within(screen.getByRole('complementary')).getByText('Own account')
  ).toBeVisible()
})

test('guest navigation opens the unscoped account pages', async () => {
  await openUsagePage()
  expect(await screen.findByRole('link', { name: 'API Keys' })).toHaveAttribute(
    'href',
    '/portal/account/keys'
  )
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
    const keys = await screen.findByRole('link', { name: 'API Keys' })
    expect(keys).toHaveAttribute('href', target)
    fireEvent.click(keys)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/portal/account/keys')
    )
  }
)

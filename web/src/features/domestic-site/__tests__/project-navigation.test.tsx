import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useParams,
} from '@tanstack/react-router'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { DomesticPortalPage } from '../portal-shell'

vi.mock('../workspace-keys', () => ({ DomesticWorkspaceKeys: () => null }))
vi.mock('../workspace-usage', () => ({ DomesticWorkspaceUsage: () => null }))

async function openUsagePage(
  initialEntry = '/portal/account/usage?account_id=28&project_id=9&token_id=7'
) {
  const root = createRootRoute()
  const portal = createRoute({
    getParentRoute: () => root,
    path: '/portal/$',
    component: function ProjectPortalRoute() {
      const { _splat } = useParams({ strict: false })
      return <DomesticPortalPage path={_splat ?? ''} />
    },
  })
  const router = createRouter({
    routeTree: root.addChildren([portal]),
    history: createMemoryHistory({
      initialEntries: [initialEntry],
    }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
  return router
}

afterEach(() => useAuthStore.getState().auth.setUser(null))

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
    '/portal/account/bills?account_id=28'
  )
  expect(screen.getByRole('link', { name: '成员' })).toHaveAttribute(
    'href',
    '/portal/account/members?account_id=28'
  )
  expect(screen.getByRole('link', { name: '项目管理' })).toHaveAttribute(
    'href',
    '/portal/account/projects?account_id=28&project_id=9'
  )
  expect(screen.getByRole('link', { name: '账户充值' })).toHaveAttribute(
    'href',
    '/portal/account/recharge'
  )
})

test('guest navigation opens the unscoped account pages', async () => {
  await openUsagePage()
  expect(await screen.findByRole('link', { name: 'API Keys' })).toHaveAttribute(
    'href',
    '/portal/account/keys'
  )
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

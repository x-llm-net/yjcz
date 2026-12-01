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

import type { PricingValues } from '@/features/model-pricing/pricing'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { DomesticPortalLayout, DomesticPortalPage } from '../portal-shell'

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api: transport }))

const flash = 'deepseek-v4.1-flash-1017'
const pro = 'deepseek-v4-pro'

async function openPortal(path: string, role: number = ROLE.SUPER_ADMIN) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'operator', role })
  const savedPrices = new Map<string, PricingValues>()
  transport.post.mockImplementation(async (_url, payload) => ({
    data: { success: true, data: { effective: payload.pricing } },
  }))
  transport.patch.mockImplementation(async (_url, payload) => {
    for (const change of payload.changes) {
      savedPrices.set(change.model_name, change.pricing)
    }
    return { data: { success: true } }
  })
  transport.get.mockImplementation(
    async (url: string, config?: { params: URLSearchParams }) => {
      if (url === '/api/channel/test/31') {
        return {
          data: {
            success: false,
            error_code: 'model_price_error',
            message: 'Set the price in the old dashboard',
          },
        }
      }
      let data: unknown
      if (url === '/api/channel') {
        data = {
          total: 1,
          items: [
            {
              id: 31,
              name: 'TokenHub',
              type: 23,
              status: 2,
              models: `${flash},${pro}`,
            },
          ],
        }
      } else if (url === '/api/option/model_pricing') {
        const models = config?.params.getAll('model') ?? []
        data = {
          entries: models.map((model) => ({
            model_name: model,
            version: 'v1',
            configured: savedPrices.get(model) ?? {},
            effective: savedPrices.get(model) ?? {},
          })),
        }
      } else if (url === '/api/status') {
        data = {}
      } else {
        throw new Error(`Unexpected request: ${url}`)
      }
      return { data: { success: true, data } }
    }
  )

  const root = createRootRoute()
  const portal = createRoute({
    getParentRoute: () => root,
    path: '/portal/$',
    component: function PortalRoute() {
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
    history: createMemoryHistory({ initialEntries: [path] }),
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
}

afterEach(() => {
  useAuthStore.getState().auth.setUser(null)
  vi.clearAllMocks()
})

test('a super administrator can price models from a disabled channel in the portal', async () => {
  await openPortal('/portal/account/channels')
  const sidebar = screen.getByRole('navigation', {
    name: /Account management|账户管理/,
  })
  const pricing = within(sidebar).getByRole('link', {
    name: /Model Pricing|模型定价/i,
  })
  expect(pricing).toHaveAttribute('href', '/portal/account/model-pricing')
  fireEvent.click(pricing)

  const row = await screen.findByRole('row', { name: new RegExp(pro) })
  expect(within(row).getByText(/Unset price|未设置价格/)).toBeInTheDocument()
  fireEvent.click(within(row).getByRole('button', { name: /Edit|编辑/ }))
  const dialog = await screen.findByRole('dialog', { name: pro })
  const input = await within(dialog).findByRole('textbox', {
    name: /Input price|输入价格/,
  })
  fireEvent.change(input, { target: { value: '2' } })
  fireEvent.change(
    within(dialog).getByRole('textbox', { name: /Output price|输出价格/ }),
    { target: { value: '4' } }
  )
  fireEvent.click(
    within(dialog).getByRole('button', {
      name: /Save model prices|保存模型价格/,
    })
  )
  await waitFor(() =>
    expect(transport.patch).toHaveBeenCalledWith('/api/option/model_pricing', {
      changes: [
        expect.objectContaining({
          model_name: pro,
          expected_version: 'v1',
          pricing: expect.objectContaining({
            'billing_setting.billing_mode': 'tiered_expr',
            'billing_setting.billing_expr': expect.stringMatching(
              /p\s*\*\s*2.*c\s*\*\s*4/
            ),
          }),
        }),
      ],
    })
  )
})

test('a channel pricing error links to the affected model editor within the portal', async () => {
  await openPortal('/portal/account/channels')
  fireEvent.click(await screen.findByRole('button', { name: /^(Test|测试)$/ }))

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(flash)
  const pricing = within(alert).getByRole('link', {
    name: /Model Pricing|模型定价/i,
  })
  expect(pricing).toHaveAttribute(
    'href',
    `/portal/account/model-pricing?model=${flash}`
  )
  fireEvent.click(pricing)
  expect(await screen.findByRole('dialog', { name: flash })).toBeInTheDocument()
})

test('a regular user navigating directly to model pricing sees the access restriction', async () => {
  await openPortal('/portal/account/model-pricing', ROLE.USER)
  expect(
    await screen.findByRole('heading', {
      name: /Unauthorized, insufficient privileges|无权|权限不足/,
    })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: /Model Pricing|模型定价/i })
  ).not.toBeInTheDocument()
  expect(transport.get).not.toHaveBeenCalledWith(
    '/api/option/model_pricing',
    expect.anything()
  )
})

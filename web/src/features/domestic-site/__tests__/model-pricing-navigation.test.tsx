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
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import type { PricingValues } from '@/features/model-pricing/pricing'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { DomesticPortalLayout, DomesticPortalPage } from '../portal-shell'

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api: transport }))

const flash = 'deepseek-v4.1-flash-1017'
const pro = 'deepseek-v4-pro'
const chat = 'deepseek-chat'

async function openPortal(
  path: string,
  role: number = ROLE.SUPER_ADMIN,
  initialPrices: Record<string, PricingValues> = {}
) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'operator', role })
  const savedPrices = new Map(Object.entries(initialPrices))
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
              models: `${flash},${pro},${chat}`,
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
      } else if (url === '/api/domestic/workspace') {
        data = {
          account: { id: 1, name: 'Operator Workspace', kind: 'personal' },
          membership: { role: 'owner' },
          projects: [{ id: 2, name: 'default', is_default: true }],
        }
      } else if (url === '/api/domestic/workspaces') {
        data = []
      } else if (url === '/api/user/self') {
        data = { quota: 100 }
      } else if (url === '/api/status' || url === '/api/pricing') {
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
  useSystemConfigStore
    .getState()
    .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
  vi.clearAllMocks()
})

test('system pages use the account and project menus from the console header', async () => {
  await openPortal('/portal/account/model-pricing?account_id=42&project_id=99')
  const header = screen.getByRole('banner')
  const account = await within(header).findByRole('button', {
    name: /Operator Workspace/,
  })
  expect(
    within(header).getByRole('button', { name: /Default project|默认项目/ })
  ).toBeVisible()
  expect(
    within(header).queryByRole('button', { name: /Sign out|登出/i })
  ).not.toBeInTheDocument()
  fireEvent.click(account)
  expect(
    await screen.findByRole('button', { name: /Log out|退出登录|登出/i })
  ).toBeVisible()
  expect(transport.get).not.toHaveBeenCalledWith(
    '/api/domestic/workspaces/42',
    expect.anything()
  )
})

test('an unset model starts with blank prices and cannot be saved as an untouched free rate', async () => {
  await openPortal(`/portal/account/model-pricing?model=${flash}`)
  const dialog = await screen.findByRole('dialog', { name: flash })
  expect(
    await within(dialog).findByRole('textbox', {
      name: /Input price|输入价格/,
    })
  ).toHaveValue('')
  expect(
    within(dialog).getByRole('button', {
      name: /Save model prices|保存模型价格/,
    })
  ).toBeDisabled()
})

test('the portal editor shows amount fields in the same currency as the table and omits obsolete controls', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7.3,
    },
  })
  await openPortal(
    `/portal/account/model-pricing?model=${pro}`,
    ROLE.SUPER_ADMIN,
    {
      [pro]: {
        'billing_setting.billing_mode': 'tiered_expr',
        'billing_setting.billing_expr':
          'tier("base", p * 0.27 + c * 0.27 + cr * 0.0675)',
      },
    }
  )
  const dialog = await screen.findByRole('dialog', { name: pro })
  expect(
    await within(dialog).findByRole('textbox', {
      name: /Input price|输入价格/,
    })
  ).toHaveValue('1.971')
  const cacheSettings = within(dialog).getByRole('button', {
    name: /Cache billing method|缓存计费方式/,
  })
  expect(cacheSettings).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(cacheSettings)
  expect(cacheSettings).toHaveAttribute('aria-expanded', 'true')
  expect(within(dialog).queryByRole('tablist')).not.toBeInTheDocument()
  expect(
    within(dialog).queryByRole('button', {
      name: /Restore default pricing|恢复默认价格/,
    })
  ).not.toBeInTheDocument()
  expect(
    within(dialog).queryByRole('region', { name: /Current Billing|当前计费/ })
  ).not.toBeInTheDocument()
  fireEvent.change(
    within(dialog).getByRole('textbox', {
      name: /Input price|输入价格/,
    }),
    { target: { value: '7.3' } }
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
          pricing: expect.objectContaining({
            'billing_setting.billing_expr':
              'tier("base", p * 1 + c * 0.27 + cr * 0.0675)',
          }),
        }),
      ],
    })
  )
})

test('editing a model with legacy token rates opens directly on the prefilled prices', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7.3,
    },
  })
  const prices = { ModelRatio: 0.135, CompletionRatio: 1, CacheRatio: 0.25 }
  transport.post.mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        expression: 'tier("standard", p * 0.27 + c * 0.27 + cr * 0.0675)',
        effective: prices,
      },
    },
  })
  await openPortal('/portal/account/model-pricing', ROLE.SUPER_ADMIN, {
    [chat]: prices,
  })
  const row = await screen.findByRole('row', { name: new RegExp(chat) })
  fireEvent.click(within(row).getByRole('button', { name: /Edit|编辑/ }))
  const dialog = await screen.findByRole('dialog', { name: chat })
  expect(
    await within(dialog).findByRole('textbox', {
      name: /Input price|输入价格/,
    })
  ).toHaveValue('1.971')
  expect(
    within(dialog).getByRole('textbox', { name: /Output price|输出价格/ })
  ).toHaveValue('1.971')
  expect(
    within(dialog).getByRole('textbox', {
      name: /Cache read price|缓存读取单价/,
    })
  ).toHaveValue('0.49275')
  expect(within(dialog).queryByRole('tablist')).not.toBeInTheDocument()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(transport.post).toHaveBeenCalledWith(
    '/api/option/model_pricing/convert',
    {
      model_name: chat,
      pricing: prices,
    }
  )
  expect(transport.patch).not.toHaveBeenCalled()
  fireEvent.click(
    within(dialog).getByRole('button', {
      name: /Save model prices|保存模型价格/,
    })
  )
  await waitFor(() =>
    expect(transport.patch).toHaveBeenCalledWith('/api/option/model_pricing', {
      changes: [
        expect.objectContaining({
          model_name: chat,
          expected_version: 'v1',
          pricing: {
            ...prices,
            'billing_setting.billing_mode': 'tiered_expr',
            'billing_setting.billing_expr':
              'tier("standard", p * 0.27 + c * 0.27 + cr * 0.0675)',
          },
        }),
      ],
    })
  )
})

test('a failed price draft can be retried to open an existing fixed rate', async () => {
  transport.post
    .mockRejectedValueOnce(new Error('Could not read the stored price'))
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          expression: 'tier("base", fixed(0.01))',
          effective: { ModelPrice: 0.01 },
        },
      },
    })
  await openPortal(
    `/portal/account/model-pricing?model=${pro}`,
    ROLE.SUPER_ADMIN,
    {
      [pro]: { ModelPrice: 0.01 },
    }
  )
  const dialog = await screen.findByRole('dialog', { name: pro })
  fireEvent.click(
    await within(dialog).findByRole('button', { name: /Retry|重试/i })
  )
  expect(
    await within(dialog).findByRole('textbox', {
      name: /Price per request|每次请求价格|按次价格/,
    })
  ).toHaveValue('0.01')
  expect(transport.patch).not.toHaveBeenCalled()
})

test('an unsupported legacy rate can be configured manually after explaining why', async () => {
  const unsupported = 'Video pricing must be converted manually.'
  transport.post.mockResolvedValueOnce({
    data: { success: true, data: { unsupported_reason: unsupported } },
  })
  await openPortal(
    `/portal/account/model-pricing?model=${pro}`,
    ROLE.SUPER_ADMIN,
    {
      [pro]: { ModelPrice: 0.01 },
    }
  )
  const dialog = await screen.findByRole('dialog', { name: pro })
  expect(await within(dialog).findByText(unsupported)).toBeVisible()
  fireEvent.click(
    within(dialog).getByRole('button', {
      name: /Enter prices manually|手动填写价格/,
    })
  )
  expect(
    await within(dialog).findByRole('textbox', {
      name: /Input price|输入价格/,
    })
  ).toHaveValue('')
  expect(
    within(dialog).getByRole('button', {
      name: /Save model prices|保存模型价格/,
    })
  ).toBeDisabled()
  expect(transport.patch).not.toHaveBeenCalled()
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

test('the domestic channel editor exposes supplier presets and both custom options', async () => {
  await openPortal('/portal/account/channels')
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: /Create Channel|创建渠道/ })
  )
  const editor = within(await screen.findByRole('dialog'))
  await user.click(editor.getByRole('combobox', { name: /Provider|提供商/ }))
  const providers = within(await screen.findByRole('listbox'))
  expect(providers.getAllByRole('option')).toHaveLength(14)
  expect(providers.getByRole('option', { name: 'DeepSeek' })).toBeVisible()
  expect(
    providers.getByRole('option', { name: /Compatible Gateway|兼容网关/ })
  ).toBeVisible()
  await user.click(
    providers.getByRole('option', { name: /Advanced Custom|高级自定义/ })
  )
  expect(
    editor.getByRole('button', { name: /Configure routes|配置路由/i })
  ).toBeVisible()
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

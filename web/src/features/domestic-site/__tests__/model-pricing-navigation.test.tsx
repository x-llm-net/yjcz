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
  put: vi.fn(),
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

test('the domestic channel editor exposes supplier presets and custom connection', async () => {
  await openPortal('/portal/account/channels')
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: /Create Channel|创建渠道/ })
  )
  const editor = within(await screen.findByRole('dialog'))
  await user.click(editor.getByRole('combobox', { name: /Provider|提供商/ }))
  const providers = within(await screen.findByRole('listbox'))
  expect(providers.getAllByRole('option')).toHaveLength(13)
  expect(providers.getByRole('option', { name: 'DeepSeek' })).toBeVisible()
  expect(
    providers.queryByRole('option', { name: /Compatible Gateway|兼容网关/ })
  ).not.toBeInTheDocument()
  await user.click(
    providers.getByRole('option', { name: /Custom connection|自定义连接/ })
  )
  await user.type(
    editor.getByRole('textbox', { name: /Base URL|API 地址/ }),
    'https://upstream.example.com/compatible-mode/v1'
  )
  expect(
    editor.getByRole('checkbox', { name: /^Chat Completions/ })
  ).toBeChecked()
  expect(
    editor.getByText(
      'https://upstream.example.com/compatible-mode/v1/chat/completions'
    )
  ).toBeVisible()
  await user.click(editor.getByRole('checkbox', { name: /^Responses/ }))
  expect(
    editor.getByText(
      'https://upstream.example.com/compatible-mode/v1/responses'
    )
  ).toBeVisible()
  const fetchModels = editor.getByRole('button', {
    name: /Fetch Models|获取模型/,
  })
  expect(fetchModels).toBeDisabled()
  await user.type(editor.getByLabelText('API Key'), 'fixture-key')
  transport.post.mockResolvedValueOnce({
    data: { success: true, data: [chat] },
  })
  await user.click(fetchModels)
  const [url, payload] = transport.post.mock.calls[0]
  expect(url).toBe('/api/channel/fetch_models')
  expect(payload.base_url).toBe(
    'https://upstream.example.com/compatible-mode/v1'
  )
  expect(JSON.parse(payload.advanced_custom).advanced_routes).toContainEqual(
    expect.objectContaining({
      incoming_path: '/v1/models',
      upstream_path: '/models',
      auth: {
        type: 'header',
        name: 'Authorization',
        value: 'Bearer {api_key}',
      },
    })
  )
  expect(await editor.findByText(chat)).toBeVisible()
  await user.click(editor.getByText(/^(Advanced Settings|高级设置)$/))
  await user.click(
    editor.getByRole('button', {
      name: /Advanced forwarding rules|高级转发规则/i,
    })
  )
  const routes = within(
    await screen.findByRole('dialog', {
      name: /Advanced Custom Routes|高级自定义路由/,
    })
  )
  expect(routes.queryByRole('tab', { name: /Full JSON|完整 JSON/ })).toBeNull()
  fireEvent.click(routes.getByRole('button', { name: /OpenAI Chat/ }))
  expect(await routes.findByText(/^(Default route|默认路由)$/)).toBeVisible()
  await user.click(
    routes.getByRole('button', { name: /Advanced Settings|高级设置/ })
  )
  expect(routes.getByRole('tab', { name: /Full JSON|完整 JSON/ })).toBeVisible()
})

test('creating a custom connection opens the saved channel connection test', async () => {
  await openPortal('/portal/account/channels')
  const get = transport.get.getMockImplementation()
  transport.get.mockImplementation(async (url, config) => {
    if (url === '/api/channel/47') {
      return {
        data: {
          success: true,
          data: {
            id: 47,
            name: 'Local custom connection',
            type: 58,
            status: 2,
            models: chat,
          },
        },
      }
    }
    return get?.(url, config)
  })
  transport.post.mockResolvedValueOnce({
    data: { success: true, data: { ids: [47] } },
  })
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: /Create Channel|创建渠道/ })
  )
  const editor = within(await screen.findByRole('dialog'))
  await user.click(editor.getByRole('combobox', { name: /Provider|提供商/ }))
  await user.click(
    await screen.findByRole('option', { name: /Custom connection|自定义连接/ })
  )
  await user.type(
    editor.getByRole('textbox', { name: /Channel Name|渠道名称/ }),
    'Local custom connection'
  )
  await user.type(
    editor.getByRole('textbox', { name: /Base URL|API 地址/ }),
    'https://upstream.example.com'
  )
  await user.type(editor.getByLabelText('API Key'), 'fixture-key')
  await user.type(
    editor.getByRole('textbox', { name: /^(Models|模型)$/ }),
    chat
  )
  await user.click(
    editor.getByRole('button', { name: /Create and test|创建并测试/ })
  )
  expect(
    await screen.findByRole('dialog', { name: /Local custom connection/ })
  ).toBeVisible()
  expect(transport.post.mock.calls[0]?.slice(0, 2)).toEqual([
    '/api/channel',
    {
      mode: 'single',
      channel: expect.objectContaining({ type: 58, status: 2, models: chat }),
    },
  ])
})

test('model routing closes after saving and lists the configured route when reopened', async () => {
  await openPortal('/portal/account/channels')
  const get = transport.get.getMockImplementation()
  const endpoint = '/api/domestic/admin/model-routing'
  let rule = { model: chat, primary_id: 0, backup_ids: [] as number[] }
  transport.get.mockImplementation(async (url, config) => {
    if (url === endpoint) {
      return {
        data: {
          success: true,
          data: [
            {
              ...rule,
              channels: [
                { id: 31, name: 'Primary fixture' },
                { id: 32, name: 'Backup fixture' },
                { id: 33, name: 'Second backup' },
              ],
            },
            {
              model: pro,
              primary_id: 0,
              backup_ids: [],
              channels: [{ id: 31, name: 'Primary fixture' }],
            },
          ],
        },
      }
    }
    return get?.(url, config)
  })
  transport.put.mockImplementation(async (_url, payload) => {
    rule = payload
    return { data: { success: true, data: rule } }
  })
  const user = userEvent.setup()
  const routingButton = await screen.findByRole('button', {
    name: /Model routing|模型路由/,
  })
  await user.click(routingButton)
  const dialog = within(await screen.findByRole('dialog'))
  await user.click(
    await dialog.findByRole('combobox', { name: /^(Model|模型)$/ })
  )
  await user.click(await screen.findByRole('option', { name: chat }))
  await user.click(
    dialog.getByRole('combobox', { name: /Preferred channel|优先/ })
  )
  await user.click(
    await screen.findByRole('option', { name: 'Primary fixture' })
  )
  await user.click(
    dialog.getByRole('button', { name: /Add backup channel|添加备用渠道/ })
  )
  expect(screen.queryByRole('menuitem', { name: 'Primary fixture' })).toBeNull()
  await user.click(
    await screen.findByRole('menuitem', { name: 'Backup fixture' })
  )
  await user.click(
    dialog.getByRole('button', { name: /Add backup channel|添加备用渠道/ })
  )
  await user.click(
    await screen.findByRole('menuitem', { name: 'Second backup' })
  )
  expect(
    dialog.getByRole('button', { name: /Add backup channel|添加备用渠道/ })
  ).toBeDisabled()
  expect(
    dialog.getByText(/Enable another channel|暂无可添加的备用渠道/)
  ).toBeVisible()

  await user.click(
    dialog.getByRole('button', {
      name: /Move Second backup up|下移|上移 Second backup/,
    })
  )
  await user.click(
    dialog.getByRole('button', { name: /Save changes|保存更改/ })
  )
  await waitFor(() =>
    expect(transport.put).toHaveBeenCalledWith(endpoint, {
      model: chat,
      primary_id: 31,
      backup_ids: [33, 32],
    })
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

  await user.click(routingButton)
  const overview = within(await screen.findByRole('dialog'))
  const savedRoutes = within(
    await overview.findByRole('region', {
      name: /Configured model routes|已配置路由/,
    })
  )
  const table = within(savedRoutes.getByRole('table'))
  expect(
    table.getByRole('columnheader', { name: /Backup channels|备用渠道/ })
  ).toBeVisible()
  expect(table.queryByText(pro)).toBeNull()
  const row = within(table.getByRole('row', { name: new RegExp(chat) }))
  expect(row.getByRole('cell', { name: 'Primary fixture' })).toBeVisible()
  expect(
    row.getByRole('cell', { name: 'Second backup → Backup fixture' })
  ).toBeVisible()
  const search = savedRoutes.getByRole('textbox', {
    name: /Search models|搜索模型/,
  })
  await user.type(search, 'v4')
  expect(table.queryByText(chat)).toBeNull()
  expect(table.getByText(/No matching models|没有匹配的模型/)).toBeVisible()
  await user.clear(search)
  await user.type(search, 'CHAT')
  await user.click(table.getByRole('button', { name: new RegExp(chat) }))
  await user.click(
    await overview.findByRole('button', {
      name: /Restore default routing|恢复默认路由/,
    })
  )
  await waitFor(() =>
    expect(transport.put).toHaveBeenLastCalledWith(endpoint, {
      model: chat,
      primary_id: 0,
      backup_ids: [],
    })
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await user.click(routingButton)
  expect(
    await screen.findByText(/No model routes configured|暂无已配置的路由/)
  ).toBeVisible()
})

test('a channel pricing error links to the affected model editor within the portal', async () => {
  await openPortal('/portal/account/channels')
  fireEvent.click(await screen.findByRole('button', { name: /^(Test|测试)$/ }))

  const dialog = within(await screen.findByRole('dialog', { name: /TokenHub/ }))
  expect(
    transport.get.mock.calls.some(([url]) => url === '/api/channel/test/31')
  ).toBe(false)
  const row = dialog.getByRole('row', { name: new RegExp(flash) })
  fireEvent.click(
    within(row).getByRole('button', { name: /Test Connection|测试连接/ })
  )
  const pricing = await within(row).findByRole('button', {
    name: /Model Pricing|模型定价/,
  })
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

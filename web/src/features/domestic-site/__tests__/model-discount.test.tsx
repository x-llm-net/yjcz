import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { DomesticPublicPages } from '../public-pages'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ api: { get } }))
vi.mock('@/lib/lobe-icon', () => ({ getLobeIcon: () => null }))
vi.mock('../public-guide', () => ({ PublicGuide: () => null }))
afterEach(() => {
  useAuthStore.getState().auth.setUser(null)
  vi.clearAllMocks()
})
test('the public catalog stays public while the discount follows the signed-in workspace and disappears on logout', async () => {
  const catalog = [
    {
      model_name: 'deepseek-chat',
      family: 'deepseek',
      quota_type: 0,
      pricing_available: true,
      model_ratio: 1,
      completion_ratio: 2,
      audience_promotions: [
        {
          title: 'Enterprise pricing',
          description: '',
          audience: 'enterprise',
          basis_points: 7000,
          ends_at: Math.floor(Date.now() / 1000) + 3600,
        },
      ],
    },
  ]
  const success = (data: unknown) => ({ data: { data, success: true } })
  get.mockImplementation(async (path: string) => {
    if (path === '/api/domestic/catalog') return success(catalog)
    if (path === '/api/domestic/workspaces') {
      return success([
        { id: 5, role: 'owner', kind: 'personal' },
        { id: 27, role: 'member', kind: 'enterprise', company_name: 'Example' },
      ])
    }
    if (path === '/api/domestic/workspace') {
      return success({
        account: { id: 5, kind: 'personal' },
        membership: { role: 'owner' },
        projects: [],
      })
    }
    if (path === '/api/domestic/workspaces/27') {
      return success({
        account: { id: 27, kind: 'enterprise' },
        membership: { role: 'member' },
        projects: [],
      })
    }
    if (path.endsWith('/model-discount')) {
      const account = Number(path.split('/')[4])
      return success({
        account_id: account,
        model_name: 'deepseek-chat',
        basis_points: account === 5 ? 8250 : 7000,
      })
    }
    throw new Error('Unexpected request')
  })
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={cache}>
      <DomesticPublicPages view='model' modelId='deepseek-chat' />
    </QueryClientProvider>
  )
  expect(
    await screen.findByRole('heading', { name: 'deepseek-chat' })
  ).toBeInTheDocument()
  expect(get.mock.calls.map(([path]) => path)).toEqual([
    '/api/domestic/catalog',
  ])
  act(() =>
    useAuthStore.getState().auth.setUser({ id: 6, role: 1, username: 'user' })
  )
  const pricing = within(screen.getByRole('region', { name: '模型价格' }))
  expect(await pricing.findByText('Account price')).toBeVisible()
  expect(pricing.getByText('$1.65')).toBeVisible()
  fireEvent.change(
    await screen.findByRole('combobox', { name: 'Workspaces' }),
    { target: { value: '27' } }
  )
  expect(await pricing.findByText('Activity price')).toBeVisible()
  expect(pricing.getByText('$1.4')).toBeVisible()
  expect(pricing.queryByText('$1.65')).not.toBeInTheDocument()
  expect(cache.getQueryData(['domestic-public-catalog'])).toEqual(catalog)
  act(() => useAuthStore.getState().auth.setUser(null))
  expect(pricing.getByText('Regular price')).toBeVisible()
  expect(pricing.getByText('$2')).toBeVisible()
  expect(pricing.queryByText('$1.4')).not.toBeInTheDocument()
})

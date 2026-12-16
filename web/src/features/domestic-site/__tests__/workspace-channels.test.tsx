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
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import DomesticChannels from '../workspace-channels'

const transport = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: transport }))

async function showChannels() {
  const root = createRootRoute()
  const channels = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => <DomesticChannels userId={1} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([channels]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()

  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  vi.resetAllMocks()
})

test('channel models stay compact until the user expands the model list', async () => {
  transport.get.mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 1,
            name: 'Tencent TokenHub',
            type: 23,
            status: 2,
            base_url: 'https://tokenhub-intl.tencentmaas.com',
            models: 'deepseek-v4.1-flash-1017,deepseek-v4-pro-0813,glm-5.4',
          },
        ],
        total: 1,
      },
    },
  })

  await showChannels()

  const row = await screen.findByRole('row', { name: /Tencent TokenHub/ })
  expect(
    within(row).getByText('deepseek-v4.1-flash-1017, deepseek-v4-pro-0813')
  ).toBeVisible()
  expect(within(row).getByText('+1')).toBeVisible()
  expect(within(row).getByText('glm-5.4')).not.toBeVisible()

  fireEvent.click(within(row).getByText('+1'))

  expect(within(row).getByText('glm-5.4')).toBeVisible()
})

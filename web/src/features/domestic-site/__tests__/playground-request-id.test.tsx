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
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { DomesticPlaygroundPage } from '../playground-page'
import { normalizeRequestId } from '../request-id'

afterEach(() => vi.unstubAllGlobals())

function openLivePlayground() {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-chat',
        family: 'deepseek',
        supported_endpoint_types: ['openai'],
      },
    ]
  )
  render(
    <QueryClientProvider client={client}>
      <DomesticPlaygroundPage initialModelId='deepseek-chat' />
    </QueryClientProvider>
  )
  fireEvent.change(screen.getByRole('combobox', { name: 'Connection mode' }), {
    target: { value: 'live' },
  })
  fireEvent.change(screen.getByLabelText('API 密钥'), {
    target: { value: 'sk-private-key' },
  })
}

function send(prompt: string) {
  fireEvent.change(screen.getByRole('textbox', { name: '你的消息' }), {
    target: { value: prompt },
  })
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
}

test('a live answer exposes and copies only its gateway request ID', async () => {
  const user = userEvent.setup()
  const requestId = 'req+A/B?item=2&Part=XYZ'
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        {
          id: 'upstream-completion',
          choices: [{ message: { content: 'First answer' } }],
        },
        { headers: { 'X-Oneapi-Request-Id': requestId } }
      )
    )
    .mockResolvedValueOnce(
      Response.json({
        id: 'another-upstream-completion',
        choices: [{ message: { content: 'Second answer' } }],
      })
    )
  vi.stubGlobal('fetch', fetcher)
  openLivePlayground()

  send('private prompt')
  const link = await screen.findByRole('link', { name: 'View usage' })
  const firstAnswer = screen.getByText('First answer').closest('article')
  expect(firstAnswer).toContainElement(link)
  expect(screen.getByText(requestId)).toBeVisible()
  expect(link).toHaveAttribute(
    'href',
    '/portal/account/usage?request_id=req%2BA%2FB%3Fitem%3D2%26Part%3DXYZ'
  )
  await user.click(screen.getByRole('button', { name: 'Copy to clipboard' }))
  expect(await navigator.clipboard.readText()).toBe(requestId)

  send('next question')
  expect(await screen.findByText('Second answer')).toBeVisible()
  expect(screen.getAllByRole('link', { name: 'View usage' })).toEqual([link])
  expect(JSON.parse(fetcher.mock.calls[1][1].body).messages).toEqual([
    { role: 'user', content: 'private prompt' },
    { role: 'assistant', content: 'First answer' },
    { role: 'user', content: 'next question' },
  ])
})

test('a response with no displayable answer does not offer the header ID for usage', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { choices: [{ message: { content: ' ' } }] },
          { headers: { 'X-Oneapi-Request-Id': 'empty-answer' } }
        )
      )
  )
  openLivePlayground()

  send('Question')
  expect(await screen.findByText('API 未返回可显示的文本回复。')).toBeVisible()
  expect(
    screen.queryByRole('link', { name: 'View usage' })
  ).not.toBeInTheDocument()
})

test.each([
  [' \t', undefined],
  ['a\0b', undefined],
  ['é'.repeat(33), undefined],
  ['é'.repeat(32), 'é'.repeat(32)],
  [' ID+Case ', 'ID+Case'],
])(
  'normalizes gateway identifiers at the UTF-8 and content boundaries',
  (value, expected) => {
    expect(normalizeRequestId(value)).toBe(expected)
  }
)

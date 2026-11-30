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
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { DomesticPlaygroundPage } from '../playground-page'
import { normalizeRequestId } from '../request-id'

afterEach(() => vi.unstubAllGlobals())

function openLivePlayground(endpoints: string[]) {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-chat',
        family: 'deepseek',
        supported_endpoint_types: endpoints,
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

test('a direct playground URL cannot submit a request for an unpriced model', () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-chat',
        family: 'deepseek',
        supported_endpoint_types: ['openai'],
        pricing_available: false,
      },
      {
        model_name: 'qwen-chat',
        family: 'qwen',
        supported_endpoint_types: ['openai'],
        pricing_available: true,
      },
    ]
  )
  render(
    <QueryClientProvider client={client}>
      <DomesticPlaygroundPage initialModelId='deepseek-chat' />
    </QueryClientProvider>
  )
  expect(screen.getByText('Pricing unavailable')).toBeVisible()
  const model = screen.getByRole('combobox', { name: '模型' })
  expect(
    within(model).queryByRole('option', { name: 'deepseek-chat' })
  ).toBeNull()
  expect(within(model).getByRole('option', { name: 'qwen-chat' })).toBeVisible()
  fireEvent.change(screen.getByRole('combobox', { name: 'Connection mode' }), {
    target: { value: 'live' },
  })
  fireEvent.change(screen.getByLabelText('API 密钥'), {
    target: { value: 'sk-fixture' },
  })
  send('Prompt')
  expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
  expect(fetcher).not.toHaveBeenCalled()
})

test('a dual-protocol model uses Chat Completions and copies only the gateway request ID', async () => {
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
  openLivePlayground(['openai', 'openai-response'])

  send('private prompt')
  const link = await screen.findByRole('link', { name: 'View usage' })
  const firstAnswer = screen.getByText('First answer').closest('article')
  expect(firstAnswer).toContainElement(link)
  expect(firstAnswer).toContainElement(screen.getByText('AI-generated'))
  expect(
    screen.getByText('private prompt').closest('article')
  ).not.toContainElement(screen.getByText('AI-generated'))
  expect(screen.getByText(requestId)).toBeVisible()
  expect(link).toHaveAttribute(
    'href',
    '/portal/account/usage?request_id=req%2BA%2FB%3Fitem%3D2%26Part%3DXYZ&locate_receipt=1'
  )
  await user.click(screen.getByRole('button', { name: 'Copy to clipboard' }))
  expect(await navigator.clipboard.readText()).toBe(requestId)

  send('next question')
  expect(await screen.findByText('Second answer')).toBeVisible()
  expect(screen.getAllByRole('link', { name: 'View usage' })).toEqual([link])
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/v1/chat/completions',
    '/v1/chat/completions',
  ])
  expect(JSON.parse(fetcher.mock.calls[1][1].body).messages).toEqual([
    { role: 'user', content: 'private prompt' },
    { role: 'assistant', content: 'First answer' },
    { role: 'user', content: 'next question' },
  ])
})

test('a Responses-only model keeps text history and links to the gateway usage record', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        {
          id: 'upstream-response',
          output: [
            {
              type: 'reasoning',
              summary: [{ type: 'summary_text', text: 'Private reasoning' }],
            },
            {
              type: 'message',
              role: 'assistant',
              content: [
                { type: 'output_text', text: 'First ' },
                { type: 'refusal', refusal: 'Not displayable as text' },
                { type: 'output_text', text: 'answer' },
              ],
            },
          ],
        },
        { headers: { 'X-Oneapi-Request-Id': 'responses/id+1' } }
      )
    )
    .mockResolvedValueOnce(
      Response.json({
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Second answer' }],
          },
        ],
      })
    )
  vi.stubGlobal('fetch', fetcher)
  openLivePlayground(['openai-response'])

  expect(screen.getByText('/v1/responses')).toBeVisible()
  send('First question')
  const firstAnswer = await screen.findByText('First answer')
  const usage = screen.getByRole('link', { name: 'View usage' })
  expect(firstAnswer.closest('article')).toContainElement(usage)
  expect(firstAnswer.closest('article')).toContainElement(
    screen.getByText('AI-generated')
  )
  expect(usage).toHaveAttribute(
    'href',
    '/portal/account/usage?request_id=responses%2Fid%2B1&locate_receipt=1'
  )
  expect(screen.queryByText('Private reasoning')).not.toBeInTheDocument()
  expect(screen.queryByText('Not displayable as text')).not.toBeInTheDocument()
  expect(fetcher.mock.calls[0][0]).toBe('/v1/responses')
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    model: 'deepseek-chat',
    input: [{ role: 'user', content: 'First question' }],
    stream: false,
  })

  send('Next question')
  expect(await screen.findByText('Second answer')).toBeVisible()
  expect(fetcher.mock.calls[1][0]).toBe('/v1/responses')
  expect(JSON.parse(fetcher.mock.calls[1][1].body).input).toEqual([
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: 'First answer' },
    { role: 'user', content: 'Next question' },
  ])
})

test.each([
  {
    protocol: 'openai',
    data: { choices: [{ message: { content: ' ' } }] },
  },
  {
    protocol: 'openai-response',
    data: { output: [{ type: 'function_call', name: 'lookup' }] },
  },
])(
  'a $protocol reply without displayable text does not offer the request ID for usage',
  async ({ protocol, data }) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json(data, {
          headers: { 'X-Oneapi-Request-Id': 'empty-answer' },
        })
      )
    )
    openLivePlayground([protocol])

    send('Question')
    expect(
      await screen.findByText('API 未返回可显示的文本回复。')
    ).toBeVisible()
    expect(
      screen.queryByRole('link', { name: 'View usage' })
    ).not.toBeInTheDocument()
    expect(screen.queryByText('AI-generated')).not.toBeInTheDocument()
  }
)

test('pending and failed requests do not display an AI-generated label', async () => {
  let finishRequest: (response: Response) => void = () => {}
  const pending = new Promise<Response>((resolve) => {
    finishRequest = resolve
  })
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(pending))
  openLivePlayground(['openai'])

  send('Question')
  expect(screen.getByRole('status')).toHaveTextContent('等待模型回复')
  expect(screen.queryByText('AI-generated')).not.toBeInTheDocument()

  finishRequest(Response.json({}, { status: 500 }))
  expect(await screen.findByText(/请求失败（HTTP 500）/)).toBeVisible()
  expect(screen.queryByText('AI-generated')).not.toBeInTheDocument()
})

test('the local demo reply is explicitly identified as a simulation', () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  openLivePlayground(['openai'])
  fireEvent.change(screen.getByRole('combobox', { name: 'Connection mode' }), {
    target: { value: 'demo' },
  })

  send('Question')
  const log = within(screen.getByRole('log'))
  expect(log.getByText(/本地演示回复/)).toBeVisible()
  expect(log.queryByText('AI-generated')).not.toBeInTheDocument()
  expect(fetcher).not.toHaveBeenCalled()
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

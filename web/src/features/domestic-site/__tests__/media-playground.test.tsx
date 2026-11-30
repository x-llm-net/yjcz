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
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { MediaPlayground } from '../media-playground'
import { publicPreview } from '../public-models'

afterEach(() => vi.unstubAllGlobals())
test('Seedream requests inlined images and prefers the image bytes to a CDN URL', async () => {
  const fetcher = vi.fn().mockResolvedValue(
    Response.json(
      {
        id: 'upstream-image',
        data: [
          { url: 'https://upstream.example/a', b64_json: 'iVBORw0KGgoAAA==' },
        ],
      },
      { headers: { 'X-Oneapi-Request-Id': 'image-request+1' } }
    )
  )
  vi.stubGlobal('fetch', fetcher)
  render(
    <MediaPlayground
      kind='image'
      model={{ ...publicPreview[0], id: 'doubao-seedream-5-0-pro-260628' }}
      apiKey='test-key'
      liveReady
    />
  )
  fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), {
    target: { value: 'Lake' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
  expect(await screen.findByRole('img')).toHaveAttribute(
    'src',
    'data:image/png;base64,iVBORw0KGgoAAA=='
  )
  const imageResult = screen.getByRole('figure')
  expect(within(imageResult).getByText('AI-generated')).toBeVisible()
  expect(within(imageResult).getByRole('img')).toBeVisible()
  expect(screen.getByRole('link', { name: 'View usage' })).toHaveAttribute(
    'href',
    '/portal/account/usage?request_id=image-request%2B1&locate_receipt=1'
  )
  const [url, opts] = fetcher.mock.calls[0]
  expect(url).toBe('/v1/images/generations')
  expect(opts.mode).toBe('same-origin')
  expect(opts.redirect).toBe('error')
  expect(opts.headers.get('Authorization')).toBe('Bearer test-key')
  expect(JSON.parse(opts.body)).toEqual({
    model: 'doubao-seedream-5-0-pro-260628',
    prompt: 'Lake',
    size: '2K',
    response_format: 'b64_json',
    watermark: true,
  })
})

test('a rejected image result does not expose the gateway response ID', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { data: [{ url: 'javascript:invalid' }] },
          { headers: { 'X-Oneapi-Request-Id': 'bad-image' } }
        )
      )
  )
  render(
    <MediaPlayground
      kind='image'
      model={{ ...publicPreview[0], id: 'doubao-seedream-5-0-pro-260628' }}
      apiKey='test-key'
      liveReady
    />
  )
  fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), {
    target: { value: 'Lake' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByText('AI-generated')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: 'View usage' })
  ).not.toBeInTheDocument()
})

test('resuming an interrupted H3 task downloads the original video without submitting another POST', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        { id: 'task_original+Case', status: 'queued' },
        { headers: { 'X-Oneapi-Request-Id': 'video-request' } }
      )
    )
    .mockResolvedValueOnce(
      new Response('temporarily unavailable', { status: 503 })
    )
    .mockResolvedValueOnce(
      Response.json({ id: 'task_original+Case', status: 'completed' })
    )
    .mockResolvedValueOnce(
      new Response('mp4', { headers: { 'Content-Type': 'video/mp4' } })
    )
  vi.stubGlobal('fetch', fetcher)
  const url = URL
  class MediaURL extends url {
    static createObjectURL = vi.fn(() => 'blob:test-playback')
    static revokeObjectURL = vi.fn()
  }
  vi.stubGlobal('URL', MediaURL)
  const { unmount, rerender } = render(
    <MediaPlayground
      kind='video'
      model={{ ...publicPreview[0], id: 'MiniMax-H3' }}
      apiKey='test-key'
      liveReady
    />
  )
  fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), {
    target: { value: 'River' },
  })
  const duration = screen.getByRole('spinbutton', {
    name: 'Duration (seconds)',
  })
  fireEvent.change(duration, { target: { value: '16' } })
  expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled()
  fireEvent.change(duration, { target: { value: '8' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Video resolution' }), {
    target: { value: '2K' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
  await screen.findByRole('button', { name: 'Resume video lookup' })
  expect(screen.getByText('task_original+Case')).toBeVisible()
  expect(screen.getByRole('link', { name: 'View usage' })).toHaveAttribute(
    'href',
    '/portal/account/usage?task_id=task_original%2BCase&locate_receipt=1'
  )
  rerender(
    <MediaPlayground
      kind='video'
      model={{ ...publicPreview[0], id: 'MiniMax-H3' }}
      apiKey='changed-key'
      liveReady
    />
  )
  fireEvent.click(
    await screen.findByRole('button', { name: 'Resume video lookup' })
  )
  await waitFor(() =>
    expect(screen.getByLabelText('Video')).toHaveAttribute(
      'src',
      'blob:test-playback'
    )
  )
  const videoResult = screen.getByRole('figure')
  expect(within(videoResult).getByText('AI-generated')).toBeVisible()
  expect(within(videoResult).getByLabelText('Video')).toBeVisible()
  expect(fetcher.mock.calls.map(([url, { method }]) => [method, url])).toEqual([
    ['POST', '/v1/videos'],
    ['GET', '/v1/videos/task_original%2BCase'],
    ['GET', '/v1/videos/task_original%2BCase'],
    ['GET', '/v1/videos/task_original%2BCase/content'],
  ])
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({
    size: '2K',
    seconds: 8,
    metadata: { aigc_watermark: true },
  })
  for (const [, init] of fetcher.mock.calls) {
    expect(init.headers.get('Authorization')).toBe('Bearer test-key')
  }
  unmount()
  expect(MediaURL.revokeObjectURL).toHaveBeenCalledWith('blob:test-playback')
})

test('a fresh video page looks up a copied task with the project key without generating again', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ status: 'completed' }))
    .mockResolvedValueOnce(
      new Response('mp4', { headers: { 'Content-Type': 'video/mp4' } })
    )
  vi.stubGlobal('fetch', fetcher)
  class MediaURL extends URL {
    static createObjectURL = vi.fn(() => 'blob:looked-up-video')
    static revokeObjectURL = vi.fn()
  }
  vi.stubGlobal('URL', MediaURL)
  const model = { ...publicPreview[0], id: 'MiniMax-H3' }
  const { rerender } = render(
    <MediaPlayground
      kind='video'
      model={model}
      apiKey='outside-key'
      liveReady
    />
  )

  fireEvent.click(screen.getByRole('button', { name: 'Look up a video task' }))
  const taskId = screen.getByRole('textbox', { name: 'Task ID' })
  const search = screen.getByRole('button', { name: 'Search' })
  fireEvent.change(taskId, { target: { value: 'supplier-id' } })
  expect(search).toBeDisabled()
  expect(fetcher).not.toHaveBeenCalled()

  fireEvent.change(taskId, { target: { value: ' task_original+Case ' } })
  fireEvent.click(search)
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByRole('link', { name: 'View usage' })).toBeNull()

  rerender(
    <MediaPlayground
      kind='video'
      model={model}
      apiKey='project-key'
      liveReady
    />
  )
  fireEvent.click(search)
  await waitFor(() =>
    expect(screen.getByLabelText('Video')).toHaveAttribute(
      'src',
      'blob:looked-up-video'
    )
  )
  expect(screen.getByRole('link', { name: 'View usage' })).toHaveAttribute(
    'href',
    '/portal/account/usage?task_id=task_original%2BCase&locate_receipt=1'
  )
  expect(
    fetcher.mock.calls.map(([url, { method, headers }]) => [
      method,
      url,
      headers.get('Authorization'),
    ])
  ).toEqual([
    ['GET', '/v1/videos/task_original%2BCase', 'Bearer outside-key'],
    ['GET', '/v1/videos/task_original%2BCase', 'Bearer project-key'],
    ['GET', '/v1/videos/task_original%2BCase/content', 'Bearer project-key'],
  ])
})

test('media with no public rate blocks new generation and still checks an existing video', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ status: 'failed' }))
  vi.stubGlobal('fetch', fetcher)
  render(
    <MediaPlayground
      kind='video'
      model={{
        ...publicPreview[0],
        id: 'MiniMax-H3',
        record: { ...publicPreview[0].record, pricing_available: false },
      }}
      apiKey='project-key'
      liveReady
    />
  )
  fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), {
    target: { value: 'Lake' },
  })
  expect(screen.getByRole('status')).toHaveTextContent('Pricing unavailable')
  expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled()
  const form = screen.getByRole('textbox', { name: 'Prompt' }).closest('form')
  expect(form).not.toBeNull()
  if (form) fireEvent.submit(form)
  expect(fetcher).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Look up a video task' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Task ID' }), {
    target: { value: 'task_previous' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByText('task_previous')).toBeVisible()
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    '/v1/videos/task_previous',
    expect.objectContaining({ method: 'GET' })
  )
})

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'

import { DomesticPublicPages } from '../public-pages'

test('output filtering distinguishes chat, image and video models that all accept text', () => {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-chat',
        family: 'deepseek',
        input_modalities: ['text'],
        supported_endpoint_types: ['openai'],
      },
      {
        model_name: 'qwen-responses',
        family: 'qwen',
        input_modalities: ['text'],
        supported_endpoint_types: ['openai-response'],
      },
      {
        model_name: 'seedream',
        family: 'doubao',
        input_modalities: ['text'],
        supported_endpoint_types: ['image-generation', 'openai-response'],
      },
      {
        model_name: 'MiniMax-H3',
        family: 'minimax',
        input_modalities: ['text'],
        supported_endpoint_types: ['openai-video', 'openai-response'],
      },
    ]
  )
  render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='catalog' />
    </QueryClientProvider>
  )
  const table = within(screen.getByRole('table'))
  expect(
    table.getByRole('columnheader', { name: 'Output modality' })
  ).toBeVisible()
  expect(
    within(table.getByRole('row', { name: /deepseek-chat/ })).getByRole(
      'cell',
      { name: '文本' }
    )
  ).toBeVisible()
  const filter = screen.getByRole('combobox', { name: 'Output modality' })
  fireEvent.change(filter, { target: { value: 'text' } })
  expect(table.getAllByRole('row')).toHaveLength(3)
  expect(
    within(table.getByRole('row', { name: /qwen-responses/ })).getByRole(
      'cell',
      { name: '文本' }
    )
  ).toBeVisible()
  fireEvent.change(filter, { target: { value: 'image' } })
  expect(table.getAllByRole('row')).toHaveLength(2)
  expect(
    within(table.getByRole('row', { name: /seedream/ })).getByRole('cell', {
      name: '图像',
    })
  ).toBeVisible()
  fireEvent.change(filter, { target: { value: 'video' } })
  expect(table.getAllByRole('row')).toHaveLength(2)
  expect(
    within(table.getByRole('row', { name: /MiniMax-H3/ })).getByRole('cell', {
      name: '视频',
    })
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '卡片视图' }))
  expect(
    screen.getAllByRole('link', { name: /MiniMax-H3.*Output modality.*视频/ })
  ).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: '清除' }))
  expect(filter).toHaveValue('')
  fireEvent.click(screen.getByRole('button', { name: '列表视图' }))
  expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(5)
})

test('a Responses-only model detail links directly to its playground', () => {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'qwen-responses',
        family: 'qwen',
        input_modalities: ['text'],
        supported_endpoint_types: ['openai-response'],
      },
    ]
  )
  render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='qwen-responses' />
    </QueryClientProvider>
  )
  expect(screen.getByRole('link', { name: '立即体验' })).toHaveAttribute(
    'href',
    '/portal/playground/qwen-responses'
  )
})

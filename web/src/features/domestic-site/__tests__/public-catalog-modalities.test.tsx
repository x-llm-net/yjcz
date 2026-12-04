import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, test } from 'vitest'

import { PublicModelCard } from '../public-catalog'
import { publicPreview } from '../public-models'
import { DomesticPublicPages } from '../public-pages'

test('model cards show input, output, and available cache read prices', () => {
  const model = publicPreview[0]
  const { rerender } = render(<PublicModelCard model={model} />)
  expect(screen.getByText('$0.16')).toBeVisible()
  expect(screen.getByText('$0.32')).toBeVisible()
  expect(screen.getByText('$0.016')).toBeVisible()

  rerender(
    <PublicModelCard
      model={{ ...model, record: { ...model.record, cache_ratio: undefined } }}
    />
  )
  expect(screen.queryByText('$0.016')).not.toBeInTheDocument()
  expect(screen.getByText('$0.32')).toBeVisible()
})

test('cards and the catalog list show the range across both time-based price tiers', () => {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-v4-pro',
        family: 'deepseek',
        supported_endpoint_types: ['openai'],
        pricing_available: true,
        billing_mode: 'tiered_expr',
        billing_expr:
          'hour("Asia/Shanghai") >= 9 ? tier("peak", p * 2 + c * 6 + cr * 0.2) : tier("off_peak", p * 1 + c * 3 + cr * 0)',
      },
    ]
  )
  render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='catalog' />
    </QueryClientProvider>
  )

  const input = '$1 – $2'
  expect(
    screen.getByRole('link', { name: /deepseek-v4-pro.*\$1 – \$2/ })
  ).toBeVisible()
  const row = within(screen.getByRole('row', { name: /deepseek-v4-pro/ }))
  expect(row.getByRole('cell', { name: input })).toBeVisible()
  expect(row.getByRole('cell', { name: '$3 – $6' })).toBeVisible()
  expect(row.getByRole('cell', { name: '$0 – $0.2' })).toBeVisible()
})

test('model details show readable names for generated price tiers beside their time conditions', async () => {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-v4-pro',
        family: 'deepseek',
        supported_endpoint_types: ['openai'],
        pricing_available: true,
        billing_mode: 'tiered_expr',
        billing_expr:
          'hour("Asia/Shanghai") >= 9 ? tier("tier_1", p * 2 + c * 6) : tier("tier_2", p * 1 + c * 3)',
      },
    ]
  )

  render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='deepseek-v4-pro' />
    </QueryClientProvider>
  )

  const peak = await screen.findByRole('row', { name: /Pricing tier 1/ })
  expect(within(peak).getByText(/09:00.*Asia\/Shanghai/)).toBeVisible()
  expect(screen.getByRole('row', { name: /Pricing tier 2/ })).toBeVisible()
  expect(screen.queryByText('tier_1')).not.toBeInTheDocument()
})

test('model details show the activity copy and discounted tiers while a promotion applies', async () => {
  const client = new QueryClient()
  const key = ['domestic-public-catalog']
  const model = {
    model_name: 'deepseek-v4-pro',
    family: 'deepseek',
    supported_endpoint_types: ['openai'],
    pricing_available: true,
    billing_mode: 'tiered_expr',
    billing_expr:
      'hour("Asia/Shanghai") >= 9 ? tier("tier_1", p * 2 + c * 6) : tier("tier_2", p * 1 + c * 3)',
  }
  client.setQueryData(key, [
    {
      ...model,
      promotion: {
        title: 'DeepSeek week',
        description: 'Launch week pricing for all accounts.',
        basis_points: 5000,
        ends_at: Math.floor(Date.now() / 1000) + 3600,
      },
    },
  ])
  render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='deepseek-v4-pro' />
    </QueryClientProvider>
  )
  const peak = await screen.findByRole('row', { name: /Pricing tier 1/ })
  expect(
    screen.getByText('Launch week pricing for all accounts.')
  ).toBeVisible()
  expect(screen.getByText('Limited-time 50% off')).toBeVisible()
  expect(within(peak).getByText('$1.0000')).toBeVisible()
  expect(within(peak).getByText('$3.0000')).toBeVisible()
  expect(within(peak).getByText('$6.0000')).toBeVisible()

  act(() => client.setQueryData(key, [model]))
  await waitFor(() =>
    expect(screen.queryByText('DeepSeek week')).not.toBeInTheDocument()
  )
  expect(within(peak).getByText('$2.0000')).toBeVisible()
  expect(within(peak).queryByText('$1.0000')).not.toBeInTheDocument()
})

test.each(['home', 'catalog'] as const)(
  '%s highlights account-specific offers and shows who qualifies',
  (view) => {
    const client = new QueryClient()
    client.setQueryData(
      ['domestic-public-catalog'],
      [
        {
          model_name: 'deepseek-v4-pro',
          family: 'deepseek',
          supported_endpoint_types: ['openai'],
          pricing_available: true,
          audience_promotions: [
            {
              title: 'Enterprise launch offer',
              description: '',
              audience: 'enterprise',
              basis_points: 7000,
              ends_at: Math.floor(Date.now() / 1000) + 3600,
            },
          ],
        },
      ]
    )
    render(
      <QueryClientProvider client={client}>
        <DomesticPublicPages view={view} />
      </QueryClientProvider>
    )
    const offer = within(
      screen.getByRole('region', { name: 'Limited-time offers' })
    )
    expect(offer.getByText('Limited-time 30% off')).toBeVisible()
    expect(offer.getByText('Enterprise account')).toBeVisible()
    expect(
      offer.getByRole('link', { name: 'View activity price' })
    ).toHaveAttribute('href', '/portal/models/deepseek-v4-pro#pricing')
  }
)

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
  expect(table.getByRole('link', { name: /^deepseek-chat$/ })).toHaveAttribute(
    'href',
    '/portal/models/deepseek-chat'
  )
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

test('an unpriced model stays in the catalog and details without live entry points', () => {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'qwen-unpriced',
        family: 'qwen',
        supported_endpoint_types: ['openai-response'],
        pricing_available: false,
      },
    ]
  )
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='catalog' />
    </QueryClientProvider>
  )
  const row = within(screen.getByRole('row', { name: /qwen-unpriced/ }))
  expect(row.getByRole('link', { name: 'qwen-unpriced' })).toHaveAttribute(
    'href',
    '/portal/models/qwen-unpriced'
  )
  expect(row.getByText('Pricing unavailable')).toBeVisible()

  rerender(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='qwen-unpriced' />
    </QueryClientProvider>
  )
  expect(screen.getByRole('heading', { name: 'qwen-unpriced' })).toBeVisible()
  expect(screen.getByText('Pricing unavailable')).toBeVisible()
  expect(document.querySelector('a[href^="/portal/playground/"]')).toBeNull()
  expect(document.querySelector('a[href="#quickstart"]')).toBeNull()
  expect(document.querySelector('#quickstart')).toBeNull()
})

test('native text and retrieval models can be filtered by what they return', () => {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      ['qwen-messages', 'anthropic'],
      ['qwen-gemini', 'gemini'],
      ['qwen-embeddings', 'embeddings'],
      ['qwen-rerank', 'jina-rerank'],
      ['qwen-compact', 'openai-response-compact'],
    ].map(([model_name, endpoint]) => ({
      model_name,
      family: 'qwen',
      input_modalities: ['text'],
      supported_endpoint_types: [endpoint],
    }))
  )
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='catalog' />
    </QueryClientProvider>
  )
  const table = within(screen.getByRole('table'))
  const filter = screen.getByRole('combobox', { name: 'Output modality' })
  fireEvent.change(filter, { target: { value: 'text' } })
  expect(table.getAllByRole('row')).toHaveLength(3)
  expect(table.getByRole('row', { name: /qwen-messages.*文本/ })).toBeVisible()
  expect(table.getByRole('row', { name: /qwen-gemini.*文本/ })).toBeVisible()
  fireEvent.change(filter, { target: { value: 'embeddings' } })
  expect(table.getAllByRole('row')).toHaveLength(2)
  expect(
    table.getByRole('row', { name: /qwen-embeddings.*Embeddings/ })
  ).toBeVisible()
  fireEvent.change(filter, { target: { value: 'rerank' } })
  expect(table.getAllByRole('row')).toHaveLength(2)
  expect(table.getByRole('row', { name: /qwen-rerank.*Rerank/ })).toBeVisible()

  rerender(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='qwen-messages' />
    </QueryClientProvider>
  )
  expect(screen.getByText('Output modality')).toBeVisible()
  expect(
    screen.queryByRole('link', { name: '立即体验' })
  ).not.toBeInTheDocument()
})

test('shows exact token counts and configured input modalities in the public catalog', () => {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'qwen-chat',
        family: 'qwen',
        context_length: 131072,
        max_output_tokens: 8192,
        input_modalities: ['text', 'image'],
        supported_endpoint_types: ['openai'],
      },
      {
        model_name: 'seedream',
        family: 'doubao',
        context_length: 0,
        supported_endpoint_types: ['image-generation'],
      },
    ]
  )
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='catalog' />
    </QueryClientProvider>
  )
  const table = within(screen.getByRole('table'))
  const row = within(table.getByRole('row', { name: /qwen-chat/ }))
  expect(row.getByRole('cell', { name: '131,072' })).toBeVisible()
  expect(row.getByRole('cell', { name: '8,192' })).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: '卡片视图' }))
  expect(screen.getAllByText('131,072').length).toBeGreaterThan(0)

  rerender(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='qwen-chat' />
    </QueryClientProvider>
  )
  expect(screen.getByText('131,072')).toBeVisible()
  expect(screen.getByText('8,192')).toBeVisible()
  expect(screen.getByText('文本 / 图像')).toBeVisible()

  rerender(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='seedream' />
    </QueryClientProvider>
  )
  expect(screen.queryByText('上下文长度')).not.toBeInTheDocument()
  expect(screen.queryByText('最大输出')).not.toBeInTheDocument()
})

test('only displays the public model description in list, card and detail views', () => {
  const client = new QueryClient()
  const description = '模型介绍 <strong>as text</strong>'
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-chat',
        family: 'deepseek',
        supported_endpoint_types: ['openai'],
        public_description: description,
        description: 'Unpublished description',
      },
      {
        model_name: 'qwen-chat',
        family: 'qwen',
        supported_endpoint_types: ['openai'],
        public_description: '',
        description: 'Unpublished fallback',
      },
    ]
  )
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='catalog' />
    </QueryClientProvider>
  )
  const table = within(screen.getByRole('table'))
  expect(
    within(table.getByRole('row', { name: /deepseek-chat/ })).getByText(
      description
    )
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '卡片视图' }))
  expect(screen.getAllByText(description).length).toBeGreaterThan(0)
  expect(screen.queryByText(/Unpublished/)).not.toBeInTheDocument()

  rerender(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='deepseek-chat' />
    </QueryClientProvider>
  )
  expect(screen.getByText(description)).toBeVisible()
  expect(screen.queryByText('as text', { exact: true })).not.toBeInTheDocument()
  expect(screen.queryByText('Unpublished description')).not.toBeInTheDocument()

  rerender(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId='qwen-chat' />
    </QueryClientProvider>
  )
  expect(screen.queryByText('Unpublished fallback')).not.toBeInTheDocument()
  expect(screen.queryByText(description)).not.toBeInTheDocument()
})

test('public names appear in search and details while integration still uses the model ID', () => {
  const client = new QueryClient()
  const id = 'deepseek-ai/deepseek-chat'
  const modelPath = '/portal/models/deepseek-ai%2Fdeepseek-chat'
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: id,
        public_display_name: 'DeepSeek Chat',
        family: 'deepseek',
        supported_endpoint_types: ['openai'],
      },
      {
        model_name: 'alibaba/qwen-max',
        family: 'qwen',
        supported_endpoint_types: ['openai'],
      },
    ]
  )
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='catalog' />
    </QueryClientProvider>
  )
  const table = within(screen.getByRole('table'))
  expect(
    table.getByRole('link', { name: /qwen-max.*alibaba\/qwen-max/ })
  ).toBeVisible()
  const search = screen.getByRole('textbox', { name: '搜索模型' })
  fireEvent.change(search, { target: { value: 'DeepSeek Chat' } })
  expect(
    table.getByRole('link', { name: /DeepSeek Chat.*deepseek-ai/ })
  ).toHaveAttribute('href', modelPath)
  expect(
    table.queryByRole('link', { name: /qwen-max/ })
  ).not.toBeInTheDocument()
  fireEvent.change(search, { target: { value: id } })
  expect(table.getByRole('link', { name: /DeepSeek Chat/ })).toHaveAttribute(
    'href',
    modelPath
  )

  rerender(
    <QueryClientProvider client={client}>
      <DomesticPublicPages view='model' modelId={id} />
    </QueryClientProvider>
  )
  expect(
    screen.getByRole('heading', { level: 1, name: 'DeepSeek Chat' })
  ).toBeVisible()
  expect(screen.getByRole('link', { name: '立即体验' })).toHaveAttribute(
    'href',
    '/portal/playground/deepseek-ai%2Fdeepseek-chat'
  )
  expect(screen.getByText(/-d.*deepseek-ai\/deepseek-chat/)).toBeVisible()
})

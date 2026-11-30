import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { PublicGuide } from '../public-guide'
import { publicPreview, type PublicModel } from '../public-models'

const { statusFields } = vi.hoisted(() => ({
  statusFields: { current: {} as Record<string, unknown> },
}))

vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({
    status: {
      server_address: 'https://api.example.test',
      ...statusFields.current,
    },
  }),
}))

afterEach(() => {
  statusFields.current = {}
})

function guideModel(id: string, endpoints: string[]): PublicModel {
  return {
    ...publicPreview[0],
    id,
    name: id,
    record: {
      ...publicPreview[0].record,
      model_name: id,
      supported_endpoint_types: endpoints,
    },
  }
}

test('the public guide links each onboarding step to its account action', () => {
  render(<PublicGuide models={[]} preview={false} />)
  const headings = screen.getAllByRole('heading', { level: 3 })
  expect(headings.slice(0, 7).map((heading) => heading.textContent)).toEqual([
    'Sign up or sign in',
    'Review your account type',
    'Choose a project',
    'Get a project API key',
    'Check your balance',
    'Send your first request',
    'View usage',
  ])
  for (const [name, href] of [
    ['Sign up', '/sign-up?redirect=%2Fportal%2Faccount%2Fidentity'],
    ['Sign in', '/sign-in?redirect=%2Fportal%2Faccount%2Fidentity'],
    ['Account type', '/portal/account/identity'],
    ['Projects', '/portal/account/projects'],
    ['API Keys', '/portal/account/keys'],
    ['Recharge', '/portal/account/recharge'],
    ['Usage', '/portal/account/usage'],
  ]) {
    expect(screen.getByRole('link', { name })).toHaveAttribute('href', href)
  }
})

test('the FAQ reveals authentication guidance with the keyboard', async () => {
  const user = userEvent.setup()
  render(<PublicGuide models={[]} preview={false} />)
  const trigger = screen.getByRole('button', { name: /return 401/ })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  trigger.focus()
  await user.keyboard('{Enter}')
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText(/complete active project key/)).toBeVisible()
})

test('the public guide shows published FAQs and falls back when they are disabled', async () => {
  const user = userEvent.setup()
  const question = 'Where do I request billing help?'
  const answer =
    'Send the request ID to [Billing support](https://support.example.test/billing).'
  statusFields.current = {
    faq_enabled: true,
    faq: [{ question, answer }],
  }
  const { rerender } = render(<PublicGuide models={[]} preview={false} />)
  const trigger = screen.getByRole('button', { name: question })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  trigger.focus()
  await user.keyboard('{Enter}')
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const link = screen.getByRole('link', { name: 'Billing support' })
  expect(link).toHaveAttribute('href', 'https://support.example.test/billing')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.queryByRole('button', { name: /return 401/ })).toBeNull()

  statusFields.current.faq_enabled = false
  rerender(<PublicGuide models={[]} preview={false} />)
  expect(screen.queryByRole('button', { name: question })).toBeNull()
  expect(screen.getByRole('button', { name: /return 401/ })).toBeVisible()

  statusFields.current.faq_enabled = true
  rerender(
    <PublicGuide
      model={guideModel('deepseek-chat', ['openai'])}
      models={[]}
      preview={false}
    />
  )
  expect(screen.queryByRole('heading', { name: 'FAQ' })).toBeNull()
})

test('the general quickstart starts with text and respects a media selection with a Responses bridge', () => {
  const video = guideModel('MiniMax-H3', ['openai-response', 'openai-video'])
  const image = guideModel('seedream', ['image-generation', 'openai-response'])
  const chat = guideModel('deepseek-chat', ['openai', 'openai-response'])
  render(<PublicGuide models={[video, image, chat]} preview={false} />)
  const select = screen.getByRole('combobox', { name: 'Model' })
  expect(select).toHaveValue(chat.id)
  expect(screen.getByText('POST /v1/chat/completions')).toBeVisible()
  fireEvent.change(select, { target: { value: video.id } })
  expect(screen.getByText('POST /v1/videos')).toBeVisible()
  expect(screen.getByText('GET /v1/videos/{id}')).toBeVisible()
  fireEvent.change(select, { target: { value: image.id } })
  expect(screen.getByText('POST /v1/images/generations')).toBeVisible()
  fireEvent.change(screen.getByRole('combobox', { name: 'API endpoint' }), {
    target: { value: '/v1/responses' },
  })
  expect(screen.getByText('POST /v1/responses')).toBeVisible()
  expect(screen.queryByRole('switch', { name: 'Streaming' })).toBeNull()
  expect(
    screen.getByText(/https:\/\/api\.example\.test\/v1\/responses/)
  ).toHaveTextContent(
    '{"model":"seedream","input":"A river flowing through a forest"}'
  )
})

test('the quickstart shows temporary image URL guidance only for the Seedream image example', () => {
  const seedream = guideModel('doubao-seedream-5-0-pro-260628', [
    'image-generation',
  ])
  const image = guideModel('other-image-model', ['image-generation'])
  const chat = guideModel('deepseek-chat', ['openai'])
  render(<PublicGuide models={[seedream, image, chat]} preview={false} />)
  const select = screen.getByRole('combobox')

  expect(select).toHaveValue(chat.id)
  expect(screen.queryByText(/24 hours/)).not.toBeInTheDocument()

  fireEvent.change(select, { target: { value: seedream.id } })
  expect(screen.getByText('POST /v1/images/generations')).toBeVisible()
  expect(screen.getByText(/24 hours/)).toHaveTextContent('b64_json')

  fireEvent.change(select, { target: { value: image.id } })
  expect(screen.getByText('POST /v1/images/generations')).toBeVisible()
  expect(screen.queryByText(/24 hours/)).not.toBeInTheDocument()
})

test('the global quickstart selects quoted models and hides examples when all prices are unavailable', () => {
  const unpriced = guideModel('qwen-unpriced', ['openai-response'])
  unpriced.record.pricing_available = false
  const video = guideModel('MiniMax-H3', ['openai-video'])
  video.record.pricing_available = true
  const { rerender } = render(
    <PublicGuide models={[unpriced, video]} preview={false} />
  )
  expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue(video.id)
  expect(screen.queryByRole('option', { name: unpriced.id })).toBeNull()
  expect(screen.getByText('POST /v1/videos')).toBeVisible()
  expect(screen.getByText('GET /v1/videos/{id}')).toBeVisible()

  rerender(<PublicGuide models={[unpriced]} preview={false} />)
  expect(screen.getByText('Pricing unavailable')).toBeVisible()
  expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull()
  expect(document.querySelector('#quickstart pre')).toBeNull()
})

test('a Responses-only model offers a first request in each language, in the guide and on its detail page', () => {
  const model = guideModel('qwen-responses', ['openai-response'])
  const { rerender } = render(<PublicGuide models={[model]} preview={false} />)
  expect(screen.getByRole('combobox')).toHaveValue(model.id)
  expect(screen.getByText('POST /v1/responses')).toBeVisible()
  rerender(<PublicGuide model={model} models={[]} preview={false} />)
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2)
  for (const language of ['cURL', 'Python', 'JavaScript']) {
    fireEvent.click(screen.getByRole('button', { name: language }))
    const sample = screen.getByText(
      /https:\/\/api\.example\.test\/v1\/responses/
    )
    expect(sample).toHaveTextContent(
      '{"model":"qwen-responses","input":"Hello"}'
    )
    expect(sample).toHaveTextContent('MODEL_API_KEY')
  }
})

test('model details let developers switch to Messages and copy its request in each language', () => {
  const model = guideModel('qwen-multi', ['openai', 'anthropic'])
  render(<PublicGuide model={model} models={[]} preview={false} />)
  const endpoint = screen.getByRole('combobox', { name: 'API endpoint' })
  expect(endpoint).toHaveValue('/v1/chat/completions')
  fireEvent.change(endpoint, { target: { value: '/v1/messages' } })
  expect(screen.getByText('POST /v1/messages')).toBeVisible()
  expect(
    screen.getByText(/https:\/\/api\.example\.test\/v1\/messages/)
  ).toHaveTextContent('x-api-key: ${MODEL_API_KEY}')
  for (const language of ['cURL', 'Python', 'JavaScript']) {
    fireEvent.click(screen.getByRole('button', { name: language }))
    const sample = screen.getByText(
      /https:\/\/api\.example\.test\/v1\/messages/
    )
    expect(sample).toHaveTextContent('x-api-key')
    expect(sample).toHaveTextContent('anthropic-version')
    expect(sample).toHaveTextContent('2023-06-01')
    expect(sample).toHaveTextContent('MODEL_API_KEY')
    expect(sample).toHaveTextContent(
      '{"model":"qwen-multi","messages":[{"role":"user","content":"Hello"}],"max_tokens":128}'
    )
  }
})

test('the general guide includes models that only support Messages', () => {
  const model = guideModel('qwen-messages', ['anthropic'])
  render(<PublicGuide models={[model]} preview={false} />)
  expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue(model.id)
  expect(screen.getByText('POST /v1/messages')).toBeVisible()
})

test('the API Keys link carries the selected example and the guide restores it', () => {
  const home = window.location.href
  const defaultModel = guideModel('deepseek-chat', ['openai'])
  const selectedModel = guideModel('kimi-native', ['openai', 'anthropic'])
  const models = [defaultModel, selectedModel]
  const target =
    '/portal/docs?model=kimi-native&endpoint=%2Fv1%2Fmessages&stream=1&language=Python#quickstart'
  const { unmount } = render(<PublicGuide models={models} preview={false} />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), {
    target: { value: 'kimi-native' },
  })
  fireEvent.change(screen.getByRole('combobox', { name: 'API endpoint' }), {
    target: { value: '/v1/messages' },
  })
  fireEvent.click(screen.getByRole('switch', { name: 'Streaming' }))
  fireEvent.click(screen.getByRole('button', { name: 'Python' }))
  const keys = new URL(
    (screen.getByRole('link', { name: 'API Keys' }) as HTMLAnchorElement).href
  )
  expect(keys.pathname).toBe('/portal/account/keys')
  expect(keys.searchParams.get('return_to')).toBe(target)
  unmount()

  try {
    window.history.replaceState(null, '', target)
    render(<PublicGuide models={models} preview={false} />)
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue(
      'kimi-native'
    )
    expect(screen.getByRole('combobox', { name: 'API endpoint' })).toHaveValue(
      '/v1/messages'
    )
    expect(screen.getByRole('switch', { name: 'Streaming' })).toBeChecked()
    expect(
      screen.getByRole('button', { name: 'Python', pressed: true })
    ).toBeVisible()
  } finally {
    window.history.replaceState(null, '', home)
  }
})

test('a model guide mounted after navigation scrolls to a restored example', () => {
  const home = window.location.href
  const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  try {
    window.history.replaceState(
      null,
      '',
      '/portal/models/qwen-messages?language=Python#quickstart'
    )
    const model = guideModel('qwen-messages', ['anthropic'])
    render(<PublicGuide model={model} models={[]} preview={false} />)
    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(scrollIntoView.mock.contexts[0]).toBe(
      document.querySelector('#quickstart')
    )
  } finally {
    scrollIntoView.mockRestore()
    window.history.replaceState(null, '', home)
  }
})

test.each([
  ['openai', '/v1/chat/completions', 'Authorization'],
  ['anthropic', '/v1/messages', 'x-api-key'],
  ['openai-response', '/v1/responses', 'Authorization'],
])(
  'enabling streaming produces an SSE request for %s in each language',
  async (protocol, endpoint, authHeader) => {
    const user = userEvent.setup()
    const model = guideModel('qwen-text', [protocol])
    render(<PublicGuide model={model} models={[]} preview={false} />)
    const streaming = screen.getByRole('switch', { name: 'Streaming' })
    const sample = () =>
      screen.getByText(
        (_, element) =>
          element?.tagName === 'CODE' &&
          !!element.textContent?.includes(`https://api.example.test${endpoint}`)
      )

    expect(streaming).not.toBeChecked()
    expect(sample()).not.toHaveTextContent('"stream":true')
    streaming.focus()
    await user.keyboard(' ')
    expect(streaming).toBeChecked()
    expect(sample()).toHaveTextContent('curl -N')
    expect(sample()).toHaveTextContent('"stream":true')
    expect(sample()).toHaveTextContent(authHeader)

    fireEvent.click(screen.getByRole('button', { name: 'Python' }))
    expect(sample()).toHaveTextContent('json.loads(')
    expect(sample()).toHaveTextContent('stream=True')
    expect(sample()).toHaveTextContent('response.iter_lines()')

    fireEvent.click(screen.getByRole('button', { name: 'JavaScript' }))
    expect(sample()).toHaveTextContent('"stream":true')
    expect(sample()).toHaveTextContent('new TextDecoderStream()')

    await user.click(streaming)
    expect(streaming).not.toBeChecked()
    expect(sample()).not.toHaveTextContent('new TextDecoderStream()')
    expect(sample()).toHaveTextContent('response.json()')
  }
)

test.each([
  {
    model: guideModel('qwen-embedding', ['embeddings']),
    endpoint: '/v1/embeddings',
    authHeader: 'Authorization',
    body: '{"model":"qwen-embedding","input":"Hello"}',
  },
  {
    model: guideModel('qwen-rerank', ['jina-rerank']),
    endpoint: '/v1/rerank',
    authHeader: 'Authorization',
    body: '{"model":"qwen-rerank","query":"What is the capital of China?","documents":["Beijing is the capital of China.","Shanghai is a coastal city."]}',
  },
  {
    model: guideModel('qwen-compact', ['openai-response-compact']),
    endpoint: '/v1/responses/compact',
    authHeader: 'Authorization',
    body: '{"model":"qwen-compact","input":[{"role":"user","content":"What is the capital of China?"},{"role":"assistant","content":"Beijing."}]}',
  },
  {
    model: guideModel('qwen/agent', ['gemini']),
    endpoint: '/v1beta/models/{model}:generateContent',
    path: '/v1beta/models/qwen%2Fagent:generateContent',
    authHeader: 'x-goog-api-key',
    body: '{"contents":[{"role":"user","parts":[{"text":"Hello"}]}],"generationConfig":{"maxOutputTokens":128}}',
  },
])(
  'lists a $endpoint-only model and gives it a request in all languages',
  ({ model, endpoint, path, authHeader, body }) => {
    render(<PublicGuide models={[model]} preview={false} />)
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue(
      model.id
    )
    expect(screen.getByText(`POST ${endpoint}`)).toBeVisible()

    for (const language of ['cURL', 'Python', 'JavaScript']) {
      fireEvent.click(screen.getByRole('button', { name: language }))
      const sample = screen.getByText(
        (_, element) =>
          element?.tagName === 'CODE' &&
          !!element.textContent?.includes(
            `https://api.example.test${path || endpoint}`
          )
      )
      expect(sample).toHaveTextContent(authHeader)
      expect(sample).toHaveTextContent('MODEL_API_KEY')
      expect(sample).toHaveTextContent(body)
    }
  }
)

test('choosing Gemini on a model detail preserves the default Chat Completions example', () => {
  const model = guideModel('qwen-multi', ['gemini', 'openai'])
  render(<PublicGuide model={model} models={[]} preview={false} />)
  const protocols = screen.getByRole('combobox', { name: 'API endpoint' })
  expect(protocols).toHaveValue('/v1/chat/completions')
  fireEvent.change(protocols, {
    target: { value: '/v1beta/models/{model}:generateContent' },
  })
  expect(
    screen.getByText('POST /v1beta/models/{model}:generateContent')
  ).toBeVisible()
  expect(screen.getByText(/qwen-multi:generateContent/)).toHaveTextContent(
    'x-goog-api-key: ${MODEL_API_KEY}'
  )
})

test('a streaming-only Gemini model gives runnable SSE examples', () => {
  const model = guideModel('qwen-stream', ['gemini'])
  model.record.gemini_stream_only = true
  render(<PublicGuide model={model} models={[]} preview={false} />)

  expect(
    screen.getByText('POST /v1beta/models/{model}:streamGenerateContent')
  ).toBeVisible()
  expect(screen.queryByRole('switch', { name: 'Streaming' })).toBeNull()
  for (const [language, streamingCode] of [
    ['cURL', 'curl -N'],
    ['Python', 'response.iter_lines()'],
    ['JavaScript', 'new TextDecoderStream()'],
  ]) {
    fireEvent.click(screen.getByRole('button', { name: language }))
    const example = screen.getByText(
      /qwen-stream:streamGenerateContent\?alt=sse/
    )
    expect(example).toHaveTextContent(streamingCode)
    expect(example).toHaveTextContent('x-goog-api-key')
    expect(example).not.toHaveTextContent('response.json()')
  }
})

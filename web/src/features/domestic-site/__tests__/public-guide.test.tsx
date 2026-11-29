import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { PublicGuide } from '../public-guide'
import { publicPreview, type PublicModel } from '../public-models'

vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({ status: { server_address: 'https://api.example.test' } }),
}))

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

test('the general quickstart starts with text and respects a media selection with a Responses bridge', () => {
  const video = guideModel('MiniMax-H3', ['openai-response', 'openai-video'])
  const image = guideModel('seedream', ['image-generation', 'openai-response'])
  const chat = guideModel('deepseek-chat', ['openai', 'openai-response'])
  render(<PublicGuide models={[video, image, chat]} preview={false} />)
  const select = screen.getByRole('combobox')
  expect(select).toHaveValue(chat.id)
  expect(screen.getByText('POST /v1/chat/completions')).toBeVisible()
  fireEvent.change(select, { target: { value: video.id } })
  expect(screen.getByText('POST /v1/videos')).toBeVisible()
  expect(screen.getByText('GET /v1/videos/{id}')).toBeVisible()
  fireEvent.change(select, { target: { value: image.id } })
  expect(screen.getByText('POST /v1/images/generations')).toBeVisible()
})

test('a Responses-only model offers a first request in each language, in the guide and on its detail page', () => {
  const model = guideModel('qwen-responses', ['openai-response'])
  const { rerender } = render(<PublicGuide models={[model]} preview={false} />)
  expect(screen.getByRole('combobox')).toHaveValue(model.id)
  expect(screen.getByText('POST /v1/responses')).toBeVisible()
  rerender(<PublicGuide model={model} models={[]} preview={false} />)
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

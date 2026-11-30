import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { DomesticPlaygroundPage } from '../playground-page'

test('the playground links to project keys whenever a live chat or media request needs a key', () => {
  const client = new QueryClient()
  client.setQueryData(
    ['domestic-public-catalog'],
    [
      {
        model_name: 'deepseek-chat',
        family: 'deepseek',
        supported_endpoint_types: ['openai'],
      },
      {
        model_name: 'MiniMax-H3',
        family: 'minimax',
        supported_endpoint_types: ['openai-video'],
      },
    ]
  )
  render(
    <QueryClientProvider client={client}>
      <DomesticPlaygroundPage initialModelId='deepseek-chat' />
    </QueryClientProvider>
  )
  expect(
    screen.queryByRole('link', { name: 'API Keys' })
  ).not.toBeInTheDocument()
  fireEvent.change(screen.getByRole('combobox', { name: 'Connection mode' }), {
    target: { value: 'live' },
  })
  const link = screen.getByRole('link', { name: 'API Keys' })
  expect(link).toHaveAttribute('href', '/portal/account/keys')
  expect(link).not.toHaveAttribute('target', '_blank')
  fireEvent.change(screen.getByLabelText('模型'), {
    target: { value: 'MiniMax-H3' },
  })
  expect(screen.getByRole('link', { name: 'API Keys' })).toHaveAttribute(
    'href',
    '/portal/account/keys'
  )
})

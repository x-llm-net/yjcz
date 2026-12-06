import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'

import { useSystemConfigStore } from '@/stores/system-config-store'

import { DomesticPortalLayout } from '../portal-shell'

afterEach(() =>
  useSystemConfigStore.getState().setConfig({ footerHtml: undefined })
)

test('model search opens in a dialog and returns focus to the navigation trigger on Escape', async () => {
  const user = userEvent.setup()
  const root = createRootRoute({
    component: () => <DomesticPortalLayout>Portal</DomesticPortalLayout>,
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory(),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const trigger = await screen.findByRole('button', { name: 'Search models' })
  await user.click(trigger)
  const dialog = await screen.findByRole('dialog', { name: 'Search models' })
  const input = within(dialog).getByRole('textbox', { name: 'Search models' })
  expect(input).toHaveFocus()
  expect(input.closest('form')).toHaveAttribute('action', '/portal/models')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

test('the portal entry returns users to the customer console after sign-in', async () => {
  const root = createRootRoute({
    component: () => <DomesticPortalLayout>Portal</DomesticPortalLayout>,
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory(),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const brand = await screen.findByRole('link', { name: '光年之内' })
  expect(brand).toHaveAttribute('href', '/portal')
  expect(brand.querySelector('img')).toHaveAttribute(
    'src',
    '/yunjichuangzhi-mark.png'
  )

  expect(
    await screen.findByRole('button', { name: /Get started|立即开始/ })
  ).toHaveAttribute('href', '/sign-in?redirect=%2Fportal%2Faccount')
})

test('the public portal appends sanitized footer disclosures to its existing links', async () => {
  const root = createRootRoute({
    component: () => <DomesticPortalLayout>Portal</DomesticPortalLayout>,
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory(),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const footer = within(await screen.findByRole('contentinfo'))
  expect(footer.getByRole('link', { name: 'User Agreement' })).toHaveAttribute(
    'href',
    '/user-agreement'
  )
  expect(footer.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
    'href',
    '/privacy-policy'
  )
  expect(footer.getByRole('link', { name: 'New API' })).toHaveAttribute(
    'href',
    'https://github.com/QuantumNous/new-api'
  )

  act(() => {
    useSystemConfigStore.getState().setConfig({
      footerHtml:
        '<p><a href="https://beian.miit.gov.cn/" onclick="return false">ICP filing</a> <a href="javascript:void(0)">Invalid disclosure link</a><script>window.fixtureMarker = true</script></p>',
    })
  })
  const filing = footer.getByRole('link', { name: 'ICP filing' })
  expect(filing).toHaveAttribute('href', 'https://beian.miit.gov.cn/')
  expect(filing).not.toHaveAttribute('onclick')
  expect(footer.getByText('Invalid disclosure link')).not.toHaveAttribute(
    'href'
  )
  expect(footer.queryByText(/fixtureMarker/)).not.toBeInTheDocument()
  expect(footer.getAllByRole('link')).toHaveLength(4)

  act(() => {
    useSystemConfigStore.getState().setConfig({ footerHtml: ' ' })
  })
  expect(footer.getAllByRole('link')).toHaveLength(3)
})

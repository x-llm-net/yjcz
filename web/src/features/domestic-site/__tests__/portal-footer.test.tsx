import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { useSystemConfigStore } from '@/stores/system-config-store'

import { DomesticPortalLayout } from '../portal-shell'

afterEach(() => {
  vi.unstubAllGlobals()
  useSystemConfigStore.getState().setConfig({ footerHtml: undefined })
})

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

  const brand = await screen.findByRole('link', { name: '光年以内' })
  expect(brand).toHaveAttribute('href', '/portal')
  expect(brand.querySelector('img')).toHaveAttribute(
    'src',
    '/gnyn-folded-mark.png'
  )

  expect(
    await screen.findByRole('button', { name: /Get started|立即开始/ })
  ).toHaveAttribute('href', '/sign-in?redirect=%2Fportal%2Faccount')
})

test('the public portal appends sanitized footer disclosures to its existing links', async () => {
  vi.stubGlobal('location', new URL('https://gnyn.cn/portal'))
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
  expect(footer.getAllByRole('link')).toHaveLength(6)

  expect(
    footer.getByRole('link', { name: '苏ICP备2026013670号-5' })
  ).toHaveAttribute('href', 'https://beian.miit.gov.cn/')
  const policeFiling = footer.getByRole('link', {
    name: '苏公网安备32059002008842号',
  })
  expect(policeFiling).toHaveAttribute(
    'href',
    'https://beian.mps.gov.cn/#/query/webSearch?code=32059002008842'
  )
  expect(policeFiling.querySelector('img')).toHaveAttribute(
    'src',
    '/gnyn-police-filing.png'
  )
  expect(policeFiling).toHaveAttribute('target', '_blank')
  expect(policeFiling).toHaveAttribute('rel', 'noopener noreferrer')

  act(() => {
    useSystemConfigStore.getState().setConfig({ footerHtml: ' ' })
  })
  expect(footer.getAllByRole('link')).toHaveLength(5)
})

test('the shared portal does not show gnyn.cn filings on afarfold.cn', async () => {
  vi.stubGlobal('location', new URL('https://afarfold.cn/portal'))
  const root = createRootRoute({
    component: () => <DomesticPortalLayout>Portal</DomesticPortalLayout>,
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory(),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const footer = await screen.findByRole('contentinfo')
  expect(footer).not.toHaveTextContent(/苏ICP备|苏公网安备/)
  expect(footer).toHaveTextContent('光年以内')
})

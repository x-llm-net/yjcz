import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'

import { DomesticConsolePages } from '../console-pages'
import { enterDomesticPreview } from '../demo-access'

beforeEach(() => {
  localStorage.clear()
  enterDomesticPreview('test')
})

test('a simulated call debits the same balance and appears on the project bill', async () => {
  const page = render(<DomesticConsolePages section='keys' />)
  fireEvent.click(screen.getByRole('button', { name: '新建 API 密钥' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('名称'), {
    target: { value: 'demo-app' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: '创建' }))
  await screen.findByText('演示密钥已创建')
  page.rerender(<DomesticConsolePages section='usage' />)
  fireEvent.click(screen.getByRole('button', { name: '模拟调用' }))
  fireEvent.click(screen.getByRole('button', { name: '执行模拟调用' }))
  await screen.findByText('模拟调用已入账。')
  page.rerender(<DomesticConsolePages section='bills' />)
  expect(screen.getByRole('cell', { name: 'demo-app' })).toBeInTheDocument()
  expect(screen.getAllByText('¥0.10').length).toBeGreaterThan(1)
  page.rerender(<DomesticConsolePages section='overview' />)
  expect(screen.getByText('¥2.90')).toBeInTheDocument()
})

test('enterprise upgrade retains the default project and unlocks masked invitations', async () => {
  const page = render(<DomesticConsolePages section='members' />)
  fireEvent.click(screen.getByRole('button', { name: '邀请成员' }))
  expect(screen.getByText('企业实名认证后即可邀请成员。')).toBeInTheDocument()
  page.rerender(<DomesticConsolePages section='identity' />)
  fireEvent.click(screen.getByRole('button', { name: '升级为企业账户' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('演示企业名称'), {
    target: { value: '示范研发公司' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: '模拟认证通过' }))
  await screen.findByText('示范研发公司')
  page.rerender(<DomesticConsolePages section='members' />)
  fireEvent.click(screen.getByRole('button', { name: '邀请成员' }))
  fireEvent.change(screen.getByRole('textbox', { name: '手机号' }), {
    target: { value: '13800001234' },
  })
  fireEvent.click(screen.getByRole('button', { name: '确认邀请' }))
  await waitFor(() =>
    expect(screen.getAllByText('+86 138****1234').length).toBeGreaterThan(0)
  )
  expect(
    localStorage.getItem('domestic.console.preview.v1.demo')
  ).not.toContain('13800001234')
  page.rerender(<DomesticConsolePages section='projects' />)
  expect(screen.getByText('默认项目')).toBeVisible()
})

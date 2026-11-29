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
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'

import { DomesticAuthPage } from '../auth-page'
import { getDomesticPreview } from '../demo-access'

beforeEach(() => {
  localStorage.clear()
})

test('a valid demo registration with a lowercase campaign code credits the new preview account', () => {
  render(<DomesticAuthPage />)
  fireEvent.change(screen.getByRole('textbox', { name: '手机号' }), {
    target: { value: '13800000000' },
  })
  fireEvent.click(screen.getByRole('button', { name: '获取演示码' }))
  expect(screen.getByText(/123456/)).toBeVisible()
  fireEvent.change(screen.getByRole('textbox', { name: '验证码' }), {
    target: { value: '123456' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: /活动邀请码/ }), {
    target: { value: 'test' },
  })
  expect(screen.getByText(/¥3\.00/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '进入体验' }))
  expect(screen.getByRole('alert')).toHaveTextContent('同意')
  expect(getDomesticPreview()).toBeNull()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: '进入体验' }))
  expect(getDomesticPreview()).toEqual({ inviteCode: 'TEST', credit: 3 })
})

test('changing the phone invalidates the issued code and an expired campaign can be cleared', () => {
  render(<DomesticAuthPage />)
  const phone = screen.getByRole('textbox', { name: '手机号' })
  fireEvent.change(phone, { target: { value: '13800000000' } })
  fireEvent.click(screen.getByRole('button', { name: '获取演示码' }))
  fireEvent.change(phone, { target: { value: '13800000001' } })
  expect(screen.queryByText(/123456/)).not.toBeInTheDocument()
  const invite = screen.getByRole('textbox', { name: /活动邀请码/ })
  fireEvent.change(invite, { target: { value: 'PAST' } })
  expect(screen.getByText(/活动已结束/)).toBeVisible()
  fireEvent.change(invite, { target: { value: '' } })
  expect(screen.queryByText(/活动已结束/)).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: '登录' })).toHaveAttribute(
    'href',
    '/sign-in?redirect=%2Fportal%2Faccount'
  )
  expect(screen.getByRole('link', { name: '注册' })).toHaveAttribute(
    'href',
    '/sign-up'
  )
})

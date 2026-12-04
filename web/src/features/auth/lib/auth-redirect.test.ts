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
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, test } from 'vitest'

import { STATUS_QUERY_KEY } from '@/lib/status-query'
import type { AuthUser } from '@/stores/auth-store'

import {
  getSavedLanguage,
  loginDestination,
  sanitizeAuthRedirect,
} from './auth-redirect'

const origin = 'https://dashboard.example.com'

test('default destinations separate operator and buyer sessions on the generic site', async () => {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, {})
  expect(await loginDestination(1, undefined, origin, client)).toBe(
    '/portal/account'
  )
  expect(await loginDestination(10, undefined, origin, client)).toBe(
    '/dashboard'
  )
  expect(await loginDestination(100, undefined, origin, client)).toBe(
    '/dashboard'
  )
  client.clear()
})

test('domestic site operators enter the project console and can still follow a deep link', async () => {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, { domestic_revision: 'release' })
  const project = '/portal/account/keys?account_id=12&project_id=3#new'
  expect(await loginDestination(10, undefined, origin, client)).toBe(
    '/portal/account'
  )
  expect(await loginDestination(100, undefined, origin, client)).toBe(
    '/portal/account'
  )
  expect(await loginDestination(10, project, origin, client)).toBe(project)
  expect(
    await loginDestination(1, 'https://external.example/', origin, client)
  ).toBe('/portal/account')
  client.clear()
})

describe('authentication redirect validation', () => {
  test('preserves safe internal paths, search parameters, and fragments', () => {
    expect(sanitizeAuthRedirect('/console?tab=usage#recent', origin)).toBe(
      '/console?tab=usage#recent'
    )
    expect(
      sanitizeAuthRedirect(
        'https://dashboard.example.com/dashboard?tab=quota#daily',
        origin
      )
    ).toBe('/dashboard?tab=quota#daily')
  })

  test('rejects external and ambiguously parsed redirect targets', () => {
    const unsafeTargets: unknown[] = [
      undefined,
      '',
      'dashboard',
      '//attacker.example/path',
      'https://attacker.example/path',
      'javascript:alert(1)',
      '/\\attacker.example/path',
      'https:\\attacker.example/path',
    ]

    for (const target of unsafeTargets) {
      expect(sanitizeAuthRedirect(target, origin)).toBe(null)
    }
  })

  test('rejects invalid or non-HTTP application origins', () => {
    expect(sanitizeAuthRedirect('/dashboard', 'not-an-origin')).toBe(null)
    expect(sanitizeAuthRedirect('/dashboard', 'file:///tmp/app')).toBe(null)
  })

  test('rejects paths whose normalized form starts with two slashes', () => {
    expect(
      sanitizeAuthRedirect(`${origin}//external.example/path`, origin)
    ).toBe(null)
    expect(
      sanitizeAuthRedirect('/console/..//external.example/path', origin)
    ).toBe(null)
  })
})

describe('saved authentication language', () => {
  const user: AuthUser = { id: 1, username: 'user', role: 1 }

  test('prefers the explicit user language', () => {
    expect(
      getSavedLanguage({
        ...user,
        language: 'ja',
        setting: { language: 'fr' },
      })
    ).toBe('ja')
  })

  test('reads object and JSON string settings', () => {
    expect(getSavedLanguage({ ...user, setting: { language: 'fr' } })).toBe(
      'fr'
    )
    expect(getSavedLanguage({ ...user, setting: '{"language":"ru"}' })).toBe(
      'ru'
    )
  })

  test('ignores malformed and non-string setting languages', () => {
    expect(getSavedLanguage({ ...user, setting: '{' })).toBe(undefined)
    expect(getSavedLanguage({ ...user, setting: { language: 123 } })).toBe(
      undefined
    )
  })
})

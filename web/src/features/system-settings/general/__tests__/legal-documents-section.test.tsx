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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import {
  PRIVACY_POLICY_DRAFT,
  USER_AGREEMENT_DRAFT,
} from '../legal-document-drafts'
import { LegalDocumentsSection } from '../legal-documents-section'

function Fixture({
  userAgreement = '',
  privacyPolicy = '',
}: {
  userAgreement?: string
  privacyPolicy?: string
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)

  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <LegalDocumentsSection
          defaultValues={{ userAgreement, privacyPolicy }}
        />
      </SettingsPageProvider>
    </>
  )
}

async function renderSettings(
  defaultValues?: Partial<{ userAgreement: string; privacyPolicy: string }>
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  render(
    <QueryClientProvider client={queryClient}>
      <Fixture {...defaultValues} />
    </QueryClientProvider>
  )

  return screen.findByRole('textbox', { name: 'User Agreement' })
}

beforeEach(() => {
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

test('loads and publishes the editable user agreement and privacy drafts', async () => {
  const user = userEvent.setup()
  const agreement = await renderSettings()
  const privacy = screen.getByRole('textbox', { name: 'Privacy Policy' })

  await user.click(
    screen.getByRole('button', { name: 'Load user agreement draft' })
  )
  await user.click(
    screen.getByRole('button', { name: 'Load privacy policy draft' })
  )

  expect(agreement).toHaveValue(USER_AGREEMENT_DRAFT)
  expect(privacy).toHaveValue(PRIVACY_POLICY_DRAFT)

  await user.click(screen.getByRole('button', { name: 'Save Changes' }))

  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
  const savedOptions = vi.mocked(api.put).mock.calls.map((call) => call[1])
  expect(savedOptions).toContainEqual({
    key: 'legal.user_agreement',
    value: expect.stringContaining('光年以内用户协议'),
  })
  expect(savedOptions).toContainEqual({
    key: 'legal.privacy_policy',
    value: expect.stringContaining('光年以内隐私政策'),
  })
})

test('empty documents remain unpublished', async () => {
  const user = userEvent.setup()
  const agreement = await renderSettings({ userAgreement: 'Published terms' })
  fireEvent.change(agreement, { target: { value: '' } })
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))

  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'legal.user_agreement',
    value: '',
  })
})

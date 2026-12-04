import { useTranslation } from 'react-i18next'

import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useAuthStore } from '@/stores/auth-store'

import type { useProjectScope, WorkspaceChoice } from './use-project-scope'
import { workspaceAccountName } from './workspace-account-name'

export function WorkspaceAccountPicker({
  scope,
  onChange,
  managedOnly = false,
}: {
  scope: ReturnType<typeof useProjectScope>
  onChange?: (account: WorkspaceChoice) => void
  managedOnly?: boolean
}) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const choices = scope.choices.data?.filter(
    (item) => !managedOnly || item.role === 'owner' || item.role === 'admin'
  )
  if (!choices?.length) return null
  const chosen =
    scope.accountId ?? choices.find((item) => item.role === 'owner')?.id
  if (
    choices.length === 1 &&
    choices[0].id === chosen &&
    !scope.workspace.isError
  ) {
    return null
  }
  const roleNames = {
    owner: t('Owner'),
    admin: t('Administrator'),
    member: t('Member'),
  }
  return (
    <label className='grid gap-1 text-sm'>
      {t('Workspaces')}
      <NativeSelect
        value={chosen ?? ''}
        onChange={(event) => {
          const next = choices.find(
            (item) => item.id === Number(event.target.value)
          )
          if (!next) return
          onChange?.(next)
          scope.select(next.role === 'owner' ? undefined : next.id)
        }}
      >
        {!choices.some((item) => item.id === chosen) && (
          <NativeSelectOption value=''>
            {t('Account not found')}
          </NativeSelectOption>
        )}
        {choices.map((item) => (
          <NativeSelectOption key={item.id} value={item.id}>
            {workspaceAccountName(
              item,
              t('Unnamed account'),
              item.role === 'owner' ? user : null
            )}{' '}
            · {roleNames[item.role]} #{item.id}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  )
}

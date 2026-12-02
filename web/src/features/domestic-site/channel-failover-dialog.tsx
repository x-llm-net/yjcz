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

import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { getPolicyConfig } from '@/features/system-settings/request-policies/api'
import { useSavePolicy } from '@/features/system-settings/request-policies/use-save-policy'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { ConsoleDialog, FormActions } from './console-ui'

export function ChannelFailoverDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const id = useId()
  const [enabled, setEnabled] = useState<boolean>()
  const query = useQuery({
    queryKey: ['request-policy'],
    queryFn: getPolicyConfig,
  })
  const mutation = useSavePolicy()
  const wasEnabled = Number(query.data?.options.RetryTimes) > 0
  const checked = enabled ?? wasEnabled

  return (
    <ConsoleDialog
      open
      close={() => {
        if (!mutation.isPending) onClose()
      }}
      title={t('Channel failover')}
      description={t(
        'Try an eligible backup for the same model when the preferred channel encounters a retryable failure. This setting applies across the site.'
      )}
    >
      {query.isPending && <p role='status'>{t('Loading…')}</p>}
      {query.isError && (
        <div role='alert' className='space-y-3'>
          <p>{getServerErrorMessage(query.error)}</p>
          <Button variant='outline' onClick={() => void query.refetch()}>
            {t('Retry')}
          </Button>
        </div>
      )}
      {query.isSuccess && (
        <form
          className='space-y-4'
          onSubmit={(event) => {
            event.preventDefault()
            if (mutation.isPending) return
            if (checked === wasEnabled) {
              onClose()
              return
            }
            mutation.mutate(
              { RetryTimes: checked ? '1' : '0' },
              { onSuccess: onClose }
            )
          }}
        >
          <div className='flex items-center justify-between gap-3 rounded-lg border p-4'>
            <Label htmlFor={id}>{t('Automatic failover')}</Label>
            <Switch
              id={id}
              checked={checked}
              onCheckedChange={setEnabled}
              disabled={mutation.isPending}
            />
          </div>
          {mutation.error && (
            <p role='alert' className='text-destructive text-sm'>
              {getServerErrorMessage(mutation.error)}
            </p>
          )}
          <FormActions
            close={onClose}
            save={t('Save changes')}
            pending={mutation.isPending}
          />
        </form>
      )}
    </ConsoleDialog>
  )
}

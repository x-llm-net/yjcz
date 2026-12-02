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

import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Form } from '@/components/ui/form'
import {
  getPolicyConfig,
  type PolicyConfig,
} from '@/features/system-settings/request-policies/api'
import { RetrySection } from '@/features/system-settings/request-policies/retry-section'
import {
  createRoutingPolicySchema,
  routingPolicyFormValues,
  type RoutingPolicyFormValues,
} from '@/features/system-settings/request-policies/routing-form'
import { useSavePolicy } from '@/features/system-settings/request-policies/use-save-policy'
import { parseHttpStatusCodeRules } from '@/lib/http-status-code-rules'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { ConsoleDialog, FormActions } from './console-ui'

export function ChannelFailoverDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['request-policy'],
    queryFn: getPolicyConfig,
  })
  const mutation = useSavePolicy()

  return (
    <ConsoleDialog
      open
      close={() => {
        if (!mutation.isPending) onClose()
      }}
      title={t('Channel failover')}
      description={t(
        'Retry settings apply across the site. Set maximum retries to 0 to turn them off.'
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
        <ChannelFailoverForm
          config={query.data}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={onClose}
          onSave={(options) => mutation.mutate(options, { onSuccess: onClose })}
        />
      )}
    </ConsoleDialog>
  )
}

function ChannelFailoverForm({
  config,
  pending,
  error,
  onClose,
  onSave,
}: {
  config: PolicyConfig
  pending: boolean
  error: Error | null
  onClose: () => void
  onSave: (options: Record<string, string>) => void
}) {
  const { t } = useTranslation()
  const form = useForm<RoutingPolicyFormValues>({
    defaultValues: routingPolicyFormValues(config.options),
    resolver: zodResolver(createRoutingPolicySchema(t)),
  })
  const { dirtyFields } = form.formState
  const submit = form.handleSubmit((values) => {
    const options: Record<string, string> = {}
    if (dirtyFields.RetryTimes) {
      options.RetryTimes = String(values.RetryTimes)
    }
    if (dirtyFields.AutomaticRetryStatusCodes) {
      options.AutomaticRetryStatusCodes = parseHttpStatusCodeRules(
        values.AutomaticRetryStatusCodes
      ).normalized
    }
    if (Object.keys(options).length === 0) {
      onClose()
      return
    }
    onSave(options)
  })

  return (
    <Form {...form}>
      <form onSubmit={submit} className='space-y-4'>
        <p className='text-muted-foreground text-sm'>
          {t(
            'For failover, enable two channels for the same model and group. Give the primary channel a higher priority.'
          )}
        </p>
        <fieldset disabled={pending}>
          <RetrySection />
        </fieldset>
        {error && (
          <p role='alert' className='text-destructive text-sm'>
            {getServerErrorMessage(error)}
          </p>
        )}
        <FormActions
          close={onClose}
          save={t('Save changes')}
          pending={pending}
        />
      </form>
    </Form>
  )
}

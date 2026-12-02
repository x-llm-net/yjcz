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

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { ConsoleDialog } from './console-ui'

type ModelRoute = {
  model: string
  primary_id: number
  backup_id: number
}

type ModelRouting = ModelRoute & {
  channels: { id: number; name: string }[]
}

const endpoint = '/api/domestic/admin/model-routing'

export function ModelRoutingDialog({
  userId,
  onClose,
}: {
  userId: number
  onClose: () => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const client = useQueryClient()
  const [modelName, setModelName] = useState('')
  const queryKey = ['domestic-model-routing', userId]
  const query = useQuery({
    queryKey,
    queryFn: async () =>
      requireServerSuccess(
        (await api.get<{ success: boolean; data: ModelRouting[] }>(endpoint))
          .data
      ).data,
  })
  const save = useMutation({
    mutationFn: async (rule: ModelRoute) =>
      requireServerSuccess(
        (await api.put<{ success: boolean; data: ModelRoute }>(endpoint, rule))
          .data
      ).data,
    onSuccess: (rule) => {
      client.setQueryData<ModelRouting[]>(queryKey, (rows) =>
        rows?.map((row) =>
          row.model === rule.model ? { ...row, ...rule } : row
        )
      )
      void client.invalidateQueries({ queryKey })
      toast.success(t('Saved successfully'))
    },
    meta: { errorToast: false },
  })
  const rows = query.data ?? []
  const row = rows.find((item) => item.model === modelName)
  const modelOptions = rows.map(({ model }) => ({ value: model, label: model }))

  return (
    <ConsoleDialog
      open
      close={() => {
        if (!save.isPending) onClose()
      }}
      title={t('Model routing')}
      description={t(
        'Choose which channel to use first and which to try if it fails.'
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
      {query.isSuccess && rows.length === 0 && (
        <p className='text-muted-foreground text-sm'>
          {t('No eligible text models')}
        </p>
      )}
      {query.isSuccess && rows.length > 0 && (
        <div className='grid gap-4'>
          <div className='grid gap-2'>
            <Label htmlFor={id}>{t('Model')}</Label>
            <Select
              items={modelOptions}
              value={modelName || null}
              disabled={save.isPending}
              onValueChange={(value) => {
                setModelName(value ?? '')
                save.reset()
              }}
            >
              <SelectTrigger id={id} className='w-full'>
                <SelectValue placeholder={t('Select model')} />
              </SelectTrigger>
              <SelectContent
                className='domestic-channel-popup'
                alignItemWithTrigger={false}
              >
                {modelOptions.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {row && (
            <ModelChannelChoices
              key={JSON.stringify([row.model, row.primary_id, row.backup_id])}
              row={row}
              pending={save.isPending}
              onClose={onClose}
              onSave={(rule) => save.mutate(rule)}
            />
          )}
          {save.error && (
            <p className='text-destructive text-sm' role='alert'>
              {getServerErrorMessage(save.error)}
            </p>
          )}
        </div>
      )}
    </ConsoleDialog>
  )
}

function ModelChannelChoices({
  row,
  pending,
  onClose,
  onSave,
}: {
  row: ModelRouting
  pending: boolean
  onClose: () => void
  onSave: (rule: ModelRoute) => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [primary, setPrimary] = useState(row.primary_id)
  const [backup, setBackup] = useState(row.backup_id)
  const options = row.channels.map(({ id: channelId, name }) => ({
    value: String(channelId),
    label: name,
  }))
  const backups = options.filter(({ value }) => Number(value) !== primary)
  const validPrimary = options.some(({ value }) => Number(value) === primary)
  const validBackup =
    backup === 0 || backups.some(({ value }) => Number(value) === backup)
  const changed = primary !== row.primary_id || backup !== row.backup_id
  const canSave = changed && validPrimary && validBackup

  return (
    <form
      className='grid gap-4'
      onSubmit={(event) => {
        event.preventDefault()
        if (canSave && !pending) {
          onSave({ model: row.model, primary_id: primary, backup_id: backup })
        }
      }}
    >
      <div className='grid gap-2'>
        <Label htmlFor={`${id}-primary`}>{t('Preferred channel')}</Label>
        <Select
          items={options}
          value={validPrimary ? String(primary) : null}
          disabled={pending || !options.length}
          onValueChange={(value) => {
            const next = Number(value)
            setPrimary(next)
            if (next === backup) setBackup(0)
          }}
        >
          <SelectTrigger id={`${id}-primary`} className='w-full'>
            <SelectValue
              placeholder={t(
                options.length ? 'Select channel' : 'No eligible channels'
              )}
            />
          </SelectTrigger>
          <SelectContent
            className='domestic-channel-popup'
            alignItemWithTrigger={false}
          >
            {options.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className='grid gap-2'>
        <Label htmlFor={`${id}-backup`}>{t('Backup channel')}</Label>
        <Select
          items={[{ value: '0', label: t('None') }, ...backups]}
          value={validBackup ? String(backup) : null}
          disabled={pending || !validPrimary || !backups.length}
          onValueChange={(value) => setBackup(Number(value))}
        >
          <SelectTrigger id={`${id}-backup`} className='w-full'>
            <SelectValue placeholder={t('Select channel')}>
              {!backups.length ? t('No backup channel available') : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent
            className='domestic-channel-popup'
            alignItemWithTrigger={false}
          >
            <SelectItem value='0'>{t('None')}</SelectItem>
            {backups.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {row.primary_id > 0 && (
        <Button
          type='button'
          variant='outline'
          className='justify-self-start'
          disabled={pending}
          onClick={() =>
            onSave({ model: row.model, primary_id: 0, backup_id: 0 })
          }
        >
          {t('Restore default routing')}
        </Button>
      )}
      <DialogFooter>
        <Button
          type='button'
          variant='outline'
          disabled={pending}
          onClick={onClose}
        >
          {t('Cancel')}
        </Button>
        <Button
          type='submit'
          className='dc-primary'
          disabled={pending || !canSave}
        >
          {t('Save changes')}
        </Button>
      </DialogFooter>
    </form>
  )
}

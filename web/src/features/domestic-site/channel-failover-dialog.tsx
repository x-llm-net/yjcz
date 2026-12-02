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
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
  backup_ids: number[] | null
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
      description={t('Set a preferred channel and the order of its backups.')}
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
              key={JSON.stringify([row.model, row.primary_id, row.backup_ids])}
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
  const [backups, setBackups] = useState(row.backup_ids ?? [])
  const options = row.channels.map(({ id: channelId, name }) => ({
    value: String(channelId),
    label: name,
  }))
  const available = options.filter(({ value }) => {
    const channelId = Number(value)
    return channelId !== primary && !backups.includes(channelId)
  })
  const validPrimary = row.channels.some((channel) => channel.id === primary)
  const validBackups = backups.every((channelId) =>
    row.channels.some((channel) => channel.id === channelId)
  )
  const savedBackups = row.backup_ids ?? []
  const changed =
    primary !== row.primary_id ||
    backups.length !== savedBackups.length ||
    backups.some((channelId, index) => channelId !== savedBackups[index])
  const canSave = changed && validPrimary && validBackups

  function moveBackup(index: number, direction: -1 | 1) {
    setBackups((current) => {
      const reordered = [...current]
      const target = index + direction
      if (target < 0 || target >= current.length) return current
      reordered[index] = current[target]
      reordered[target] = current[index]
      return reordered
    })
  }

  return (
    <form
      className='grid gap-4'
      onSubmit={(event) => {
        event.preventDefault()
        if (canSave && !pending) {
          onSave({ model: row.model, primary_id: primary, backup_ids: backups })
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
            setBackups((current) =>
              current.filter((channelId) => channelId !== next)
            )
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
      <section className='grid gap-2' aria-labelledby={`${id}-backups`}>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h3 id={`${id}-backups`} className='font-medium'>
            {t('Backup channels')}
          </h3>
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={pending || !validPrimary || available.length === 0}
              render={<Button type='button' variant='outline' size='sm' />}
            >
              <Plus aria-hidden='true' />
              {t('Add backup channel')}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align='end'
              className='domestic-channel-popup w-max max-w-[min(20rem,90vw)]'
            >
              <DropdownMenuGroup>
                {available.map(({ value, label }) => (
                  <DropdownMenuItem
                    key={value}
                    onClick={() =>
                      setBackups((current) => [...current, Number(value)])
                    }
                  >
                    {label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {backups.length > 0 && (
          <ol className='grid gap-1'>
            {backups.map((channelId, index) => {
              const channel = row.channels.find((item) => item.id === channelId)
              const name = channel?.name ?? `#${channelId}`
              return (
                <li
                  key={channelId}
                  className='flex items-center gap-2 rounded-md border px-2 py-1'
                >
                  <span className='text-muted-foreground tabular-nums'>
                    {index + 1}.
                  </span>
                  <span className='min-w-0 grow break-words'>
                    {name}
                    {!channel && ` · ${t('Channel unavailable')}`}
                  </span>
                  <div className='flex shrink-0 items-center'>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('Move {{name}} up', { name })}
                      disabled={pending || index === 0}
                      onClick={() => moveBackup(index, -1)}
                    >
                      <ArrowUp aria-hidden='true' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('Move {{name}} down', { name })}
                      disabled={pending || index === backups.length - 1}
                      onClick={() => moveBackup(index, 1)}
                    >
                      <ArrowDown aria-hidden='true' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('Remove backup channel {{name}}', { name })}
                      disabled={pending}
                      onClick={() =>
                        setBackups((current) =>
                          current.filter((id) => id !== channelId)
                        )
                      }
                    >
                      <X aria-hidden='true' />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        {validPrimary && available.length === 0 && (
          <p className='text-muted-foreground text-sm'>
            {t(
              'Enable another channel that supports this model to add more backups.'
            )}
          </p>
        )}
      </section>
      {row.primary_id > 0 && (
        <Button
          type='button'
          variant='outline'
          className='justify-self-start'
          disabled={pending}
          onClick={() =>
            onSave({ model: row.model, primary_id: 0, backup_ids: [] })
          }
        >
          {t('Restore default routing')}
        </Button>
      )}
      <DialogFooter>
        <div className='grid grid-cols-2 gap-2'>
          <Button
            type='button'
            variant='outline'
            size='lg'
            className='min-w-24 rounded-[6px]'
            disabled={pending}
            onClick={onClose}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            size='lg'
            className='dc-primary min-w-24'
            disabled={pending || !canSave}
          >
            {t('Save changes')}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}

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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Building2, CircleUserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { PageTitle, Panel } from './console-ui'
import { useProjectScope, type WorkspaceChoice } from './use-project-scope'

const avatarMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']
const avatarSizeLimit = 10 * 1024 * 1024
const avatarSide = 128
type Workspace = NonNullable<
  ReturnType<typeof useProjectScope>['workspace']['data']
>
type Account = Workspace['account']

async function prepareAvatar(file: File): Promise<string> {
  if (!avatarMimes.includes(file.type) || file.size > avatarSizeLimit) {
    throw new Error('Invalid avatar file')
  }
  const url = URL.createObjectURL(file)
  try {
    // Decode files as images and send only the rendered pixels to the server.
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth, naturalHeight } = image
    const side = Math.min(naturalWidth, naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = avatarSide
    canvas.height = avatarSide
    const context = canvas.getContext('2d')
    if (!context || !side) throw new Error('Failed to decode avatar')
    context.drawImage(
      image,
      (naturalWidth - side) / 2,
      (naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      avatarSide,
      avatarSide
    )
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function DomesticWorkspaceProfile({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const scope = useProjectScope(userId, false)
  const { workspace, choices } = scope
  const account = workspace.data?.account
  const membership = workspace.data?.membership
  const choice = choices.data?.find((item) => item.id === account?.id)
  const accountName =
    account?.name ||
    choice?.company_name ||
    (account?.kind === 'enterprise' ? t('Enterprise') : t('Individual'))
  return (
    <section className='dc mx-auto w-full max-w-5xl'>
      <p className='text-muted-foreground mb-2 text-sm'>
        {t('Account management')} <span aria-hidden='true'>›</span>{' '}
        {t('Basic Information')}
      </p>
      <PageTitle title={t('Basic Information')} />
      {workspace.isPending && <p role='status'>{t('Loading…')}</p>}
      {workspace.isError && (
        <Panel>
          <p role='alert'>
            {getServerErrorMessage(workspace.error, t('Account not found'))}
          </p>
          <Button variant='outline' onClick={() => void workspace.refetch()}>
            {t('Retry')}
          </Button>
        </Panel>
      )}
      {account && workspace.isSuccess && (
        <AccountProfileForm
          key={`${userId}/${account.id}`}
          account={account}
          accountName={accountName}
          userId={userId}
          editable={scope.isOwner || membership?.role === 'admin'}
        />
      )}
    </section>
  )
}

function AccountProfileForm({
  account,
  accountName,
  userId,
  editable,
}: {
  account: Account
  accountName: string
  userId: number
  editable: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draftName, setDraftName] = useState<string>()
  const [draftAvatar, setDraftAvatar] = useState<string>()
  const [avatarPending, setAvatarPending] = useState(false)
  const [avatarError, setAvatarError] = useState(false)
  const name = draftName ?? accountName
  const avatar = draftAvatar ?? account.avatar ?? ''
  const trimmed = name.trim()
  const nameChanged = draftName !== undefined && trimmed !== accountName.trim()
  const validName =
    !nameChanged ||
    (trimmed !== '' && [...trimmed].length <= 64 && !/\p{Cc}/u.test(name))
  const avatarChanged =
    draftAvatar !== undefined && draftAvatar !== (account.avatar ?? '')
  const changed = nameChanged || avatarChanged
  const Icon = account.kind === 'enterprise' ? Building2 : CircleUserRound
  const save = useMutation({
    mutationFn: async (payload: { name?: string; avatar?: string }) => {
      const { data } = await api.patch<{ success: boolean; data?: Account }>(
        `/api/domestic/workspaces/${account.id}`,
        payload,
        { skipErrorHandler: true }
      )
      const updated = requireServerSuccess(data).data
      if (!updated || updated.id !== account.id) {
        throw new Error('Missing account profile')
      }
      return updated
    },
    onSuccess: (updated) => {
      for (const key of [
        ['domestic-workspace', userId],
        ['domestic-scoped-workspace', userId, updated.id],
      ]) {
        queryClient.setQueryData<Workspace>(key, (current) =>
          current?.account.id === updated.id
            ? { ...current, account: updated }
            : current
        )
      }
      queryClient.setQueryData<WorkspaceChoice[]>(
        ['domestic-workspaces', userId],
        (choices) =>
          choices?.map((choice) =>
            choice.id === updated.id
              ? { ...choice, name: updated.name }
              : choice
          )
      )
      setDraftName(undefined)
      setDraftAvatar(undefined)
    },
    meta: { errorToast: false },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (editable && validName && changed && !avatarPending && !save.isPending) {
      save.mutate({
        ...(nameChanged && { name: trimmed }),
        ...(avatarChanged && { avatar: draftAvatar }),
      })
    }
  }

  return (
    <Panel>
      <h2 className='mb-6 text-lg font-semibold'>{t('Account information')}</h2>
      <form className='grid max-w-xl gap-6' onSubmit={submit}>
        <div className='grid justify-items-start gap-2'>
          <span className='text-muted-foreground text-sm'>
            {t('Account avatar')}
          </span>
          <Avatar className='size-16 rounded-xl'>
            {avatar && (
              <AvatarImage
                src={avatar}
                alt={t('Account avatar')}
                className='rounded-xl'
              />
            )}
            <AvatarFallback className='rounded-xl'>
              <Icon aria-hidden='true' />
            </AvatarFallback>
          </Avatar>
          {editable && (
            <>
              <Input
                className='max-w-xs'
                type='file'
                accept={avatarMimes.join(',')}
                aria-label={t('Upload account avatar')}
                aria-describedby='domestic-avatar-formats'
                disabled={avatarPending || save.isPending}
                onChange={async (event) => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ''
                  if (!file) return
                  save.reset()
                  setAvatarPending(true)
                  setAvatarError(false)
                  try {
                    setDraftAvatar(await prepareAvatar(file))
                  } catch {
                    setAvatarError(true)
                  } finally {
                    setAvatarPending(false)
                  }
                }}
              />
              <p
                id='domestic-avatar-formats'
                className='text-muted-foreground text-sm'
              >
                {t('JPG, PNG, WebP or SVG up to 10 MB.')}
              </p>
              {avatarError && <p role='alert'>{t('Failed to load image')}</p>}
              {avatar && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={avatarPending || save.isPending}
                  onClick={() => {
                    save.reset()
                    setAvatarError(false)
                    setDraftAvatar('')
                  }}
                >
                  {t('Remove')}
                </Button>
              )}
            </>
          )}
        </div>
        <label className='grid gap-2 text-sm'>
          {t('Account name')}
          <Input
            value={name}
            readOnly={!editable}
            required
            aria-invalid={editable && !validName}
            disabled={save.isPending}
            onChange={(event) => {
              save.reset()
              setDraftName(event.target.value)
            }}
          />
        </label>
        <div className='grid gap-2 text-sm'>
          <span>{t('Account ID')}</span>
          <div className='bg-muted/55 flex items-center justify-between gap-2 rounded-md px-3 py-1.5'>
            <code>{account.id}</code>
            <CopyButton
              value={String(account.id)}
              size='sm'
              aria-label={t('Copy account ID')}
            >
              {t('Copy')}
            </CopyButton>
          </div>
        </div>
        {save.isError && (
          <p role='alert'>{getServerErrorMessage(save.error)}</p>
        )}
        {save.isSuccess && <p role='status'>{t('Saved successfully')}</p>}
        {editable && (
          <div>
            <Button
              className='dc-primary'
              type='submit'
              disabled={
                !changed || !validName || avatarPending || save.isPending
              }
            >
              {save.isPending ? t('Saving…') : t('Save changes')}
            </Button>
          </div>
        )}
      </form>
    </Panel>
  )
}

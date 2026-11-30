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
import { Building2, CircleUserRound, ImagePlus } from 'lucide-react'
import {
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react'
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
import { useAuthStore } from '@/stores/auth-store'

import { PageTitle, Panel } from './console-ui'
import { useProjectScope, type WorkspaceChoice } from './use-project-scope'
import { workspaceAccountName } from './workspace-account-name'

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
  const user = useAuthStore((state) => state.auth.user)
  const account = workspace.data?.account
  const membership = workspace.data?.membership
  const choice = choices.data?.find((item) => item.id === account?.id)
  return (
    <section className='dc w-full max-w-5xl'>
      <PageTitle title={t('Basic Information')} />
      {workspace.isPending && (
        <Panel>
          <p role='status'>{t('Loading…')}</p>
        </Panel>
      )}
      {workspace.isError && (
        <Panel className='flex flex-wrap items-center justify-between gap-3'>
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
          accountName={workspaceAccountName(
            { ...choice, ...account, name: account.name || choice?.name },
            t('Unnamed account'),
            scope.isOwner && user?.id === userId ? user : null
          )}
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
  const avatarInput = useRef<HTMLInputElement>(null)
  const avatarFormatsId = useId()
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

  async function selectAvatar(event: ChangeEvent<HTMLInputElement>) {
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
  }

  return (
    <Panel className='overflow-hidden !p-0'>
      <header className='flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 sm:px-7 sm:py-5'>
        <h2>{t('Account information')}</h2>
        <span className='bg-secondary text-secondary-foreground inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium'>
          <Icon className='size-3.5' aria-hidden='true' />
          {account.kind === 'enterprise' ? t('Enterprise') : t('Individual')}
        </span>
      </header>
      <form onSubmit={submit}>
        <div className='grid gap-6 px-5 py-6 sm:px-7 sm:py-7'>
          <div className='grid gap-2'>
            <span className='text-sm font-medium'>{t('Account avatar')}</span>
            <div className='flex flex-wrap items-center gap-4'>
              <Avatar className='domestic-account-avatar size-16 rounded-2xl'>
                {avatar && (
                  <AvatarImage src={avatar} alt={t('Account avatar')} />
                )}
                <AvatarFallback className='rounded-2xl'>
                  <Icon aria-hidden='true' />
                </AvatarFallback>
              </Avatar>
              {editable && (
                <div className='grid min-w-0 gap-2'>
                  <input
                    ref={avatarInput}
                    hidden
                    type='file'
                    accept={avatarMimes.join(',')}
                    aria-label={t('Upload account avatar')}
                    disabled={avatarPending || save.isPending}
                    onChange={selectAvatar}
                  />
                  <div className='flex flex-wrap items-center gap-2'>
                    <Button
                      type='button'
                      variant='outline'
                      aria-describedby={avatarFormatsId}
                      onClick={() => avatarInput.current?.click()}
                      disabled={avatarPending || save.isPending}
                    >
                      <ImagePlus aria-hidden='true' />
                      {t('Upload account avatar')}
                    </Button>
                    {avatar && (
                      <Button
                        type='button'
                        variant='ghost'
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
                  </div>
                  <p
                    id={avatarFormatsId}
                    className='text-muted-foreground text-xs'
                  >
                    {t('JPG, PNG, WebP or SVG up to 10 MB.')}
                  </p>
                  {avatarPending && <p role='status'>{t('Loading…')}</p>}
                  {avatarError && (
                    <p className='text-destructive text-sm' role='alert'>
                      {t('Failed to load image')}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className='grid items-start gap-5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'>
            <label className='grid gap-2 text-sm font-medium'>
              {t('Account name')}
              <Input
                className='h-10 font-normal'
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
              <span className='font-medium'>{t('Account ID')}</span>
              <div className='bg-muted flex min-h-10 items-center justify-between gap-2 rounded-lg border px-3'>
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
          </div>
          {save.isError && (
            <p className='text-destructive' role='alert'>
              {getServerErrorMessage(save.error)}
            </p>
          )}
        </div>
        {editable && (
          <footer className='bg-muted/60 flex flex-wrap items-center justify-end gap-3 border-t px-5 py-4 sm:px-7'>
            {save.isSuccess && (
              <p className='text-success' role='status'>
                {t('Saved successfully')}
              </p>
            )}
            <Button
              type='submit'
              disabled={
                !changed || !validName || avatarPending || save.isPending
              }
            >
              {save.isPending ? t('Saving…') : t('Save changes')}
            </Button>
          </footer>
        )}
      </form>
    </Panel>
  )
}

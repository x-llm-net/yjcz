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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { ConsoleDialog } from './console-ui'

type GrantRole = '' | 'member' | 'admin'
type ProjectMember = {
  user_id: number
  username: string
  role: GrantRole | 'owner'
  account_role?: 'owner' | 'admin' | 'member'
}

export function ProjectAccess(props: {
  userId: number
  projectId: number
  projectName: string
  isDefaultProject: boolean
  canManageProjectAdmins: boolean
}) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const [open, setOpen] = useState(false)
  const [remove, setRemove] = useState<ProjectMember>()
  const path = `/api/domestic/projects/${props.projectId}/members`
  const queryKey = ['domestic-project-members', props.userId, props.projectId]
  const list = useQuery({
    queryKey,
    enabled: open,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        data: ProjectMember[]
      }>(path, { signal, skipErrorHandler: true })
      return requireServerSuccess(data).data
    },
  })
  const change = useMutation({
    retry: false,
    mutationFn: async ({
      userId,
      role,
    }: {
      userId: number
      role: GrantRole
    }) => {
      const url = `${path}/${userId}`
      const response = role
        ? await api.put(url, { role }, { skipErrorHandler: true })
        : await api.delete(url, { skipErrorHandler: true })
      requireServerSuccess(response.data)
    },
    onSuccess: async () => {
      setRemove(undefined)
      await cache.invalidateQueries({ queryKey })
    },
  })
  const roles = {
    '': t('No project access', { defaultValue: '无项目权限' }),
    member: t('Member'),
    admin: t('Administrator'),
    owner: t('Owner'),
  }
  return (
    <>
      <Button
        variant='outline'
        size='sm'
        onClick={() => {
          change.reset()
          setOpen(true)
        }}
      >
        {t('Project members')}
      </Button>
      <ConsoleDialog
        open={open}
        close={() => {
          if (!change.isPending) setOpen(false)
        }}
        title={t('Project members')}
        description={props.projectName}
      >
        {list.isLoading && <p role='status'>{t('Loading…')}</p>}
        {list.isError && (
          <p role='alert'>
            {getServerErrorMessage(list.error)}{' '}
            <Button
              variant='outline'
              size='sm'
              onClick={() => void list.refetch()}
            >
              {t('Retry')}
            </Button>
          </p>
        )}
        {list.isSuccess && (
          <ul className='grid max-h-[55vh] gap-2 overflow-y-auto'>
            {list.data.map((member) => (
              <li
                key={member.user_id}
                className='flex flex-wrap items-center justify-between gap-2 border-b py-2'
              >
                <span>{member.username}</span>
                {member.account_role === 'admin' ||
                member.role === 'owner' ||
                (member.role === 'admin' && !props.canManageProjectAdmins) ? (
                  <span>{roles[member.role]}</span>
                ) : (
                  <NativeSelect
                    aria-label={t('Project role for {{username}}', {
                      defaultValue: '{{username}} 的项目角色',
                      username: member.username,
                    })}
                    size='sm'
                    value={member.role}
                    disabled={change.isPending}
                    onChange={(event) => {
                      const role = event.target.value
                      change.reset()
                      if (role === '' && !props.isDefaultProject) {
                        setRemove(member)
                      }
                      if (
                        role === 'member' ||
                        (role === 'admin' && props.canManageProjectAdmins)
                      ) {
                        change.mutate({ userId: member.user_id, role })
                      }
                    }}
                  >
                    {!props.isDefaultProject && (
                      <NativeSelectOption value=''>
                        {roles['']}
                      </NativeSelectOption>
                    )}
                    <NativeSelectOption value='member'>
                      {roles.member}
                    </NativeSelectOption>
                    {props.canManageProjectAdmins && (
                      <NativeSelectOption value='admin'>
                        {roles.admin}
                      </NativeSelectOption>
                    )}
                  </NativeSelect>
                )}
              </li>
            ))}
          </ul>
        )}
        {change.isError && !remove && (
          <p role='alert'>{getServerErrorMessage(change.error)}</p>
        )}
      </ConsoleDialog>
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(value) => {
          if (!value && !change.isPending) {
            setRemove(undefined)
            change.reset()
          }
        }}
        destructive
        isLoading={change.isPending}
        title={t('Remove member?')}
        desc={`${props.projectName} · ${remove?.username ?? ''}`}
        confirmText={t('Remove')}
        handleConfirm={() => {
          if (remove && !change.isPending) {
            change.mutate({ userId: remove.user_id, role: '' })
          }
        }}
      >
        {change.isError && (
          <p role='alert'>{getServerErrorMessage(change.error)}</p>
        )}
      </ConfirmDialog>
    </>
  )
}

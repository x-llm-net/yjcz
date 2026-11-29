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
import { FolderOpen, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { getUserProfile } from '@/features/profile/api'
import { api } from '@/lib/api'
import { formatLogQuota } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'

import { ConsoleDialog, FormActions, PageTitle, Panel } from './console-ui'
import { ProjectAccess } from './project-access'
import type { WorkspaceChoice } from './use-project-scope'

import './console-pages.css'

type Project = {
  id: number
  name: string
  description: string
  is_default: boolean
  project_role?: 'owner' | 'admin' | 'member'
}
type Workspace = {
  account: { id: number }
  membership?: { role: WorkspaceChoice['role'] }
  projects: Project[]
}
type Result<T> = { success: boolean; data?: T; message?: string }

async function readWorkspace<T>(path: string, signal: AbortSignal) {
  const response = await api.get<Result<T>>(path, {
    signal,
    skipErrorHandler: true,
  })
  const result = requireServerSuccess(response.data)
  if (!result.data) throw new Error('missing_workspace')
  return result.data
}

export function DomesticWorkspacePage({
  userId,
  projects,
}: {
  userId: number
  projects: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [chosenID, setChosenID] = useState<number>()
  const choices = useQuery({
    queryKey: ['domestic-workspaces', userId],
    enabled: projects,
    queryFn: ({ signal }) =>
      readWorkspace<WorkspaceChoice[]>('/api/domestic/workspaces', signal),
  })
  const selected =
    projects && choices.isSuccess
      ? (choices.data.find((choice) => choice.id === chosenID) ??
        choices.data.find((choice) => choice.role === 'owner'))
      : undefined
  const sharedID =
    selected && selected.role !== 'owner' ? selected.id : undefined
  const ownKey = ['domestic-workspace', userId]
  const workspaceKey = sharedID
    ? ['domestic-scoped-workspace', userId, sharedID]
    : ownKey
  const canReadWorkspace = !projects || !!selected
  const workspace = useQuery({
    queryKey: workspaceKey,
    enabled: canReadWorkspace,
    queryFn: ({ signal }) =>
      readWorkspace<Workspace>(
        sharedID
          ? `/api/domestic/workspaces/${sharedID}`
          : '/api/domestic/workspace',
        signal
      ),
  })
  const isEnterpriseAdmin =
    selected?.role === 'admin' && workspace.data?.membership?.role === 'admin'
  const canCreate =
    workspace.isSuccess && (selected?.role === 'owner' || isEnterpriseAdmin)
  const roleNames = {
    owner: t('Owner'),
    admin: t('Administrator'),
    member: t('Member'),
  }
  const profile = useQuery({
    queryKey: ['domestic-account-balance', userId],
    queryFn: async () => requireServerSuccess(await getUserProfile()).data,
    enabled: !projects,
  })
  const create = useMutation({
    mutationFn: async (accountId: number | undefined) => {
      const response = await api.post<Result<Project>>(
        accountId
          ? `/api/domestic/workspaces/${accountId}/projects`
          : '/api/domestic/projects',
        {
          name: name.trim(),
          description: description.trim(),
        },
        { skipErrorHandler: true }
      )
      return requireServerSuccess(response.data)
    },
    onSuccess: async (_data, accountId) => {
      setOpen(false)
      setName('')
      setDescription('')
      await queryClient.invalidateQueries({
        queryKey: accountId
          ? ['domestic-scoped-workspace', userId, accountId]
          : ownKey,
      })
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (canCreate && name.trim() && !create.isPending) create.mutate(sharedID)
  }

  return (
    <section className='dc'>
      <PageTitle
        title={
          projects
            ? t('Projects')
            : t('Account overview', { defaultValue: '账户概览' })
        }
      >
        {canCreate && (
          <Button
            className='dc-primary'
            onClick={() => {
              create.reset()
              setOpen(true)
            }}
          >
            <Plus aria-hidden='true' />
            {t('Create project', { defaultValue: '新建项目' })}
          </Button>
        )}
      </PageTitle>
      {projects && choices.isSuccess && choices.data.length > 1 && (
        <label className='grid gap-1 text-sm'>
          {t('Workspaces')}
          <NativeSelect
            value={selected?.id ?? ''}
            disabled={create.isPending}
            onChange={(event) => {
              setOpen(false)
              setName('')
              setDescription('')
              setChosenID(Number(event.target.value))
            }}
          >
            {choices.data.map((choice) => (
              <NativeSelectOption key={choice.id} value={choice.id}>
                {choice.company_name ||
                  (choice.kind === 'personal'
                    ? t('Individual')
                    : t('Enterprise'))}
                {' · '}
                {roleNames[choice.role]}
                {' #'}
                {choice.id}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      )}
      {((projects && choices.isPending) ||
        (canReadWorkspace && workspace.isPending)) && (
        <p role='status'>{t('Loading…')}</p>
      )}
      {((projects && (choices.isError || (choices.isSuccess && !selected))) ||
        (canReadWorkspace && workspace.isError)) && (
        <Panel>
          <p role='alert'>
            {t('Failed to access account workspace', {
              defaultValue: '无法读取账户和项目',
            })}
          </p>
          <Button
            variant='outline'
            onClick={() => {
              if (canReadWorkspace) void workspace.refetch()
              else void choices.refetch()
            }}
          >
            {t('Retry')}
          </Button>
        </Panel>
      )}
      {workspace.isSuccess && !projects && (
        <Panel>
          <dl className='dc-kv'>
            <dt>{t('Account ID', { defaultValue: '账户 ID' })}</dt>
            <dd>{workspace.data.account.id}</dd>
            <dt>{t('Projects')}</dt>
            <dd>{workspace.data.projects.length}</dd>
            <dt>{t('Available balance')}</dt>
            <dd>{profile.data ? formatLogQuota(profile.data.quota) : '—'}</dd>
          </dl>
          <Button
            variant='outline'
            render={<a href='/portal/account/projects' />}
          >
            {t('Projects')}
          </Button>
        </Panel>
      )}
      {selected && workspace.isSuccess && (
        <div className='dc-projects'>
          {workspace.data.projects.map((project) => (
            <article className='dc-project' key={project.id}>
              <div>
                <span className='dc-icon'>
                  <FolderOpen aria-hidden='true' />
                </span>
                <strong>
                  {project.is_default
                    ? t('Default project', { defaultValue: '默认项目' })
                    : project.name}
                </strong>
              </div>
              {project.description && <p>{project.description}</p>}
              {project.is_default && selected.kind === 'enterprise' && (
                <p>
                  {t('All enterprise members have access to this project.', {
                    defaultValue: '所有企业成员均可访问此项目。',
                  })}
                </p>
              )}
              <div className='mt-3 flex flex-wrap gap-2'>
                <Button
                  variant='outline'
                  size='sm'
                  render={
                    <a
                      href={`/portal/account/keys?account_id=${selected.id}&project_id=${project.id}`}
                    />
                  }
                >
                  {t('API Keys')}
                </Button>
                <Button
                  variant='outline'
                  size='sm'
                  render={
                    <a
                      href={`/portal/account/usage?account_id=${selected.id}&project_id=${project.id}`}
                    />
                  }
                >
                  {t('Usage analytics')}
                </Button>
                {selected.kind === 'enterprise' &&
                  project.is_default &&
                  canCreate && (
                    <Button
                      variant='outline'
                      size='sm'
                      render={
                        <a
                          href={`/portal/account/members?account_id=${selected.id}`}
                        />
                      }
                    >
                      {t('Members')}
                    </Button>
                  )}
                {selected.kind === 'enterprise' &&
                  !project.is_default &&
                  (selected.role === 'owner' ||
                    project.project_role === 'admin') && (
                    <ProjectAccess
                      userId={userId}
                      projectId={project.id}
                      projectName={project.name}
                      canManageProjectAdmins={
                        selected.role === 'owner' || isEnterpriseAdmin
                      }
                    />
                  )}
              </div>
            </article>
          ))}
        </div>
      )}
      <ConsoleDialog
        open={open && canCreate}
        close={() => {
          if (!create.isPending) setOpen(false)
        }}
        title={t('Create project', { defaultValue: '新建项目' })}
      >
        <form onSubmit={submit}>
          <label>
            {t('Project name', { defaultValue: '项目名称' })}
            <Input
              required
              maxLength={64}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            {t('Description')}
            <Textarea
              maxLength={300}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {create.isError && (
            <p role='alert'>
              {t(
                'Could not save the project. Check for a duplicate name and retry.',
                { defaultValue: '项目保存失败。请检查是否重名后重试。' }
              )}
            </p>
          )}
          <FormActions
            close={() => setOpen(false)}
            save={create.isPending ? t('Saving…') : t('Create')}
          />
        </form>
      </ConsoleDialog>
    </section>
  )
}

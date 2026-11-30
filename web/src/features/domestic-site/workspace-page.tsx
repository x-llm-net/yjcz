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
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { getUserProfile, updateUserProfile } from '@/features/profile/api'
import type { UserProfile } from '@/features/profile/types'
import { api } from '@/lib/api'
import { formatLogQuota } from '@/lib/format'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  ConsoleDialog,
  FormActions,
  PageTitle,
  Panel,
  SearchBox,
} from './console-ui'
import { ProjectAccess } from './project-access'
import { ProjectEditDialog } from './project-edit-dialog'
import {
  useProjectScopeLocation,
  type WorkspaceChoice,
} from './use-project-scope'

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

function canEditProjectMetadata(project: Project) {
  return (
    !project.is_default &&
    (project.project_role === 'owner' || project.project_role === 'admin')
  )
}

async function readWorkspace<T>(path: string, signal: AbortSignal) {
  const response = await api.get<Result<T>>(path, {
    signal,
    skipErrorHandler: true,
  })
  const result = requireServerSuccess(response.data)
  if (!result.data) throw new Error('missing_workspace')
  return result.data
}

function AccountDisplayName({ profile }: { profile: UserProfile }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<string | null>(null)
  const displayName = draft?.trim() ?? ''
  const length = [...displayName].length
  const valid = length > 0 && length <= 20
  const save = useMutation({
    mutationFn: async (value: string) =>
      requireServerSuccess(await updateUserProfile({ display_name: value })),
    onSuccess: (_data, value) => {
      const key = ['domestic-account-balance', profile.id]
      queryClient.setQueryData<UserProfile>(key, (current) =>
        current ? { ...current, display_name: value } : current
      )
      const auth = useAuthStore.getState().auth
      if (auth.user?.id === profile.id) {
        auth.setUser({ ...auth.user, display_name: value })
      }
      setDraft(null)
      void queryClient.invalidateQueries({ queryKey: key })
    },
    meta: { errorToast: false },
  })

  if (draft === null) {
    return (
      <div className='flex flex-wrap items-center gap-2'>
        <span className='wrap-anywhere'>{profile.display_name || '—'}</span>
        <Button
          size='sm'
          variant='outline'
          onClick={() => {
            save.reset()
            setDraft(profile.display_name ?? '')
          }}
        >
          {t('Edit')}
        </Button>
      </div>
    )
  }

  return (
    <form
      className='grid gap-2'
      onSubmit={(event) => {
        event.preventDefault()
        if (valid && !save.isPending) save.mutate(displayName)
      }}
    >
      <Input
        aria-label={t('Display Name')}
        aria-describedby='domestic-display-name-length'
        aria-invalid={!valid}
        required
        disabled={save.isPending}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <small id='domestic-display-name-length'>{length}/20</small>
      {save.isError && (
        <p role='alert'>
          {getServerErrorMessage(save.error, t('Failed to update profile'))}
        </p>
      )}
      <div className='flex gap-2'>
        <Button type='submit' size='sm' disabled={!valid || save.isPending}>
          {save.isPending ? t('Saving…') : t('Save')}
        </Button>
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={save.isPending}
          onClick={() => setDraft(null)}
        >
          {t('Cancel')}
        </Button>
      </div>
    </form>
  )
}

type WorkspacePageProps = {
  userId: number
  projects: boolean
}

export function DomesticWorkspacePage(props: WorkspacePageProps) {
  const scope = useProjectScopeLocation()
  return (
    <WorkspacePage
      key={props.projects ? scope.accountId : undefined}
      {...props}
      scope={scope}
    />
  )
}

function WorkspacePage({
  userId,
  projects,
  scope,
}: WorkspacePageProps & { scope: ReturnType<typeof useProjectScopeLocation> }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [search, setSearch] = useState('')
  const [editingProjectId, setEditingProjectId] = useState<number>()
  const choices = useQuery({
    queryKey: ['domestic-workspaces', userId],
    enabled: projects,
    queryFn: ({ signal }) =>
      readWorkspace<WorkspaceChoice[]>('/api/domestic/workspaces', signal),
  })
  const selected =
    projects && choices.isSuccess
      ? choices.data.find((choice) =>
          scope.accountId === undefined
            ? choice.role === 'owner'
            : choice.id === scope.accountId
        )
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
  const defaultProjectName = t('Default project', { defaultValue: '默认项目' })
  const searchQuery = search.trim().toLowerCase()
  const visibleProjects = (workspace.data?.projects ?? []).filter((project) => {
    const projectName = project.is_default ? defaultProjectName : project.name
    return !searchQuery || projectName.toLowerCase().includes(searchQuery)
  })
  const isEnterpriseAdmin =
    selected?.role === 'admin' && workspace.data?.membership?.role === 'admin'
  const editingProject = workspace.data?.projects.find(
    (project) =>
      project.id === editingProjectId && canEditProjectMetadata(project)
  )
  const canCreate =
    workspace.isSuccess && (selected?.role === 'owner' || isEnterpriseAdmin)
  const enterpriseId =
    canCreate && selected?.kind === 'enterprise' ? selected.id : undefined
  const team = useQuery({
    queryKey: [
      'domestic-enterprise-team',
      userId,
      enterpriseId,
      selected?.role,
    ],
    enabled: open && enterpriseId !== undefined,
    queryFn: ({ signal }) =>
      readWorkspace<{
        members: {
          user_id: number
          username: string
          role: WorkspaceChoice['role']
        }[]
      }>(`/api/domestic/workspaces/${enterpriseId}/enterprise/members`, signal),
  })
  const candidates = team.data?.members.filter(
    (member) => member.role === 'member' && member.user_id !== userId
  )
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
    mutationFn: async ({
      accountId,
      memberIds,
    }: {
      accountId?: number
      memberIds: number[]
    }) => {
      const response = await api.post<Result<Project>>(
        accountId
          ? `/api/domestic/workspaces/${accountId}/projects`
          : '/api/domestic/projects',
        {
          name: name.trim(),
          description: description.trim(),
          ...(memberIds.length ? { member_ids: memberIds } : {}),
        },
        { skipErrorHandler: true }
      )
      return requireServerSuccess(response.data)
    },
    onSuccess: async (_data, { accountId }) => {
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
    if (!canCreate || !name.trim() || create.isPending) return
    const fields = new FormData(event.currentTarget)
    create.mutate({
      accountId: sharedID,
      memberIds: fields.getAll('member_ids').map(Number),
    })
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
      {projects &&
        choices.isSuccess &&
        (choices.data.length > 1 || (!selected && choices.data.length > 0)) && (
          <label className='grid gap-1 text-sm'>
            {t('Workspaces')}
            <NativeSelect
              value={selected?.id ?? ''}
              disabled={create.isPending}
              onChange={(event) => {
                const next = choices.data.find(
                  (choice) => choice.id === Number(event.target.value)
                )
                if (next) {
                  scope.select(next.role === 'owner' ? undefined : next.id)
                }
              }}
            >
              {!selected && (
                <NativeSelectOption value='' disabled>
                  {t('Account not found')}
                </NativeSelectOption>
              )}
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
            <dt>{t('Username')}</dt>
            <dd>{profile.data?.username || '—'}</dd>
            <dt>{t('Display Name')}</dt>
            <dd>
              {profile.data && profile.data.id === userId ? (
                <AccountDisplayName key={userId} profile={profile.data} />
              ) : (
                '—'
              )}
            </dd>
            <dt>{t('Projects')}</dt>
            <dd>{workspace.data.projects.length}</dd>
            <dt>{t('Available balance')}</dt>
            <dd>{profile.data ? formatLogQuota(profile.data.quota) : '—'}</dd>
          </dl>
          {profile.isPending && <p role='status'>{t('Loading…')}</p>}
          {profile.isError && (
            <p role='alert'>
              {getServerErrorMessage(
                profile.error,
                t('Failed to load profile')
              )}{' '}
              <Button
                variant='outline'
                size='sm'
                onClick={() => void profile.refetch()}
              >
                {t('Retry')}
              </Button>
            </p>
          )}
          <Button
            variant='outline'
            render={<a href='/portal/account/projects' />}
          >
            {t('Projects')}
          </Button>
        </Panel>
      )}
      {selected && workspace.isSuccess && (
        <>
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t('Search projects')}
          />
          {visibleProjects.length === 0 && (
            <p className='dc-empty' role='status'>
              {t('No matching projects')}
            </p>
          )}
        </>
      )}
      {selected && workspace.isSuccess && visibleProjects.length > 0 && (
        <div className='dc-projects'>
          {visibleProjects.map((project) => (
            <article className='dc-project' key={project.id}>
              <div>
                <span className='dc-icon'>
                  <FolderOpen aria-hidden='true' />
                </span>
                <strong>
                  {project.is_default ? defaultProjectName : project.name}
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
                {canEditProjectMetadata(project) && (
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={() => setEditingProjectId(project.id)}
                  >
                    {t('Edit')}
                  </Button>
                )}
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
                  (selected.role === 'owner' ||
                    project.project_role === 'admin') && (
                    <ProjectAccess
                      userId={userId}
                      projectId={project.id}
                      projectName={
                        project.is_default ? defaultProjectName : project.name
                      }
                      isDefaultProject={project.is_default}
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
          {enterpriseId !== undefined && (
            <fieldset className='min-w-0'>
              <legend className='mb-2 text-sm font-medium'>
                {t('Project members')}{' '}
                <span className='text-muted-foreground'>({t('Optional')})</span>
              </legend>
              {team.isPending && <p role='status'>{t('Loading…')}</p>}
              {team.isError && (
                <p role='alert'>
                  {getServerErrorMessage(team.error)}{' '}
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => void team.refetch()}
                  >
                    {t('Retry')}
                  </Button>
                </p>
              )}
              {team.isSuccess &&
                (candidates?.length ? (
                  <div className='grid max-h-40 gap-2 overflow-y-auto p-1'>
                    {candidates.map((member) => (
                      <label
                        key={member.user_id}
                        className='grid-cols-[auto_minmax(0,1fr)] items-center'
                      >
                        <Checkbox
                          name='member_ids'
                          value={String(member.user_id)}
                        />
                        <span className='wrap-anywhere'>{member.username}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className='text-muted-foreground text-sm'>
                    {t('No matching members')}
                  </p>
                ))}
            </fieldset>
          )}
          {create.isError && (
            <p role='alert'>{getServerErrorMessage(create.error)}</p>
          )}
          <FormActions
            close={() => setOpen(false)}
            save={create.isPending ? t('Saving…') : t('Create')}
          />
        </form>
      </ConsoleDialog>
      {selected && workspace.isSuccess && editingProject && (
        <ProjectEditDialog
          key={editingProject.id}
          project={editingProject}
          close={() =>
            setEditingProjectId((current) =>
              current === editingProject.id ? undefined : current
            )
          }
          onSaved={(updated) => {
            queryClient.setQueryData<Workspace>(
              workspaceKey,
              (current) =>
                current && {
                  ...current,
                  projects: current.projects.map((project) =>
                    project.id === editingProject.id
                      ? {
                          ...project,
                          name: updated.name,
                          description: updated.description,
                        }
                      : project
                  ),
                }
            )
            void queryClient.invalidateQueries({
              queryKey: workspaceKey,
              exact: true,
            })
          }}
        />
      )}
    </section>
  )
}

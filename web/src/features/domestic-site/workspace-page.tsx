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
import { USER_STATUS } from '@/features/users/constants'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  ConsoleDialog,
  FormActions,
  PageTitle,
  Panel,
  SearchBox,
} from './console-ui'
import { rememberConsoleProject } from './lib/console-project'
import { canEditProjectMetadata } from './lib/project-metadata'
import { ProjectAccess } from './project-access'
import { ProjectEditDialog } from './project-edit-dialog'
import {
  useProjectScopeLocation,
  type WorkspaceChoice,
} from './use-project-scope'
import { DomesticWorkspaceProfile } from './workspace-profile'

import './console-pages.css'

type Project = {
  id: number
  name: string
  description: string
  created_at?: number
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

type WorkspacePageProps = {
  userId: number
  projects: boolean
}

export function DomesticWorkspacePage(props: WorkspacePageProps) {
  if (!props.projects) return <DomesticWorkspaceProfile userId={props.userId} />
  return <WorkspaceProjects userId={props.userId} />
}

function WorkspaceProjects({ userId }: { userId: number }) {
  const scope = useProjectScopeLocation()
  return <WorkspacePage key={scope.accountId} userId={userId} scope={scope} />
}

function WorkspacePage({
  userId,
  scope,
}: {
  userId: number
  scope: ReturnType<typeof useProjectScopeLocation>
}) {
  const { t, i18n } = useTranslation()
  const projectDate = new Intl.DateTimeFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }
  )
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [search, setSearch] = useState('')
  const [editingProjectId, setEditingProjectId] = useState<number>()
  const choices = useQuery({
    queryKey: ['domestic-workspaces', userId],
    queryFn: ({ signal }) =>
      readWorkspace<WorkspaceChoice[]>('/api/domestic/workspaces', signal),
  })
  const selected = choices.isSuccess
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
  const canReadWorkspace = !!selected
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
    return (
      !searchQuery ||
      projectName.toLowerCase().includes(searchQuery) ||
      project.description?.toLowerCase().includes(searchQuery)
    )
  })
  const isEnterpriseAdmin =
    selected?.role === 'admin' && workspace.data?.membership?.role === 'admin'
  const editingProject = workspace.data?.projects.find(
    (project) =>
      project.id === editingProjectId && canEditProjectMetadata(project)
  )
  const canCreate =
    workspace.isSuccess && (selected?.role === 'owner' || isEnterpriseAdmin)
  const createRequested = scope.searchParams.get('create_project') === '1'
  const open = canCreate && (createOpen || createRequested)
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
          status: number
        }[]
      }>(`/api/domestic/workspaces/${enterpriseId}/enterprise/members`, signal),
  })
  const candidates = team.data?.members.filter(
    (member) =>
      member.role === 'member' && member.status === USER_STATUS.ENABLED
  )
  const roleNames = {
    owner: t('Owner'),
    admin: t('Administrator'),
    member: t('Member'),
  }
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
      closeCreateDialog()
      setName('')
      setDescription('')
      await queryClient.invalidateQueries({
        queryKey: accountId
          ? ['domestic-scoped-workspace', userId, accountId]
          : ownKey,
      })
    },
  })

  function closeCreateDialog() {
    setCreateOpen(false)
    if (createRequested) {
      scope.replaceSearchParams({ create_project: '' })
    }
  }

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
    <section className='dc domestic-projects'>
      <div className='dc-breadcrumb'>
        {t('Account management')} <span aria-hidden='true'>›</span>
        <b>{t('Project list')}</b>
      </div>
      <PageTitle
        title={t('Project list')}
        description={t('Manage all projects in this account.')}
      >
        {canCreate && (
          <Button
            className='dc-primary'
            onClick={() => {
              create.reset()
              setCreateOpen(true)
            }}
          >
            <Plus aria-hidden='true' />
            {t('Create project', { defaultValue: '新建项目' })}
          </Button>
        )}
      </PageTitle>
      {choices.isSuccess &&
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
                  rememberConsoleProject(userId, next.id)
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
                  {choice.name ||
                    choice.company_name ||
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
      {(choices.isPending || (canReadWorkspace && workspace.isPending)) && (
        <p role='status'>{t('Loading…')}</p>
      )}
      {(choices.isError ||
        (choices.isSuccess && !selected) ||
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
      {selected &&
        workspace.isSuccess &&
        workspace.data.projects.length === 0 && (
          <p className='dc-empty' role='status'>
            {selected.kind === 'enterprise' && selected.role === 'member'
              ? t(
                  'No projects assigned yet. Ask your enterprise administrator for project access.'
                )
              : t('No accessible projects')}
          </p>
        )}
      {selected &&
        workspace.isSuccess &&
        workspace.data.projects.length > 0 && (
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              placeholder={t('Search by project name or description')}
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
                <div className='min-w-0'>
                  <strong>
                    <a
                      className='wrap-break-word hover:underline'
                      href={`/portal/account/project-overview?account_id=${selected.id}&project_id=${project.id}`}
                    >
                      {project.is_default ? defaultProjectName : project.name}
                    </a>
                  </strong>
                  <p>{project.description || t('No description')}</p>
                </div>
              </div>
              <div className='mt-3 flex flex-wrap gap-1'>
                <Button
                  variant='ghost'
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
                  variant='ghost'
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
                      canManageProjectAdmins={
                        selected.role === 'owner' || isEnterpriseAdmin
                      }
                    />
                  )}
              </div>
              <div className='dc-project-foot'>
                <code>#{project.id}</code>
                {project.created_at ? (
                  <time>{projectDate.format(project.created_at * 1000)}</time>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
      <ConsoleDialog
        open={open}
        close={() => {
          if (!create.isPending) closeCreateDialog()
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
                    {t(
                      'Active members can be added after accepting their invitations.'
                    )}
                  </p>
                ))}
            </fieldset>
          )}
          {create.isError && (
            <p role='alert'>{getServerErrorMessage(create.error)}</p>
          )}
          <FormActions
            close={closeCreateDialog}
            save={create.isPending ? t('Saving…') : t('Create')}
            pending={create.isPending}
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

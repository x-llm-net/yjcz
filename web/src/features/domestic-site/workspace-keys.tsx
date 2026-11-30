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
import { ArrowLeft, Download, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { sanitizeAuthRedirect } from '@/features/auth/lib/auth-redirect'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  ConsoleDialog,
  DataTable,
  PageTitle,
  Panel,
  SearchBox,
} from './console-ui'
import { useProjectScope } from './use-project-scope'
import { WorkspaceAccountPicker } from './workspace-account-picker'

import './console-pages.css'

type Result<T> = { success: boolean; data?: T; message?: string }
type KeyKind = 'personal' | 'project'
const maxKeyNameBytes = 50
const hourSeconds = 3_600
const daySeconds = 24 * hourSeconds
type KeyRow = {
  kind: KeyKind
  creator_user_id: number
  creator_username?: string
  id: number
  project_id: number
  name: string
  masked_key: string
  enabled: boolean
  expired?: boolean
  expired_time?: number
  created_at: number
  last_recorded_usage_at?: number
}

export function DomesticWorkspaceKeys({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const scope = useProjectScope(userId, false)
  const { project, projects, workspace } = scope
  const [projectFilterId, setProjectFilterId] = useState<number>()
  const account = workspace.data?.account
  const canBrowseAll =
    scope.isOwner || workspace.data?.membership?.role === 'admin'
  const allProjects =
    canBrowseAll && scope.searchParams.get('key_scope') === 'account'
  const filteredProjectId = allProjects
    ? projects.find((item) => item.id === projectFilterId)?.id
    : undefined
  const canManage =
    allProjects || scope.isOwner || project?.project_role === 'admin'
  const returnTarget = sanitizeAuthRedirect(
    scope.searchParams.get('return_to'),
    window.location.origin
  )
  const quickstartURL = returnTarget
    ? new URL(returnTarget, window.location.origin)
    : undefined
  const quickstart =
    quickstartURL?.hash === '#quickstart' &&
    (quickstartURL.pathname === '/portal/docs' ||
      /^\/portal\/models\/[^/]+$/.test(quickstartURL.pathname))
      ? (returnTarget ?? undefined)
      : undefined
  return (
    <section className='dc'>
      <PageTitle
        title={t('API Keys')}
        description={
          allProjects
            ? undefined
            : t('Create and manage credentials for the current project.')
        }
      />
      <Panel>
        <WorkspaceAccountPicker scope={scope} />
        {workspace.isPending && <p role='status'>{t('Loading…')}</p>}
        {workspace.isError && (
          <div role='alert'>
            {getServerErrorMessage(workspace.error)}{' '}
            <Button
              variant='outline'
              size='sm'
              onClick={() => void workspace.refetch()}
            >
              {t('Retry')}
            </Button>
          </div>
        )}
        {workspace.isSuccess && !project && !allProjects && (
          <p>{t('No matching projects')}</p>
        )}
        {workspace.isSuccess &&
          account &&
          (projects.length > 0 || canBrowseAll) && (
            <>
              <div className='dc-toolbar'>
                <label htmlFor='domestic-key-project'>{t('Project')}</label>
                <NativeSelect
                  id='domestic-key-project'
                  value={
                    allProjects
                      ? (filteredProjectId ?? 'all')
                      : (project?.id ?? '')
                  }
                  onChange={(event) => {
                    if (allProjects) {
                      setProjectFilterId(
                        event.target.value === 'all'
                          ? undefined
                          : Number(event.target.value)
                      )
                      return
                    }
                    if (event.target.value === 'all') {
                      setProjectFilterId(undefined)
                      scope.replaceSearchParams({
                        project_id: '',
                        key_scope: 'account',
                      })
                      return
                    }
                    scope.select(scope.accountId, Number(event.target.value))
                    if (scope.searchParams.has('key_scope')) {
                      scope.replaceSearchParams({ key_scope: '' })
                    }
                  }}
                >
                  {!project && !allProjects && (
                    <NativeSelectOption value='' disabled>
                      {t('No matching projects')}
                    </NativeSelectOption>
                  )}
                  {canBrowseAll && (
                    <NativeSelectOption value='all'>
                      {t('All projects')}
                    </NativeSelectOption>
                  )}
                  {projects.map((item) => (
                    <NativeSelectOption key={item.id} value={item.id}>
                      {item.is_default ? t('Default project') : item.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              {(allProjects || project) && (
                <ProjectKeys
                  key={`${userId}-${account.id}-${allProjects ? 'all' : project?.id}`}
                  accountId={account.id}
                  projectId={allProjects ? undefined : project?.id}
                  filteredProjectId={filteredProjectId}
                  projects={projects}
                  userId={userId}
                  canManage={canManage}
                  quickstart={quickstart}
                />
              )}
            </>
          )}
      </Panel>
    </section>
  )
}

function ProjectKeys(props: {
  accountId: number
  projectId?: number
  filteredProjectId?: number
  projects: { id: number; name: string; is_default: boolean }[]
  userId: number
  canManage: boolean
  quickstart?: string
}) {
  const { t } = useTranslation()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [expirySeconds, setExpirySeconds] = useState(0)
  const [kind, setKind] = useState<KeyKind>('personal')
  const [secret, setSecret] = useState('')
  const [keyAction, setKeyAction] = useState<{
    kind: 'disable' | 'delete'
    row: KeyRow
  }>()
  const [ownerSearch, setOwnerSearch] = useState('')
  const cache = useQueryClient()
  const allProjects = props.projectId === undefined
  const keyName = name.trim()
  const nameBytes = new TextEncoder().encode(keyName).length
  const nameTooLong = nameBytes > maxKeyNameBytes
  const validName = nameBytes > 0 && !nameTooLong
  const accountQueryKey = [
    'domestic-account-keys',
    props.userId,
    props.accountId,
  ]
  const path = allProjects
    ? `/api/domestic/workspaces/${props.accountId}/keys`
    : `/api/domestic/projects/${props.projectId}/keys`
  const queryKey = allProjects
    ? accountQueryKey
    : ['domestic-project-keys', props.userId, props.projectId]
  const keys = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<Result<KeyRow[]>>(path, {
        signal,
        skipErrorHandler: true,
      })
      const rows = requireServerSuccess(data).data
      if (!Array.isArray(rows)) throw new Error('Failed to load API keys')
      return rows
    },
  })
  const create = useMutation({
    retry: false,
    mutationFn: async (input: {
      name: string
      kind?: KeyKind
      expired_time?: number
    }) => {
      const { data } = await api.post<Result<KeyRow & { key: string }>>(
        path,
        input,
        { skipErrorHandler: true }
      )
      const row = requireServerSuccess(data).data
      if (!row?.key) throw new Error('Failed to create API key')
      // Keep the returned secret in this dialog only, outside the mutation and query caches.
      setSecret(row.key)
    },
    onSuccess: () => {
      setCreating(false)
      setName('')
      void cache.invalidateQueries({ queryKey })
      void cache.invalidateQueries({ queryKey: accountQueryKey })
    },
  })
  const manageKey = useMutation({
    retry: false,
    mutationFn: async ({ kind, row }: NonNullable<typeof keyAction>) => {
      const projectId = props.projectId ?? row.project_id
      const keyPath = `/api/domestic/projects/${projectId}/keys/${row.id}`
      const options = { skipErrorHandler: true }
      const { data } =
        kind === 'delete'
          ? await api.delete<Result<unknown>>(keyPath, options)
          : await api.post<Result<unknown>>(`${keyPath}/disable`, {}, options)
      requireServerSuccess(data)
    },
    onSuccess: async (_data, { kind, row }) => {
      const affectedLists = [
        accountQueryKey,
        [
          'domestic-project-keys',
          props.userId,
          props.projectId ?? row.project_id,
        ],
      ]
      await Promise.all(
        affectedLists.map((listKey) =>
          cache.cancelQueries({ queryKey: listKey })
        )
      )
      for (const listKey of affectedLists) {
        cache.setQueryData<KeyRow[]>(listKey, (rows) =>
          kind === 'delete'
            ? rows?.filter((item) => item.id !== row.id)
            : rows?.map((item) =>
                item.id === row.id ? { ...item, enabled: false } : item
              )
        )
        void cache.invalidateQueries({ queryKey: listKey })
      }
      setKeyAction(undefined)
    },
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (allProjects || !validName || create.isPending) return
    create.mutate({
      name: keyName,
      kind: props.canManage ? kind : 'personal',
      ...(expirySeconds > 0 && {
        expired_time: Math.floor(Date.now() / 1000) + expirySeconds,
      }),
    })
  }
  const projectNames = new Map(
    props.projects.map((project) => [
      project.id,
      project.is_default ? t('Default project') : project.name,
    ])
  )
  const ownerQuery = ownerSearch.trim().toLocaleLowerCase()
  const rows = keys.data?.filter((row) => {
    if (
      props.filteredProjectId !== undefined &&
      row.project_id !== props.filteredProjectId
    ) {
      return false
    }
    if (!allProjects || !ownerQuery) return true
    const owner =
      row.kind === 'project'
        ? projectNames.get(row.project_id)
        : row.creator_username
    return owner?.toLocaleLowerCase().includes(ownerQuery)
  })
  let empty = t('No API keys in this project')
  if (allProjects) {
    empty =
      ownerQuery || props.filteredProjectId !== undefined
        ? t('No matching results')
        : t('No API keys in this account')
  }
  return (
    <>
      <div className='dc-toolbar'>
        {allProjects ? (
          <SearchBox
            value={ownerSearch}
            onChange={setOwnerSearch}
            placeholder={t('Search by owner')}
          />
        ) : (
          <Button
            onClick={() => {
              create.reset()
              setName('')
              setExpirySeconds(0)
              setKind('personal')
              setCreating(true)
            }}
          >
            <Plus size={15} />
            {t('Create API key')}
          </Button>
        )}
      </div>
      {keys.isPending && <p role='status'>{t('Loading…')}</p>}
      {keys.isError && (
        <div role='alert'>
          {getServerErrorMessage(keys.error)}{' '}
          <Button
            size='sm'
            variant='outline'
            onClick={() => void keys.refetch()}
          >
            {t('Retry')}
          </Button>
        </div>
      )}
      {keys.isSuccess && rows && (
        <DataTable
          headers={[
            t('Name'),
            t('API Key'),
            ...(allProjects ? [t('Project')] : []),
            t('Type'),
            t('Status'),
            t('Created at'),
            t('Expires at'),
            t('Last recorded usage'),
            t('Actions'),
          ]}
          empty={empty}
          rows={rows.map((row) => {
            let status = row.enabled ? t('Enabled') : t('Disabled')
            if (row.expired) status = t('Expired')
            const projectName =
              projectNames.get(props.projectId ?? row.project_id) ?? '—'
            const owner =
              row.kind === 'project' ? projectName : row.creator_username || '—'
            const canManageKey =
              props.canManage ||
              (row.kind === 'personal' && row.creator_user_id === props.userId)
            let lastRecordedUsage = '—'
            if (row.last_recorded_usage_at !== undefined) {
              lastRecordedUsage =
                row.last_recorded_usage_at > 0
                  ? new Date(row.last_recorded_usage_at * 1000).toLocaleString()
                  : t('No usage recorded')
            }
            return {
              id: String(row.id),
              cells: [
                <div key='name'>
                  {row.name}
                  <small className='text-muted-foreground block max-w-44 text-xs leading-snug wrap-anywhere whitespace-normal'>
                    {t('Owner')} · {owner}
                  </small>
                </div>,
                <code key='key'>{row.masked_key}</code>,
                ...(allProjects ? [projectName] : []),
                row.kind === 'personal' ? t('Personal key') : t('Project key'),
                status,
                new Date(row.created_at * 1000).toLocaleString(),
                row.expired_time && row.expired_time > 0
                  ? new Date(row.expired_time * 1000).toLocaleString()
                  : t('Never expires'),
                lastRecordedUsage,
                canManageKey ? (
                  <div key='actions' className='flex flex-wrap gap-2'>
                    {row.enabled && (
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => {
                          manageKey.reset()
                          setKeyAction({ kind: 'disable', row })
                        }}
                      >
                        {t('Disable')}
                      </Button>
                    )}
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => {
                        manageKey.reset()
                        setKeyAction({ kind: 'delete', row })
                      }}
                    >
                      {t('Delete')}
                    </Button>
                  </div>
                ) : (
                  '—'
                ),
              ],
            }
          })}
        />
      )}
      <ConsoleDialog
        open={creating}
        close={() => {
          if (!create.isPending) setCreating(false)
        }}
        title={t('Create API key')}
        description={t(
          'The new token will only be shown once. Copy it and store it securely.'
        )}
      >
        <form onSubmit={submit}>
          {props.canManage ? (
            <label>
              {t('Owner')}
              <NativeSelect
                className='w-full'
                value={kind}
                onChange={(event) =>
                  setKind(
                    event.target.value === 'project' ? 'project' : 'personal'
                  )
                }
              >
                <NativeSelectOption value='personal'>
                  {t('Personal key')}
                </NativeSelectOption>
                <NativeSelectOption value='project'>
                  {t('Project key')}
                </NativeSelectOption>
              </NativeSelect>
            </label>
          ) : (
            <p className='text-sm'>
              <span className='text-muted-foreground mr-2'>{t('Owner')}</span>
              {t('Personal key')}
            </p>
          )}
          {props.projectId !== undefined && (
            <label>
              {t('Project')}
              <Input readOnly value={projectNames.get(props.projectId) ?? ''} />
            </label>
          )}
          <label>
            {t('Name')}
            <Input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete='off'
              aria-describedby='domestic-key-name-length'
              aria-invalid={nameTooLong || undefined}
            />
          </label>
          <small
            id='domestic-key-name-length'
            className={
              nameTooLong ? 'text-destructive' : 'text-muted-foreground'
            }
          >
            {nameBytes}/{t('{{bytes}} bytes', { bytes: maxKeyNameBytes })}
          </small>
          <label>
            {t('Expires at')}
            <NativeSelect
              className='w-full'
              value={expirySeconds}
              onChange={(event) => setExpirySeconds(Number(event.target.value))}
            >
              <NativeSelectOption value={0}>
                {t('Never expires')}
              </NativeSelectOption>
              <NativeSelectOption value={hourSeconds}>
                {t('1 hour')}
              </NativeSelectOption>
              <NativeSelectOption value={daySeconds}>
                {t('1 Day')}
              </NativeSelectOption>
              <NativeSelectOption value={7 * daySeconds}>
                {t('7 Days')}
              </NativeSelectOption>
              <NativeSelectOption value={30 * daySeconds}>
                {t('30 days')}
              </NativeSelectOption>
              <NativeSelectOption value={90 * daySeconds}>
                {t('90 days')}
              </NativeSelectOption>
              <NativeSelectOption value={180 * daySeconds}>
                {t('180 days')}
              </NativeSelectOption>
              <NativeSelectOption value={365 * daySeconds}>
                {t('1 year')}
              </NativeSelectOption>
            </NativeSelect>
          </label>
          {create.isError && (
            <p role='alert'>{getServerErrorMessage(create.error)}</p>
          )}
          <div className='flex justify-end gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={create.isPending}
              onClick={() => setCreating(false)}
            >
              {t('Cancel')}
            </Button>
            <Button type='submit' disabled={!validName || create.isPending}>
              {t('Create')}
            </Button>
          </div>
        </form>
      </ConsoleDialog>
      <ConsoleDialog
        open={Boolean(secret)}
        close={() => setSecret('')}
        title={t('API Key created successfully')}
        description={t(
          'The new token will only be shown once. Copy it and store it securely.'
        )}
      >
        {secret && (
          <div className='flex items-center gap-2'>
            <Input
              readOnly
              value={secret}
              aria-label={t('API Key')}
              autoComplete='off'
            />
            <CopyButton value={secret} aria-label={t('Copy secret key')} />
            <Button
              type='button'
              variant='outline'
              size='icon'
              aria-label={t('Download')}
              onClick={() => {
                const file = new Blob([secret], {
                  type: 'text/plain;charset=utf-8',
                })
                const url = URL.createObjectURL(file)
                try {
                  const anchor = document.createElement('a')
                  anchor.href = url
                  anchor.download = 'api-key.txt'
                  anchor.click()
                } finally {
                  URL.revokeObjectURL(url)
                }
              }}
            >
              <Download />
            </Button>
          </div>
        )}
        <div className='flex flex-wrap gap-2'>
          <Button onClick={() => setSecret('')}>{t('Close')}</Button>
          {props.quickstart && (
            <a
              className={buttonVariants({ variant: 'outline' })}
              href={props.quickstart}
            >
              <ArrowLeft aria-hidden='true' />
              {t('Quick start')}
            </a>
          )}
        </div>
      </ConsoleDialog>
      <ConfirmDialog
        open={Boolean(keyAction)}
        onOpenChange={(open) => {
          if (!open && !manageKey.isPending) setKeyAction(undefined)
        }}
        title={
          keyAction?.kind === 'delete' ? t('Delete') : t('Disable this key?')
        }
        desc={
          <>
            {keyAction?.kind === 'delete' && (
              <p>
                {t(
                  'Are you sure you want to delete this key? This action cannot be undone.'
                )}
              </p>
            )}
            {keyAction && (
              <p>
                {keyAction.row.name} · {keyAction.row.masked_key}
              </p>
            )}
          </>
        }
        confirmText={keyAction?.kind === 'delete' ? t('Delete') : t('Disable')}
        destructive
        isLoading={manageKey.isPending}
        handleConfirm={() => {
          if (keyAction && !manageKey.isPending) manageKey.mutate(keyAction)
        }}
      >
        {manageKey.isError && (
          <p role='alert'>{getServerErrorMessage(manageKey.error)}</p>
        )}
      </ConfirmDialog>
    </>
  )
}

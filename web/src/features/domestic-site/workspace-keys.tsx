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
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Folder,
  Info,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  UserRound,
} from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { sanitizeAuthRedirect } from '@/features/auth/lib/auth-redirect'
import { api } from '@/lib/api'
import { formatLogQuota } from '@/lib/format'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { ConsoleDialog, PageTitle, Panel, SearchBox } from './console-ui'
import { useProjectScope } from './use-project-scope'

import './console-pages.css'
import './workspace-keys.css'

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
  used_quota?: number
}

export function DomesticWorkspaceKeys({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const scope = useProjectScope(userId, false)
  const accountChoices = scope.choices.data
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
  const defaultKeyProjectId =
    filteredProjectId ??
    project?.id ??
    projects.find((item) => item.is_default)?.id ??
    projects[0]?.id
  const projectControl = (
    <NativeSelect
      aria-label={t('Project')}
      className='domestic-keys-project-filter'
      value={allProjects ? (filteredProjectId ?? 'all') : (project?.id ?? '')}
      onChange={(event) => {
        const next = event.target.value
        if (allProjects) {
          setProjectFilterId(next === 'all' ? undefined : Number(next))
          return
        }
        if (next === 'all') {
          setProjectFilterId(undefined)
          scope.replaceSearchParams({ project_id: '', key_scope: 'account' })
          return
        }
        scope.select(scope.accountId, Number(next))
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
        <NativeSelectOption value='all'>{t('All projects')}</NativeSelectOption>
      )}
      {projects.map((item) => (
        <NativeSelectOption key={item.id} value={item.id}>
          {item.is_default ? t('Default project') : item.name}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
  return (
    <section className='dc domestic-keys'>
      {workspace.isSuccess && account && (allProjects || project) ? (
        <ProjectKeys
          key={`${userId}-${account.id}-${allProjects ? 'all' : project?.id}`}
          accountId={account.id}
          projectId={allProjects ? undefined : project?.id}
          filteredProjectId={filteredProjectId}
          projects={projects}
          userId={userId}
          canManage={canManage}
          quickstart={quickstart}
          accountName={
            account.name ||
            accountChoices?.find((choice) => choice.id === account.id)?.name
          }
          projectControl={projectControl}
          defaultKeyProjectId={defaultKeyProjectId}
        />
      ) : (
        <>
          <PageTitle title={t('API Keys')} />
          <Panel>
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
            {workspace.isSuccess && (
              <>
                {projects.length > 0 && projectControl}
                <p>{t('No matching projects')}</p>
              </>
            )}
          </Panel>
        </>
      )}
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
  accountName?: string
  projectControl: ReactNode
  defaultKeyProjectId?: number
}) {
  const { t } = useTranslation()
  const [creating, setCreating] = useState(false)
  const [targetProjectId, setTargetProjectId] = useState<number>()
  const [name, setName] = useState('')
  const [expirySeconds, setExpirySeconds] = useState(0)
  const [kind, setKind] = useState<KeyKind>('personal')
  const [secret, setSecret] = useState('')
  const [keyAction, setKeyAction] = useState<{
    kind: 'disable' | 'delete'
    row: KeyRow
  }>()
  const [nameSearch, setNameSearch] = useState('')
  const [ownerFilter, setOwnerFilter] = useState('')
  const [budgetEnabled, setBudgetEnabled] = useState(false)
  const [pageSize, setPageSize] = useState(10)
  const [page, setPage] = useState(1)
  const user = useAuthStore((state) => state.auth.user)
  const cache = useQueryClient()
  const allProjects = props.projectId === undefined
  const keyProjectId = props.projectId ?? targetProjectId
  const hasKeyProject = props.projects.some(
    (project) => project.id === keyProjectId
  )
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
      projectId: number
      name: string
      kind?: KeyKind
      expired_time?: number
    }) => {
      const { projectId, ...payload } = input
      const { data } = await api.post<Result<KeyRow & { key: string }>>(
        `/api/domestic/projects/${projectId}/keys`,
        payload,
        { skipErrorHandler: true }
      )
      const row = requireServerSuccess(data).data
      if (!row?.key) throw new Error('Failed to create API key')
      // Keep the returned secret in this dialog only, outside the mutation and query caches.
      setSecret(row.key)
    },
    onSuccess: (_data, { projectId }) => {
      setCreating(false)
      setName('')
      void cache.invalidateQueries({ queryKey: accountQueryKey })
      void cache.invalidateQueries({
        queryKey: ['domestic-project-keys', props.userId, projectId],
      })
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
    if (
      !hasKeyProject ||
      keyProjectId === undefined ||
      !validName ||
      create.isPending
    ) {
      return
    }
    create.mutate({
      projectId: keyProjectId,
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
  const ownerChoices = new Map<string, string>()
  for (const row of keys.data ?? []) {
    const ownerName =
      row.kind === 'project'
        ? projectNames.get(row.project_id)
        : row.creator_username
    if (ownerName) {
      const ownerId =
        row.kind === 'project' ? row.project_id : row.creator_user_id
      ownerChoices.set(`${row.kind}-${ownerId}`, ownerName)
    }
  }
  const activeOwner = ownerChoices.has(ownerFilter) ? ownerFilter : ''
  const nameQuery = nameSearch.trim().toLocaleLowerCase()
  const rows = (keys.data ?? []).filter((row) => {
    const ownerId =
      row.kind === 'project' ? row.project_id : row.creator_user_id
    return (
      (props.filteredProjectId === undefined ||
        row.project_id === props.filteredProjectId) &&
      (!activeOwner || `${row.kind}-${ownerId}` === activeOwner) &&
      (!nameQuery || row.name.toLocaleLowerCase().includes(nameQuery))
    )
  })
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const headers = [
    t('Name / Key'),
    ...(allProjects ? [t('Project')] : []),
    t('Owner'),
    t('Expires at'),
    t('Last used'),
    t('Spent / Limit'),
    t('Actions'),
  ]
  const projectName =
    props.projectId === undefined
      ? undefined
      : projectNames.get(props.projectId)
  const personalName = user?.display_name || user?.username || t('Me')
  let emptyText = t('No API keys')
  if (!allProjects) emptyText = t('No API keys in this project')
  if (
    nameQuery ||
    activeOwner ||
    (allProjects && props.filteredProjectId !== undefined)
  ) {
    emptyText = t('No matching API keys')
  }
  return (
    <>
      <div className='dc-breadcrumb'>
        {allProjects ? (
          t('Account management')
        ) : (
          <>
            {props.accountName || t('Account management')}
            <ChevronRight size={12} aria-hidden='true' />
            {projectName}
          </>
        )}
        <ChevronRight size={12} aria-hidden='true' />
        <b>{t('API Keys')}</b>
      </div>
      <PageTitle
        title={t('API Keys')}
        description={
          allProjects
            ? t(
                'View API keys across all projects in this account. You can disable or delete them here.'
              )
            : t('Create and manage credentials for the current project.')
        }
      >
        {props.projects.length > 0 && (
          <Button
            className='dc-primary'
            onClick={() => {
              create.reset()
              setName('')
              setTargetProjectId(props.defaultKeyProjectId)
              setExpirySeconds(0)
              setKind('personal')
              setCreating(true)
            }}
          >
            <Plus aria-hidden='true' size={16} />
            {t('Create API key')}
          </Button>
        )}
      </PageTitle>
      <div className='dc-tablebox'>
        <div className='domestic-keys-toolbar'>
          <SearchBox
            value={nameSearch}
            onChange={(value) => {
              setNameSearch(value)
              setPage(1)
            }}
            placeholder={t('Search API key names')}
          />
          {allProjects && (
            <div className='domestic-keys-filter' onChange={() => setPage(1)}>
              <Folder aria-hidden='true' size={15} />
              {props.projectControl}
            </div>
          )}
          <div className='domestic-keys-filter'>
            <UserRound aria-hidden='true' size={15} />
            <NativeSelect
              aria-label={t('Owner')}
              value={activeOwner}
              onChange={(event) => {
                setOwnerFilter(event.target.value)
                setPage(1)
              }}
            >
              <NativeSelectOption value=''>{t('Owner')}</NativeSelectOption>
              {Array.from(ownerChoices, ([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <div className='domestic-keys-count'>
            <span>{t('{{count}} records', { count: rows.length })}</span>
            <Button
              variant='outline'
              size='icon'
              aria-label={t('Refresh')}
              disabled={keys.isFetching}
              onClick={() => void keys.refetch()}
            >
              <RefreshCw aria-hidden='true' size={15} />
            </Button>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              {headers.map((header) => (
                <TableHead key={header}>{header}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.isPending && (
              <TableRow>
                <TableCell colSpan={headers.length}>
                  <div className='domestic-keys-pending'>
                    <span className='sr-only' role='status'>
                      {t('Loading…')}
                    </span>
                    <Skeleton className='h-7 w-full' />
                    <Skeleton className='h-7 w-full' />
                    <Skeleton className='h-7 w-full' />
                  </div>
                </TableCell>
              </TableRow>
            )}
            {keys.isError && (
              <TableRow>
                <TableCell colSpan={headers.length}>
                  <div
                    role='alert'
                    className='flex flex-wrap items-center justify-between gap-3'
                  >
                    {getServerErrorMessage(keys.error)}
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => void keys.refetch()}
                    >
                      {t('Retry')}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            )}
            {keys.isSuccess && rows.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={headers.length}
                  className='domestic-keys-empty'
                >
                  <span>
                    <Search aria-hidden='true' size={17} />
                  </span>
                  {emptyText}
                </TableCell>
              </TableRow>
            )}
            {keys.isSuccess &&
              rows
                .slice((currentPage - 1) * pageSize, currentPage * pageSize)
                .map((row) => {
                  const rowProject =
                    projectNames.get(props.projectId ?? row.project_id) ?? '—'
                  const owner =
                    row.kind === 'project'
                      ? rowProject
                      : row.creator_username || '—'
                  const canManageKey =
                    props.canManage ||
                    (row.kind === 'personal' &&
                      row.creator_user_id === props.userId)
                  const status = row.expired ? t('Expired') : t('Disabled')
                  let lastUsage = '—'
                  if (row.last_recorded_usage_at !== undefined) {
                    lastUsage =
                      row.last_recorded_usage_at > 0
                        ? new Date(
                            row.last_recorded_usage_at * 1000
                          ).toLocaleString()
                        : t('No usage recorded')
                  }
                  return (
                    <TableRow key={row.id}>
                      <TableCell>
                        <div className='domestic-key-name'>{row.name}</div>
                        <code className='domestic-key-mask'>
                          {row.masked_key}
                        </code>
                        {(!row.enabled || row.expired) && (
                          <Badge variant={row.expired ? 'warning' : 'outline'}>
                            {status}
                          </Badge>
                        )}
                      </TableCell>
                      {allProjects && <TableCell>{rowProject}</TableCell>}
                      <TableCell>{owner}</TableCell>
                      <TableCell>
                        {row.expired_time && row.expired_time > 0
                          ? new Date(row.expired_time * 1000).toLocaleString()
                          : t('Never expires')}
                      </TableCell>
                      <TableCell>{lastUsage}</TableCell>
                      <TableCell>
                        {row.used_quota === undefined
                          ? '—'
                          : formatLogQuota(row.used_quota)}{' '}
                        / {t('Unlimited')}
                      </TableCell>
                      <TableCell>
                        {canManageKey ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  variant='ghost'
                                  size='sm'
                                  aria-label={t('More actions')}
                                />
                              }
                            >
                              ···
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align='end'>
                              {row.enabled && (
                                <DropdownMenuItem
                                  onSelect={() => {
                                    manageKey.reset()
                                    setKeyAction({ kind: 'disable', row })
                                  }}
                                >
                                  {t('Disable')}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                variant='destructive'
                                onSelect={() => {
                                  manageKey.reset()
                                  setKeyAction({ kind: 'delete', row })
                                }}
                              >
                                {t('Delete')}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
          </TableBody>
        </Table>
        {(allProjects || rows.length > 0) && (
          <nav
            aria-label={t('Per page')}
            className='dc-pagination domestic-keys-pagination'
          >
            <label>
              {t('Per page')}
              <NativeSelect
                size='sm'
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value))
                  setPage(1)
                }}
              >
                {[10, 20, 50].map((size) => (
                  <NativeSelectOption key={size} value={size}>
                    {size}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <span>· {t('{{count}} records', { count: rows.length })}</span>
            <div className='dc-page-actions'>
              <Button
                variant='ghost'
                size='sm'
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
              >
                <ChevronLeft aria-hidden='true' />
                {t('Previous page')}
              </Button>
              <b aria-current='page'>{currentPage}</b>
              <Button
                variant='ghost'
                size='sm'
                disabled={currentPage >= totalPages}
                onClick={() => setPage(currentPage + 1)}
              >
                {t('Next page')}
                <ChevronRight aria-hidden='true' />
              </Button>
            </div>
          </nav>
        )}
      </div>
      <aside className='domestic-keys-hint'>
        <Info aria-hidden='true' size={15} />
        <div>
          <strong>{t('Usage tips')}</strong>
          <p>
            {t(
              'Keep API keys secure. Sharing them may lead to unauthorized usage and charges.'
            )}
          </p>
        </div>
      </aside>
      <Dialog
        open={creating}
        onOpenChange={(open) => {
          if (!open && !create.isPending) setCreating(false)
        }}
      >
        <DialogContent className='domestic-key-create-dialog'>
          <DialogHeader className='domestic-key-create-header'>
            <DialogTitle>{t('Create API key')}</DialogTitle>
            <DialogDescription>
              {t(
                'The new token will only be shown once. Copy it and store it securely.'
              )}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit}>
            <div className='domestic-key-create-fields'>
              {allProjects && (
                <label>
                  {t('Project')}
                  <NativeSelect
                    className='w-full'
                    value={hasKeyProject ? keyProjectId : ''}
                    onChange={(event) =>
                      setTargetProjectId(Number(event.target.value))
                    }
                    disabled={create.isPending}
                  >
                    {!hasKeyProject && (
                      <NativeSelectOption value='' disabled>
                        {t('No matching projects')}
                      </NativeSelectOption>
                    )}
                    {props.projects.map((project) => (
                      <NativeSelectOption key={project.id} value={project.id}>
                        {projectNames.get(project.id)}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
              )}
              <fieldset className='domestic-key-owner'>
                <legend>{t('Owner')}</legend>
                <ToggleGroup
                  value={[kind]}
                  aria-label={t('Owner')}
                  spacing={1}
                  onValueChange={(value) => {
                    if (value[0] === 'personal') setKind('personal')
                    if (value[0] === 'project' && props.canManage) {
                      setKind('project')
                    }
                  }}
                >
                  <ToggleGroupItem type='button' value='personal'>
                    {t('Me')}
                  </ToggleGroupItem>
                  {props.canManage && (
                    <ToggleGroupItem type='button' value='project'>
                      {t('Project')}
                    </ToggleGroupItem>
                  )}
                </ToggleGroup>
                <p className='domestic-key-owner-name'>
                  {kind === 'project'
                    ? projectNames.get(keyProjectId ?? 0)
                    : personalName}
                </p>
              </fieldset>
              <label>
                <span>
                  {t('Name')}{' '}
                  <span aria-hidden='true' className='text-destructive'>
                    *
                  </span>
                </span>
                <Input
                  required
                  aria-label={t('Name')}
                  value={name}
                  placeholder={t('Example: {{value}}', {
                    value: 'production-key',
                  })}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete='off'
                  aria-describedby='domestic-key-name-length'
                  aria-invalid={nameTooLong || undefined}
                />
              </label>
              <small
                hidden={!name}
                id='domestic-key-name-length'
                className={
                  nameTooLong ? 'text-destructive' : 'text-muted-foreground'
                }
              >
                {nameBytes}/{t('{{bytes}} bytes', { bytes: maxKeyNameBytes })}
              </small>
              <section className='domestic-key-budget'>
                <div className='domestic-key-budget-heading'>
                  <Settings2 size={17} aria-hidden='true' />
                  <div>
                    <h3>{t('Enable key budget')}</h3>
                    <p>
                      {t('Turn off to allow unlimited spending for this key')}
                    </p>
                  </div>
                  <Switch
                    aria-label={t('Enable key budget')}
                    checked={budgetEnabled}
                    onCheckedChange={setBudgetEnabled}
                    disabled
                  />
                </div>
                <fieldset
                  disabled
                  aria-describedby='domestic-key-budget-unavailable'
                >
                  <label>
                    {t('Budget amount')}
                    <span className='domestic-key-budget-amount'>
                      <span aria-hidden='true'>¥</span>
                      <Input
                        type='number'
                        inputMode='decimal'
                        placeholder={t('Enter amount')}
                      />
                    </span>
                  </label>
                  <label>
                    {t('Reset cycle')}
                    <NativeSelect>
                      <NativeSelectOption value='never'>
                        {t('Never reset')}
                      </NativeSelectOption>
                      <NativeSelectOption value='daily'>
                        {t('Daily')}
                      </NativeSelectOption>
                      <NativeSelectOption value='weekly'>
                        {t('Weekly')}
                      </NativeSelectOption>
                      <NativeSelectOption value='monthly'>
                        {t('Monthly')}
                      </NativeSelectOption>
                    </NativeSelect>
                  </label>
                  <label>
                    {t('Over limit policy')}
                    <NativeSelect>
                      <NativeSelectOption value='reject'>
                        {t('Reject requests')}
                      </NativeSelectOption>
                    </NativeSelect>
                  </label>
                </fieldset>
                <p
                  id='domestic-key-budget-unavailable'
                  className='domestic-key-budget-note'
                >
                  {t('Key budget controls are not available yet.')}
                </p>
              </section>
              <label>
                {t('Expires at')}
                <NativeSelect
                  className='w-full'
                  value={expirySeconds}
                  onChange={(event) =>
                    setExpirySeconds(Number(event.target.value))
                  }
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
            </div>
            <DialogFooter className='domestic-key-create-footer'>
              <Button
                type='button'
                variant='ghost'
                disabled={create.isPending}
                onClick={() => setCreating(false)}
              >
                {t('Cancel')}
              </Button>
              <Button
                type='submit'
                disabled={!validName || !hasKeyProject || create.isPending}
              >
                {t('Create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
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

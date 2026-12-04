import { useQuery } from '@tanstack/react-query'
import { createMemoryHistory, useRouter } from '@tanstack/react-router'
import { useState, useSyncExternalStore } from 'react'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

type Result<T> = { success: boolean; data?: T; message?: string }
type Project = {
  id: number
  name: string
  description?: string
  is_default: boolean
  project_role?: 'owner' | 'admin' | 'member'
}
type Workspace = {
  account: {
    id: number
    kind: 'personal' | 'enterprise'
    name?: string
    avatar?: string
  }
  membership: { role: 'owner' | 'admin' | 'member' }
  balance_quota?: number
  projects: Project[]
}
export type WorkspaceChoice = {
  id: number
  kind: 'personal' | 'enterprise'
  role: 'owner' | 'admin' | 'member'
  company_name: string
  name?: string
}

function scopeId(value: string | null) {
  if (value === null) return undefined
  const id = Number(value)
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(id) ? id : 0
}

export function useProjectScopeLocation() {
  const router = useRouter({ warn: false })
  const [history] = useState(
    () =>
      router?.history ??
      createMemoryHistory({ initialEntries: [window.location.href] })
  )
  const search = useSyncExternalStore(
    history.subscribe,
    () => history.location.search
  )
  const params = new URLSearchParams(search)
  function select(account: number | undefined, id?: number) {
    const url = new URL(history.location.href, window.location.origin)
    if (account) url.searchParams.set('account_id', String(account))
    else url.searchParams.delete('account_id')
    if (id) url.searchParams.set('project_id', String(id))
    else url.searchParams.delete('project_id')
    history.push(url.pathname + url.search + url.hash)
  }
  function replaceSearchParams(values: Record<string, string>) {
    const url = new URL(history.location.href, window.location.origin)
    for (const [name, value] of Object.entries(values)) {
      if (value) url.searchParams.set(name, value)
      else url.searchParams.delete(name)
    }
    history.replace(url.pathname + url.search + url.hash)
  }
  return {
    accountId: scopeId(params.get('account_id')),
    projectId: scopeId(params.get('project_id')),
    searchParams: params,
    select,
    replaceSearchParams,
  }
}

export function useProjectScope(
  userId: number,
  allOwnProjects: boolean,
  ownAccountOnly = false
) {
  const location = useProjectScopeLocation()
  const accountId = ownAccountOnly ? undefined : location.accountId
  const projectId = ownAccountOnly ? undefined : location.projectId
  const workspace = useQuery({
    queryKey:
      accountId === undefined
        ? ['domestic-workspace', userId]
        : ['domestic-scoped-workspace', userId, accountId],
    retry: false,
    queryFn: async ({ signal }) => {
      if (accountId === 0) throw new Error('Account not found')
      const path =
        accountId === undefined
          ? '/api/domestic/workspace'
          : `/api/domestic/workspaces/${accountId}`
      const { data } = await api.get<Result<Workspace>>(path, {
        signal,
        skipErrorHandler: true,
      })
      const body = requireServerSuccess(data).data
      if (
        !body ||
        !Array.isArray(body.projects) ||
        (accountId !== undefined && body.account?.id !== accountId)
      ) {
        throw new Error('Failed to access account workspace')
      }
      return body
    },
  })
  const choices = useQuery({
    queryKey: ['domestic-workspaces', userId],
    enabled: !!workspace.data?.account?.id || workspace.isError,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<Result<WorkspaceChoice[]>>(
        '/api/domestic/workspaces',
        { signal, skipErrorHandler: true }
      )
      const list = requireServerSuccess(data).data
      if (!Array.isArray(list)) {
        throw new Error('Failed to access account workspace')
      }
      return list
    },
  })
  const projects = workspace.data?.projects ?? []
  const isOwner =
    accountId === undefined || workspace.data?.membership?.role === 'owner'
  const canManageAccount =
    isOwner || workspace.data?.membership?.role === 'admin'
  const showAll = allOwnProjects && canManageAccount
  let project = projects.find((item) => item.id === projectId)
  if (!showAll && projectId === undefined) {
    project = projects.find((item) => item.is_default) ?? projects[0]
  }
  return {
    ...location,
    accountId,
    projectId,
    workspace,
    choices,
    projects,
    project,
    isOwner,
    showAll,
    canRead:
      workspace.isSuccess &&
      (!!project || (showAll && projectId === undefined)),
  }
}

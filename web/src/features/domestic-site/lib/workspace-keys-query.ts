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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

type Result<T> = { success: boolean; data?: T; message?: string }
type KeyKind = 'personal' | 'project'
export type KeyRow = {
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

export function workspaceKeysQuery(
  userId: number,
  accountId: number,
  projectId?: number
) {
  return {
    queryKey:
      projectId === undefined
        ? ['domestic-account-keys', userId, accountId]
        : ['domestic-project-keys', userId, projectId],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const path =
        projectId === undefined
          ? `/api/domestic/workspaces/${accountId}/keys`
          : `/api/domestic/projects/${projectId}/keys`
      const { data } = await api.get<Result<KeyRow[]>>(path, {
        signal,
        skipErrorHandler: true,
      })
      const rows = requireServerSuccess(data).data
      if (!Array.isArray(rows)) throw new Error('Failed to load API keys')
      return rows
    },
  }
}

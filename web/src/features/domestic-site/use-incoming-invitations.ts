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
import { useQuery } from '@tanstack/react-query'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

type ReceivedInvitation = {
  id: number
  company_name: string
  role?: 'admin' | 'member'
  created_at: number
}

export const incomingInvitationsKey = (userId?: number) =>
  ['domestic-enterprise-incoming', userId] as const

export function useIncomingInvitations(userId?: number, watch = false) {
  return useQuery({
    queryKey: incomingInvitationsKey(userId),
    enabled: userId !== undefined,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        data?: ReceivedInvitation[]
      }>('/api/domestic/invitations', { signal, skipErrorHandler: true })
      const invitations = requireServerSuccess(data).data
      if (!Array.isArray(invitations)) throw new Error('Invalid response')
      return invitations
    },
    staleTime: 30_000,
    refetchInterval: watch ? 30_000 : false,
    refetchOnWindowFocus: watch ? 'always' : true,
  })
}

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
import { createFileRoute, redirect } from '@tanstack/react-router'

import { consoleProjectHome } from '@/features/domestic-site/lib/console-project'
import { DomesticPortalPage } from '@/features/domestic-site/portal-shell'
import { useAuthStore } from '@/stores/auth-store'

export function openConsoleProjectHome({
  params,
  location,
}: {
  params: { _splat?: string }
  location: { href: string }
}) {
  if (params._splat?.replace(/\/+$/, '') !== 'account') return
  const user = useAuthStore.getState().auth.user
  if (user) {
    throw redirect({
      href: consoleProjectHome(location.href, user.id),
      replace: true,
    })
  }
}

export const Route = createFileRoute('/portal/$')({
  beforeLoad: openConsoleProjectHome,
  component: PortalRoute,
})

function PortalRoute() {
  const { _splat } = Route.useParams()
  return <DomesticPortalPage path={_splat ?? ''} />
}

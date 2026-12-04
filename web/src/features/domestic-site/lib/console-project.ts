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

const storageKey = (userId: number) => `domestic.console-project.v1.${userId}`

export function rememberConsoleProject(
  userId: number,
  accountId: number,
  projectId?: number
) {
  try {
    window.localStorage.setItem(
      storageKey(userId),
      JSON.stringify({ accountId, projectId })
    )
  } catch {
    // The console can still work when browser storage is unavailable.
  }
}

export function consoleProjectHome(href: string, userId: number): string {
  const url = new URL(href, window.location.origin)
  url.pathname = '/portal/account/project-overview'
  if (
    !url.searchParams.has('account_id') &&
    !url.searchParams.has('project_id')
  ) {
    try {
      const raw = window.localStorage.getItem(storageKey(userId))
      const saved = raw
        ? (JSON.parse(raw) as { accountId?: number; projectId?: number } | null)
        : null
      if (
        saved?.accountId &&
        saved.accountId > 0 &&
        Number.isSafeInteger(saved.accountId)
      ) {
        url.searchParams.set('account_id', String(saved.accountId))
        if (
          saved.projectId &&
          saved.projectId > 0 &&
          Number.isSafeInteger(saved.projectId)
        ) {
          url.searchParams.set('project_id', String(saved.projectId))
        }
      }
    } catch {
      // Missing or invalid preferences open the personal default project.
    }
  }
  return url.pathname + url.search + url.hash
}

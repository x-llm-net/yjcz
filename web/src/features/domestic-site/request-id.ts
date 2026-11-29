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
export const requestIdMaxBytes = 64

export function normalizeRequestId(
  value: string | null | undefined
): string | undefined {
  const id = value?.trim()
  if (!id || id.includes('\0')) return undefined
  if (new TextEncoder().encode(id).length > requestIdMaxBytes) return undefined
  return id
}

export function readGatewayRequestId(headers: Headers): string | undefined {
  return normalizeRequestId(headers.get('X-Oneapi-Request-Id'))
}

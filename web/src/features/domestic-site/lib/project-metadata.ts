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
import { z } from 'zod'

export const projectMetadataSchema = z.object({
  name: z
    .string()
    .trim()
    .refine((value) => value.length > 0 && [...value].length <= 64, {
      message: 'Project name must contain 1 to 64 characters',
    }),
  description: z
    .string()
    .trim()
    .refine((value) => [...value].length <= 300, {
      message: 'Project description must contain at most 300 characters',
    }),
})

export type ProjectMetadata = z.infer<typeof projectMetadataSchema>

export function canEditProjectMetadata(project: {
  is_default: boolean
  project_role?: 'owner' | 'admin' | 'member'
}) {
  return (
    !project.is_default &&
    (project.project_role === 'owner' || project.project_role === 'admin')
  )
}

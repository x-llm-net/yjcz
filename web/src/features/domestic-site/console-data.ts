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

export type ConsoleSection =
  | 'overview'
  | 'identity'
  | 'members'
  | 'projects'
  | 'keys'
  | 'usage'
  | 'bills'
  | 'recharge'
  | 'activity'
const memberSchema = z.object({
  id: z.string(),
  phone: z.string(),
  alias: z.string(),
  role: z.enum(['owner', 'admin', 'member']),
  pending: z.boolean(),
  at: z.number(),
})
const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  memberIds: z.array(z.string()),
  at: z.number(),
})
const keySchema = z.object({
  id: z.string(),
  name: z.string(),
  project: z.string(),
  owner: z.enum(['personal', 'project']),
  active: z.boolean(),
  at: z.number(),
})
const entrySchema = z.object({
  id: z.string(),
  at: z.number(),
  cents: z.number(),
  key: z.string(),
  project: z.string(),
  input: z.number(),
  output: z.number(),
  model: z.string(),
})
const depositSchema = z.object({
  id: z.string(),
  at: z.number(),
  cents: z.number(),
  method: z.enum(['online', 'wire']),
  settled: z.boolean(),
})
const storeSchema = z.object({
  entity: z.enum(['none', 'personal', 'enterprise']),
  company: z.string(),
  members: z.array(memberSchema),
  projects: z.array(projectSchema),
  keys: z.array(keySchema),
  usage: z.array(entrySchema),
  deposits: z.array(depositSchema),
})
export type ConsoleStore = z.infer<typeof storeSchema>
export type ConsoleMember = z.infer<typeof memberSchema>
export const defaultProjectId = 'default'
export const money = (cents: number) => `¥${(cents / 100).toFixed(2)}`
export const timeLabel = (time: number) =>
  new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(time)
export const monthLabel = (time: number) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
  }).format(time)
export const uid = () => crypto.randomUUID()
export function loadConsole(key: string): ConsoleStore {
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const old = storeSchema.safeParse(JSON.parse(raw))
      if (old.success) return old.data
    }
  } catch {
    /* A fresh preview is available if browser storage is restricted. */
  }
  const now = Date.now()
  return {
    entity: 'personal',
    company: '',
    members: [
      {
        id: 'owner',
        phone: '+86 156****0001',
        alias: '',
        role: 'owner',
        pending: false,
        at: now,
      },
    ],
    projects: [
      {
        id: defaultProjectId,
        name: '',
        description: '',
        memberIds: ['owner'],
        at: now,
      },
    ],
    keys: [],
    usage: [],
    deposits: [],
  }
}
export function consoleBalance(db: ConsoleStore, credit: number) {
  return (
    Math.round(credit * 100) +
    db.deposits.reduce((n, r) => n + (r.settled ? r.cents : 0), 0) -
    db.usage.reduce((n, r) => n + r.cents, 0)
  )
}
export function downloadTable(name: string, rows: string[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((value) => {
          const clean = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
          return `"${clean.replaceAll('"', '""')}"`
        })
        .join(',')
    )
    .join('\r\n')
  const url = URL.createObjectURL(
    new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' })
  )
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export type ConsoleContext = {
  db: ConsoleStore
  update: (fn: (old: ConsoleStore) => ConsoleStore) => void
  notify: (message: string) => void
  credit: number
  owner: string
}

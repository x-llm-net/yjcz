import {
  ArrowDown,
  ArrowUp,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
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
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

export function PageTitle({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <header className='dc-title'>
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </header>
  )
}
export function Panel({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return <section className={`dc-panel ${className}`}>{children}</section>
}
export function Metrics({
  items,
}: {
  items: { label: string; value: ReactNode; icon: ReactNode }[]
}) {
  return (
    <div className='dc-metrics'>
      {items.map((item) => (
        <div key={item.label} className='dc-metric'>
          <span>
            {item.icon}
            {item.label}
          </span>
          <strong>{item.value}</strong>
        </div>
      ))}
    </div>
  )
}
export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  return (
    <label className='dc-search'>
      <Search size={17} aria-hidden />
      <Input
        value={value}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
export function Tabs({
  items,
  active,
  onChange,
}: {
  items: { id: string; label: ReactNode }[]
  active: string
  onChange: (id: string) => void
}) {
  return (
    <div className='dc-tabs'>
      {items.map((item) => (
        <button
          type='button'
          key={item.id}
          aria-pressed={item.id === active}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
export function DataTable({
  headers,
  rows,
  empty,
  toolbar,
  paginationScope,
  sort,
}: {
  headers: string[]
  rows: { id: string; cells: ReactNode[] }[]
  empty: string
  toolbar?: ReactNode
  paginationScope?: string
  sort?: {
    column: number
    direction: 'ascending' | 'descending'
    onToggle: () => void
  }
}) {
  const { t } = useTranslation()
  const [size, setSize] = useState(20)
  const [pagination, setPagination] = useState({
    page: 1,
    scope: paginationScope,
  })
  const last = Math.max(1, Math.ceil(rows.length / size))
  const current =
    pagination.scope === paginationScope ? Math.min(pagination.page, last) : 1
  if (
    paginationScope !== undefined &&
    (pagination.scope !== paginationScope || pagination.page !== current)
  ) {
    setPagination({ page: current, scope: paginationScope })
  }
  return (
    <div className='dc-tablebox'>
      {toolbar && <div className='dc-toolbar'>{toolbar}</div>}
      <div className='dc-scroll'>
        <table>
          <thead>
            <tr>
              {headers.map((header, index) =>
                sort?.column === index ? (
                  <th key={header} aria-sort={sort.direction}>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='-ms-2'
                      onClick={sort.onToggle}
                    >
                      {header}
                      {sort.direction === 'ascending' ? (
                        <ArrowUp aria-hidden='true' />
                      ) : (
                        <ArrowDown aria-hidden='true' />
                      )}
                    </Button>
                  </th>
                ) : (
                  <th key={header}>{header}</th>
                )
              )}
            </tr>
          </thead>
          <tbody>
            {rows.slice((current - 1) * size, current * size).map((row) => (
              <tr key={row.id}>
                {row.cells.map((v, i) => (
                  <td key={headers[i]}>{v}</td>
                ))}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={headers.length} className='dc-empty'>
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className='dc-pagination'>
        <label>
          {t('Per page', { defaultValue: '每页' })}
          <select
            value={size}
            onChange={(e) => {
              setSize(Number(e.target.value))
              setPagination({ page: 1, scope: paginationScope })
            }}
          >
            {[10, 20, 50].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <span>
          {t('{{count}} records', {
            defaultValue: '共 {{count}} 条',
            count: rows.length,
          })}
        </span>
        <div className='dc-page-actions'>
          <button
            type='button'
            disabled={current === 1}
            aria-label={t('Previous page', { defaultValue: '上一页' })}
            onClick={() =>
              setPagination({ page: current - 1, scope: paginationScope })
            }
          >
            <ChevronLeft size={15} />
          </button>
          <b>{current}</b>
          <button
            type='button'
            disabled={current === last}
            aria-label={t('Next page', { defaultValue: '下一页' })}
            onClick={() =>
              setPagination({ page: current + 1, scope: paginationScope })
            }
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </div>
  )
}
export function ConsoleDialog({
  title,
  description,
  open,
  close,
  children,
}: {
  title: string
  description?: string
  open: boolean
  close: () => void
  children: ReactNode
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className='dc-dialog'>
        <DialogTitle>{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
        {children}
      </DialogContent>
    </Dialog>
  )
}
export function FormActions({
  close,
  save,
  pending = false,
  saveDisabled = false,
}: {
  close: () => void
  save: string
  pending?: boolean
  saveDisabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <DialogFooter>
      <Button
        type='button'
        variant='outline'
        onClick={close}
        disabled={pending}
      >
        {t('Cancel', { defaultValue: '取消' })}
      </Button>
      <Button
        type='submit'
        className='dc-primary'
        disabled={pending || saveDisabled}
      >
        {save}
      </Button>
    </DialogFooter>
  )
}

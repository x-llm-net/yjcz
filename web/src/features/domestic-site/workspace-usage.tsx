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
import { isAxiosError } from 'axios'
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  Info,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatPricingTierLabel } from '@/features/pricing/lib/pricing-tier-label'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import dayjs from '@/lib/dayjs'
import { formatLogQuota, formatNumber } from '@/lib/format'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { monthLabel } from './console-data'
import { Metrics, PageTitle, Panel } from './console-ui'
import { beijingDate, daySeconds } from './lib/usage-days'
import {
  normalizeRequestId,
  normalizeTaskId,
  requestIdMaxBytes,
  taskIdMaxBytes,
} from './request-id'
import { useProjectScope } from './use-project-scope'
import { WorkspaceAccountPicker } from './workspace-account-picker'
import { WorkspaceUsageTrend, type DailyUsage } from './workspace-usage-trend'

import './console-pages.css'
import './workspace-usage.css'

type Result<T> = { success: boolean; message?: string; data?: T }
type MediaUsage = {
  seconds?: number
  resolution?: string
  image_count?: number
  images_up_to_1_5k?: number
  images_above_1_5k?: number
}
type Item = {
  id: number
  project_id: number
  project_name?: string
  request_id: string
  task_id?: string
  created_at: number
  key_id: number
  key_name: string
  model_name: string
  discount_basis_points?: number
  event_type: 'charge' | 'refund'
  quota: number
  input_tokens: number
  output_tokens: number
  matched_tier?: string
  media_usage?: MediaUsage
  media_usage_stage?: 'estimated' | 'settled'
}

function MediaUsageCell(
  props: Pick<Item, 'media_usage' | 'media_usage_stage'>
) {
  const { t, i18n } = useTranslation()
  const media = props.media_usage
  const stage = props.media_usage_stage
  if (!media || !stage) return <TableCell>—</TableCell>

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <TableCell className='min-w-36'>
      <div className='text-muted-foreground' data-table-text='secondary'>
        {stage === 'estimated'
          ? t('Estimated media usage')
          : t('Settled media usage')}
      </div>
      {media.seconds !== undefined && (
        <div>
          {t('Billable duration')} {formatNumber(media.seconds, locale)}{' '}
          {t('seconds')}
        </div>
      )}
      {media.resolution && <div>{media.resolution}</div>}
      {media.image_count !== undefined && (
        <div>
          {t('Billable image count')} {formatNumber(media.image_count, locale)}
        </div>
      )}
      {media.images_up_to_1_5k !== undefined && (
        <div>
          {t('Up to 1.5K')} {formatNumber(media.images_up_to_1_5k, locale)}
        </div>
      )}
      {media.images_above_1_5k !== undefined && (
        <div>
          {t('Above 1.5K')} {formatNumber(media.images_above_1_5k, locale)}
        </div>
      )}
    </TableCell>
  )
}

export type Usage = {
  page: number
  page_size: number
  total: number
  charged_quota: number
  refunded_quota: number
  net_quota: number
  input_tokens: number
  output_tokens: number
  items: Item[]
  daily?: DailyUsage[]
  project_summary?: {
    project_id: number
    project_name: string
    charged_quota: number
    refunded_quota: number
    net_quota: number
  }[]
  filters?: {
    keys: { id: number; name: string }[]
    models: string[]
    members?: { id: number; name: string }[]
  }
  has_recorded_error?: boolean
}

type UsageReport = {
  start: string
  end: string
  linkedDate?: string
  pagination?: { scope: string; page: number }
}

const allUsageFilters = {
  memberId: 0,
  tokenId: 0,
  modelName: '',
  requestId: '',
  taskId: '',
}
const maxDailyTrendDays = 93
const billRefreshSeconds = 15

function BillingMonths(props: {
  userId: number
  path: string
  currentMonth: string
  canRead: boolean
}) {
  const { t } = useTranslation()
  const previousMonth = dayjs(`${props.currentMonth}-01`)
    .subtract(1, 'month')
    .format('YYYY-MM')
  const months = [props.currentMonth, previousMonth]
  const monthly = useQuery({
    queryKey: ['domestic-billing-months', props.userId, props.path, ...months],
    enabled: props.canRead,
    queryFn: ({ signal }) =>
      Promise.all(
        months.map(async (month) => {
          const start = `${month}-01`
          const end = dayjs(start).add(1, 'month').format('YYYY-MM-DD')
          const { data } = await api.get<Result<Usage>>(props.path, {
            signal,
            skipErrorHandler: true,
            params: {
              start_timestamp: Date.parse(`${start}T00:00:00+08:00`) / 1000,
              end_timestamp: Date.parse(`${end}T00:00:00+08:00`) / 1000,
              skip_filter_options: true,
              page: 1,
              page_size: 1,
            },
          })
          const totals = requireServerSuccess(data).data
          if (!totals) throw new Error('Invalid response')
          return { month, totals }
        })
      ),
  })
  const current = monthly.data?.[0]?.totals

  return (
    <>
      <div className='dc-bills-current'>
        <h2>{t('Current month')}</h2>
        <Metrics
          items={[
            {
              label: t('Charges'),
              value: current ? formatLogQuota(current.charged_quota) : '—',
              icon: <ArrowUpRight aria-hidden='true' />,
            },
            {
              label: t('Refunds'),
              value: current ? formatLogQuota(current.refunded_quota) : '—',
              icon: <ArrowDownLeft aria-hidden='true' />,
            },
            {
              label: t('Net charges'),
              value: current ? formatLogQuota(current.net_quota) : '—',
              icon: <Calculator aria-hidden='true' />,
            },
          ]}
        />
        <p className='dc-bills-note'>
          <Info size={13} aria-hidden='true' />
          {t('Totals update as charges and refunds are recorded.')}
        </p>
      </div>
      <div className='dc-bills-section'>
        <h2>{t('Monthly statements')}</h2>
        <Panel className='dc-bills-monthly'>
          {monthly.isPending && props.canRead && (
            <p role='status' className='dc-bills-note'>
              {t('Loading…')}
            </p>
          )}
          {monthly.isError && (
            <p role='alert' className='dc-bills-note'>
              {getServerErrorMessage(monthly.error)}
              <Button
                size='sm'
                variant='outline'
                onClick={() => void monthly.refetch()}
              >
                {t('Retry')}
              </Button>
            </p>
          )}
          {monthly.data && (
            <div
              className='dc-bills-table-scroll'
              role='region'
              tabIndex={0}
              aria-label={t('Monthly statements')}
            >
              <Table withContainer={false} aria-label={t('Monthly statements')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('Billing month')}</TableHead>
                    <TableHead>{t('Charges')}</TableHead>
                    <TableHead>{t('Refunds')}</TableHead>
                    <TableHead>{t('Net charges')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {monthly.data.map(({ month, totals }) => (
                    <TableRow key={month}>
                      <TableCell>{month.replace('-', '/')}</TableCell>
                      <TableCell>
                        {formatLogQuota(totals.charged_quota)}
                      </TableCell>
                      <TableCell>
                        {formatLogQuota(totals.refunded_quota)}
                      </TableCell>
                      <TableCell>{formatLogQuota(totals.net_quota)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Panel>
      </div>
    </>
  )
}

function UsageIdFilter(props: {
  id: 'usage-request-id' | 'usage-task-id'
  label: string
  value: string
  maxBytes: number
  invalid: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const bytes = new TextEncoder().encode(props.value.trim()).length
  const errorId = `${props.id}-error`
  return (
    <label className='grid min-w-0 gap-1 text-sm'>
      {props.label}
      <Input
        id={props.id}
        autoComplete='off'
        spellCheck={false}
        value={props.value}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.invalid ? errorId : undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.invalid && (
        <span id={errorId} role='alert' className='text-destructive text-xs'>
          {bytes > props.maxBytes ? (
            <>
              {bytes}/{t('{{bytes}} bytes', { bytes: props.maxBytes })}
            </>
          ) : (
            t('Invalid request parameter format')
          )}
        </span>
      )}
    </label>
  )
}

export function DomesticWorkspaceUsage(props: {
  userId: number
  mode: 'usage' | 'bills'
}) {
  const { t, i18n } = useTranslation()
  const scope = useProjectScope(props.userId, true)
  const { project, projects, workspace } = scope
  const usageMode = props.mode === 'usage'
  const requestIds = scope.searchParams.getAll('request_id')
  const linkedRequestId =
    (requestIds.length === 1 && normalizeRequestId(requestIds[0])) || ''
  const taskIds = scope.searchParams.getAll('task_id')
  const linkedTaskId =
    (taskIds.length === 1 && normalizeTaskId(taskIds[0])) || ''
  const locateReceipt =
    usageMode &&
    scope.searchParams.getAll('locate_receipt').length === 1 &&
    scope.searchParams.get('locate_receipt') === '1' &&
    scope.accountId === undefined &&
    scope.projectId === undefined &&
    requestIds.length + taskIds.length === 1 &&
    Boolean(linkedRequestId || linkedTaskId)
  const location = useQuery({
    queryKey: [
      'domestic-receipt-location',
      props.userId,
      linkedRequestId,
      linkedTaskId,
    ],
    enabled: locateReceipt,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      try {
        const { data } = await api.get<
          Result<{ account_id: number; project_id: number } | null>
        >('/api/domestic/usage/locate', {
          signal,
          skipErrorHandler: true,
          timeout: 10_000,
          params: linkedRequestId
            ? { request_id: linkedRequestId }
            : { task_id: linkedTaskId },
        })
        const match = requireServerSuccess(data).data
        if (
          !match ||
          !Number.isSafeInteger(match.account_id) ||
          match.account_id <= 0 ||
          !Number.isSafeInteger(match.project_id) ||
          match.project_id <= 0
        ) {
          return null
        }
        return match
      } catch (error) {
        if (signal.aborted) throw error
        // Older gateways and receipts that have not been posted still open the
        // authenticated usage page with the original request or task filter.
        return null
      }
    },
  })
  const replaceSearchParams = scope.replaceSearchParams
  useEffect(() => {
    if (!locateReceipt || !location.isSuccess || location.isFetching) return
    const match = location.data
    replaceSearchParams({
      locate_receipt: '',
      ...(match && {
        account_id: String(match.account_id),
        project_id: String(match.project_id),
      }),
    })
  }, [
    locateReceipt,
    location.data,
    location.isFetching,
    location.isSuccess,
    replaceSearchParams,
  ])
  const canRead = scope.canRead && !locateReceipt
  const linkedFilters = JSON.stringify([linkedRequestId, linkedTaskId])
  const focusedReceipt = Boolean(linkedRequestId || linkedTaskId)
  const [controlsOpen, setControlsOpen] = useState(false)
  const showControls = !usageMode || focusedReceipt || controlsOpen
  const [filterOptionsExpanded, setFilterOptionsExpanded] = useState(false)
  const skipFilterOptions = focusedReceipt && !filterOptionsExpanded
  const queryClient = useQueryClient()
  const usageReport = useState<UsageReport>()
  const billingReport = useState<UsageReport>()
  const dates = scope.searchParams.getAll('date')
  const date = dates[0] ?? ''
  const dateTime = Date.parse(`${date}T00:00:00Z`)
  const linkedDate =
    usageMode &&
    !focusedReceipt &&
    dates.length === 1 &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(dateTime) &&
    new Date(dateTime).toISOString().slice(0, 10) === date
      ? date
      : undefined
  const [savedReport, setSavedReport] = usageMode ? usageReport : billingReport
  const report =
    savedReport?.linkedDate === linkedDate ? savedReport : undefined
  const setReport = (next: UsageReport) =>
    setSavedReport({ ...next, linkedDate })
  const now = Date.now()
  const today = beijingDate.format(now)
  const last30Start = beijingDate.format(now - 29 * daySeconds * 1000)
  let defaultStart = ''
  let defaultEnd = ''
  if (!focusedReceipt) {
    if (usageMode) {
      defaultStart = linkedDate ?? last30Start
      defaultEnd = linkedDate ?? today
    } else {
      defaultStart = `${monthLabel(now)}-01`
      defaultEnd = dayjs(defaultStart).endOf('month').format('YYYY-MM-DD')
    }
  }
  const start = report?.start ?? defaultStart
  const end = report?.end ?? defaultEnd
  const startInput = useRef<HTMLInputElement>(null)
  const projectInput = useRef<HTMLSelectElement>(null)
  const [pageSize, setPageSize] = useState(20)
  const projectNames = new Map(
    projects.map((item) => [
      item.id,
      item.is_default ? t('Default project') : item.name,
    ])
  )
  const billingMonth =
    start.endsWith('-01') &&
    dayjs(start).endOf('month').format('YYYY-MM-DD') === end
      ? start.slice(0, 7)
      : ''
  const invalidRange = Boolean(start && end && start > end)
  const startTimestamp = start
    ? Date.parse(`${start}T00:00:00+08:00`) / 1000
    : undefined
  const endTimestamp = end
    ? Date.parse(`${end}T00:00:00+08:00`) / 1000 + daySeconds
    : undefined
  const showDailyTrend =
    usageMode &&
    startTimestamp !== undefined &&
    endTimestamp !== undefined &&
    !invalidRange &&
    endTimestamp - startTimestamp <= maxDailyTrendDays * daySeconds
  const accountPath =
    scope.accountId === undefined
      ? '/api/domestic/usage'
      : `/api/domestic/workspaces/${scope.accountId}/usage`
  const path = project
    ? `/api/domestic/projects/${project.id}/usage`
    : accountPath
  const showProjectSummary =
    scope.showAll && scope.projectId === undefined && !focusedReceipt
  const filterScope = `${props.userId}/${props.mode}/${usageMode ? path : accountPath}`
  const paginationScope = JSON.stringify([filterScope, path, linkedFilters])
  const page =
    report?.pagination?.scope === paginationScope ? report.pagination.page : 1
  const setPage = (page: number) =>
    setReport({ start, end, pagination: { scope: paginationScope, page } })
  const initialFilters = {
    ...allUsageFilters,
    requestId: linkedRequestId,
    taskId: linkedTaskId,
  }
  const [selection, setSelection] = useState({
    scope: filterScope,
    linkedFilters,
    applied: initialFilters,
    draft: initialFilters,
  })
  const sameScope =
    selection.scope === filterScope && selection.linkedFilters === linkedFilters
  const applied = sameScope ? selection.applied : initialFilters
  const draft = sameScope ? selection.draft : initialFilters
  const canFilterByMember =
    workspace.data?.account?.kind === 'enterprise' &&
    (scope.showAll || project?.project_role === 'admin')
  const memberId = canFilterByMember ? applied.memberId : 0
  const draftMemberId = canFilterByMember ? draft.memberId : 0
  const requestId = draft.requestId.trim()
  const taskId = draft.taskId.trim()
  const invalidRequestId = Boolean(requestId && !normalizeRequestId(requestId))
  const invalidTaskId = Boolean(taskId && !normalizeTaskId(taskId))
  const changed =
    memberId !== draftMemberId ||
    applied.tokenId !== draft.tokenId ||
    applied.modelName !== draft.modelName ||
    applied.requestId !== requestId ||
    applied.taskId !== taskId
  const canClear =
    changed ||
    memberId > 0 ||
    applied.tokenId > 0 ||
    Boolean(
      applied.modelName ||
      applied.requestId ||
      draft.requestId ||
      applied.taskId ||
      draft.taskId
    )
  function applyFilters(filters: typeof allUsageFilters) {
    if (usageMode && !focusedReceipt) {
      setControlsOpen(false)
    }
    const nextLinkedRequestId = linkedRequestId ? filters.requestId : ''
    const nextLinkedTaskId = linkedTaskId ? filters.taskId : ''
    const nextLinkedFilters = JSON.stringify([
      nextLinkedRequestId,
      nextLinkedTaskId,
    ])
    setSelection({
      scope: filterScope,
      linkedFilters: nextLinkedFilters,
      applied: filters,
      draft: filters,
    })
    setPage(1)
    if (linkedFilters !== nextLinkedFilters) {
      scope.replaceSearchParams({
        ...(linkedRequestId ? { request_id: nextLinkedRequestId } : {}),
        ...(linkedTaskId ? { task_id: nextLinkedTaskId } : {}),
      })
    }
  }
  const filters = {
    ...(memberId ? { member_id: memberId } : {}),
    ...(applied.tokenId ? { token_id: applied.tokenId } : {}),
    ...(applied.modelName ? { model_name: applied.modelName } : {}),
    ...(applied.requestId ? { request_id: applied.requestId } : {}),
    ...(applied.taskId ? { task_id: applied.taskId } : {}),
    start_timestamp: startTimestamp,
    end_timestamp: endTimestamp,
  }
  const exportCsv = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!canRead || invalidRange) return
      let file: Blob
      try {
        const response = await api.get<Blob>(`${path}/export`, {
          params: filters,
          responseType: 'blob',
          skipErrorHandler: true,
        })
        file = response.data
        if (
          !(file instanceof Blob) ||
          !file.type.toLowerCase().startsWith('text/csv')
        ) {
          throw new Error(t('Failed to export logs'))
        }
      } catch (error) {
        if (
          isAxiosError(error) &&
          error.response?.data instanceof Blob &&
          error.response.data.type.includes('json')
        ) {
          const body: unknown = await new Response(error.response.data)
            .json()
            .catch(() => null)
          throw new Error(
            getServerErrorMessage(body, t('Failed to export logs'))
          )
        }
        throw error
      }
      const url = URL.createObjectURL(file)
      try {
        const anchor = document.createElement('a')
        anchor.href = url
        const scopeLabel = project ? `project-${project.id}` : 'account'
        anchor.download = `${[props.mode, scopeLabel, start, end]
          .filter(Boolean)
          .join('-')}.csv`
        anchor.click()
      } finally {
        URL.revokeObjectURL(url)
      }
    },
  })
  const includeRecordedError =
    usageMode && !!applied.requestId && !applied.taskId
  const usageKey = [
    'domestic-project-usage',
    props.userId,
    scope.accountId,
    scope.projectId,
    project?.id,
    project?.project_role,
    start,
    end,
    memberId,
    applied.tokenId,
    applied.modelName,
    applied.requestId,
    applied.taskId,
    includeRecordedError,
    showProjectSummary,
    page,
    pageSize,
  ]
  const liveBills =
    !usageMode &&
    canRead &&
    !invalidRange &&
    page === 1 &&
    (!start || start <= today) &&
    (!end || end >= today)
  const usage = useQuery({
    queryKey: [...usageKey, skipFilterOptions],
    enabled: canRead && !invalidRange,
    refetchInterval: liveBills ? billRefreshSeconds * 1000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: liveBills ? 'always' : false,
    meta: usageMode ? undefined : { errorToast: false },
    queryFn: async ({ signal }) => {
      const { data } = await api.get<Result<Usage>>(path, {
        signal,
        skipErrorHandler: true,
        params: {
          ...filters,
          ...(showDailyTrend ? { daily: true } : {}),
          ...(showProjectSummary ? { project_summary: true } : {}),
          ...(includeRecordedError ? { include_recorded_error: true } : {}),
          ...(skipFilterOptions ? { skip_filter_options: true } : {}),
          page,
          page_size: pageSize,
        },
      })
      const reply = requireServerSuccess(data).data
      if (!reply || !Array.isArray(reply.items)) {
        throw new Error('Invalid response')
      }
      return reply
    },
  })
  const compactResult =
    focusedReceipt && !skipFilterOptions
      ? queryClient.getQueryData<Usage>([...usageKey, true])
      : undefined
  const result = usage.data ?? compactResult
  const hasDailyCosts = result?.daily?.some(
    (day) => day.charged_quota || day.refunded_quota
  )
  const showMediaUsage =
    Boolean(applied.requestId || applied.taskId) &&
    result?.items.some((item) => item.media_usage && item.media_usage_stage)
  const memberOptions = usage.data?.filters?.members ?? []
  const showMemberFilter =
    canFilterByMember && (memberOptions.length > 0 || draftMemberId > 0)
  const keyOptions = usage.data?.filters?.keys ?? []
  const modelOptions = usage.data?.filters?.models ?? []
  const loadingFilterOptions =
    focusedReceipt && !skipFilterOptions && !usage.data
  const periodLabel =
    start === last30Start && end === today ? t('Last 30 days') : t('Time range')
  const appliedLabels = [
    memberId && {
      key: 'member',
      label:
        memberOptions.find((option) => option.id === memberId)?.name ||
        `#${memberId}`,
    },
    applied.tokenId && {
      key: 'token',
      label:
        keyOptions.find((option) => option.id === applied.tokenId)?.name ||
        `#${applied.tokenId}`,
    },
    applied.modelName && { key: 'model', label: applied.modelName },
    applied.requestId && { key: 'request', label: applied.requestId },
    applied.taskId && { key: 'task', label: applied.taskId },
  ]
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'short',
    timeStyle: 'medium',
  })
  const workspacePicker = (
    <WorkspaceAccountPicker scope={scope} onChange={() => setPage(1)} />
  )
  const exportButton = (
    <Button
      variant='outline'
      disabled={!canRead || invalidRange || !result || exportCsv.isPending}
      aria-busy={exportCsv.isPending}
      onClick={() => exportCsv.mutate()}
    >
      <Download aria-hidden='true' size={16} />
      {exportCsv.isPending
        ? t('Exporting CSV…', { defaultValue: '正在导出 CSV…' })
        : t('Export CSV', { defaultValue: '导出 CSV' })}
    </Button>
  )
  return (
    <section className={usageMode ? 'dc dc-usage' : 'dc dc-bills'}>
      {!usageMode && (
        <p className='dc-breadcrumb'>
          {t('Account management')}
          <ChevronRight size={12} aria-hidden='true' />
          <b>{t('Bills')}</b>
        </p>
      )}
      <PageTitle
        title={usageMode ? t('Usage analytics') : t('Bills')}
        description={
          usageMode
            ? t('Recorded usage and billing for API keys in your projects.', {
                defaultValue: '账户下项目密钥的实际用量与计费流水。',
              })
            : undefined
        }
      >
        {usageMode && !focusedReceipt && (
          <div className='dc-usage-header-controls'>
            <Button
              variant='outline'
              aria-controls='domestic-usage-controls'
              aria-expanded={showControls}
              onClick={() => setControlsOpen((open) => !open)}
            >
              <Filter size={14} aria-hidden='true' />
              {t('Filter')}
            </Button>
            <Button
              className='dc-usage-period-button'
              variant='outline'
              aria-label={t('Time range')}
              aria-controls='domestic-usage-controls'
              aria-expanded={showControls}
              onClick={() => {
                setControlsOpen(true)
                requestAnimationFrame(() => startInput.current?.focus())
              }}
            >
              {periodLabel}
              <CalendarRange size={14} aria-hidden='true' />
            </Button>
          </div>
        )}
        {usageMode && exportButton}
      </PageTitle>
      {!usageMode && !focusedReceipt && (
        <BillingMonths
          userId={props.userId}
          path={path}
          currentMonth={monthLabel(now)}
          canRead={canRead}
        />
      )}
      {!usageMode && (
        <div className='dc-bills-details-heading'>
          <h2>{t('Consumption details')}</h2>
          <div className='dc-bills-details-actions'>
            {liveBills && usage.isSuccess && (
              <span>
                {t('Refreshes every {{count}} seconds', {
                  count: billRefreshSeconds,
                })}
              </span>
            )}
            {exportButton}
          </div>
        </div>
      )}
      {exportCsv.isError && (
        <p role='alert'>
          {getServerErrorMessage(exportCsv.error, t('Failed to export logs'))}
        </p>
      )}
      {usageMode && !focusedReceipt && appliedLabels.some(Boolean) && (
        <div className='dc-usage-filter-strip'>
          {appliedLabels.map((item) =>
            item ? <span key={item.key}>{item.label}</span> : null
          )}
          <Button
            variant='outline'
            size='sm'
            disabled={!canClear}
            onClick={() => applyFilters(allUsageFilters)}
          >
            {t('Clear')}
          </Button>
        </div>
      )}
      <Panel className={usageMode ? 'dc-usage-filters' : 'dc-bills-filters'}>
        <div
          id='domestic-usage-controls'
          hidden={!showControls && workspace.isSuccess && scope.canRead}
        >
          {!locateReceipt && (usageMode || !workspace.isSuccess) && (
            <div className={usageMode ? 'dc-usage-workspaces' : undefined}>
              {workspacePicker}
            </div>
          )}
          {(workspace.isPending || locateReceipt) && (
            <p role='status'>{t('Loading…')}</p>
          )}
          {workspace.isError && (
            <p role='alert'>
              {getServerErrorMessage(workspace.error)}{' '}
              <Button
                size='sm'
                variant='outline'
                onClick={() => void workspace.refetch()}
              >
                {t('Retry')}
              </Button>
            </p>
          )}

          {workspace.isSuccess && !locateReceipt && (
            <>
              <div className='dc-usage-scope flex flex-wrap items-end gap-4'>
                {!usageMode && (
                  <div className='dc-bills-workspaces'>{workspacePicker}</div>
                )}
                <label className='dc-usage-project grid gap-1 text-sm'>
                  {t('Project')}
                  <NativeSelect
                    ref={projectInput}
                    value={project?.id ?? (scope.canRead ? 0 : '')}
                    onChange={(e) => {
                      setPage(1)
                      scope.select(
                        scope.accountId,
                        Number(e.target.value) || undefined
                      )
                    }}
                  >
                    {!scope.canRead && (
                      <NativeSelectOption value='' disabled>
                        {t('No matching projects')}
                      </NativeSelectOption>
                    )}
                    {scope.showAll && (
                      <NativeSelectOption value={0}>
                        {t('All projects')}
                      </NativeSelectOption>
                    )}
                    {projects.map((p) => (
                      <NativeSelectOption key={p.id} value={p.id}>
                        {p.is_default ? t('Default project') : p.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
                {!usageMode && focusedReceipt && (
                  <label className='grid gap-1 text-sm'>
                    {t('Billing month')}
                    <Input
                      type='month'
                      className='w-auto'
                      value={billingMonth}
                      onChange={(event) => {
                        const month = event.target.value
                        const firstDay = month ? `${month}-01` : ''
                        setReport({
                          start: firstDay,
                          end: firstDay
                            ? dayjs(firstDay)
                                .endOf('month')
                                .format('YYYY-MM-DD')
                            : '',
                        })
                      }}
                    />
                  </label>
                )}
                <fieldset className='dc-usage-period flex flex-wrap items-center gap-2'>
                  <legend className='mb-1 text-sm'>
                    {t('Period (Beijing time)')}
                  </legend>
                  <div className='dc-usage-dates flex items-center gap-2'>
                    <Input
                      ref={startInput}
                      aria-label={t('Start')}
                      type='date'
                      className='w-auto'
                      value={start}
                      max={end || undefined}
                      onChange={(e) => {
                        setReport({ start: e.target.value, end })
                      }}
                    />
                    <span aria-hidden='true'>–</span>
                    <Input
                      aria-label={t('End')}
                      type='date'
                      className='w-auto'
                      value={end}
                      min={start || undefined}
                      onChange={(e) => {
                        setReport({ start, end: e.target.value })
                      }}
                    />
                  </div>
                  {usageMode &&
                    [
                      { days: 7, label: t('Last 7 days') },
                      { days: 30, label: t('Last 30 days') },
                    ].map(({ days, label }) => (
                      <Button
                        key={days}
                        size='sm'
                        variant='ghost'
                        aria-pressed={
                          !!startTimestamp &&
                          !!endTimestamp &&
                          endTimestamp - startTimestamp === days * daySeconds &&
                          end === beijingDate.format(Date.now())
                        }
                        onClick={() => {
                          const now = Date.now()
                          setReport({
                            start: beijingDate.format(
                              now - (days - 1) * daySeconds * 1000
                            ),
                            end: beijingDate.format(now),
                          })
                        }}
                      >
                        {label}
                      </Button>
                    ))}
                  <Button
                    size={usageMode ? 'sm' : 'default'}
                    variant='ghost'
                    disabled={!start && !end}
                    onClick={() => {
                      setReport({ start: '', end: '' })
                    }}
                  >
                    {usageMode ? t('Reset') : t('Clear dates')}
                  </Button>
                </fieldset>
              </div>
              {scope.canRead && (
                <form
                  className='dc-usage-filter-form mt-3 flex flex-wrap items-end gap-2'
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (invalidRange || invalidRequestId || invalidTaskId) {
                      return
                    }
                    if (changed) {
                      applyFilters({
                        ...draft,
                        memberId: draftMemberId,
                        requestId,
                        taskId,
                      })
                    } else if (!usageMode) {
                      void usage.refetch({ cancelRefetch: false })
                    }
                  }}
                >
                  {focusedReceipt && (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      aria-controls='domestic-usage-filter-options'
                      aria-expanded={filterOptionsExpanded}
                      disabled={usage.isPending && !result}
                      onClick={() => setFilterOptionsExpanded((open) => !open)}
                    >
                      {t('Filters')}
                    </Button>
                  )}
                  <div
                    id='domestic-usage-filter-options'
                    aria-busy={loadingFilterOptions && usage.isPending}
                    className={
                      skipFilterOptions
                        ? 'hidden'
                        : 'dc-usage-filter-options flex flex-wrap items-end gap-2'
                    }
                  >
                    {showMemberFilter && (
                      <div className='grid max-w-full min-w-0 gap-1 text-sm'>
                        <label htmlFor='usage-member'>{t('Member')}</label>
                        <NativeSelect
                          id='usage-member'
                          className='max-w-full'
                          value={draftMemberId}
                          disabled={usage.isPending}
                          aria-describedby='usage-member-description'
                          onChange={(event) =>
                            setSelection({
                              scope: filterScope,
                              linkedFilters,
                              applied,
                              draft: {
                                ...draft,
                                memberId: Number(event.target.value),
                              },
                            })
                          }
                        >
                          <NativeSelectOption value={0}>
                            {t('All members and project keys')}
                          </NativeSelectOption>
                          {draftMemberId > 0 &&
                            !memberOptions.some(
                              (member) => member.id === draftMemberId
                            ) && (
                              <NativeSelectOption value={draftMemberId}>
                                #{draftMemberId}
                              </NativeSelectOption>
                            )}
                          {memberOptions.map((member) => (
                            <NativeSelectOption
                              key={member.id}
                              value={member.id}
                            >
                              {member.name
                                ? `${member.name} · #${member.id}`
                                : `#${member.id}`}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      </div>
                    )}
                    <label className='grid min-w-0 gap-1 text-sm'>
                      {t('API Key')}
                      <NativeSelect
                        value={draft.tokenId}
                        disabled={loadingFilterOptions}
                        onChange={(event) =>
                          setSelection({
                            scope: filterScope,
                            linkedFilters,
                            applied,
                            draft: {
                              ...draft,
                              tokenId: Number(event.target.value),
                            },
                          })
                        }
                      >
                        <NativeSelectOption value={0}>
                          {t('All keys')}
                        </NativeSelectOption>
                        {draft.tokenId > 0 &&
                          !keyOptions.some(
                            (key) => key.id === draft.tokenId
                          ) && (
                            <NativeSelectOption value={draft.tokenId}>
                              #{draft.tokenId}
                            </NativeSelectOption>
                          )}
                        {keyOptions.map((key) => (
                          <NativeSelectOption key={key.id} value={key.id}>
                            {key.name
                              ? `${key.name} · #${key.id}`
                              : `#${key.id}`}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className='grid min-w-0 gap-1 text-sm'>
                      {t('Model')}
                      <NativeSelect
                        value={draft.modelName}
                        disabled={loadingFilterOptions}
                        onChange={(event) =>
                          setSelection({
                            scope: filterScope,
                            linkedFilters,
                            applied,
                            draft: { ...draft, modelName: event.target.value },
                          })
                        }
                      >
                        <NativeSelectOption value=''>
                          {t('All models')}
                        </NativeSelectOption>
                        {draft.modelName &&
                          !modelOptions.includes(draft.modelName) && (
                            <NativeSelectOption value={draft.modelName}>
                              {draft.modelName}
                            </NativeSelectOption>
                          )}
                        {modelOptions.map((model) => (
                          <NativeSelectOption key={model} value={model}>
                            {model}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </label>
                    {loadingFilterOptions && usage.isPending && result && (
                      <p role='status'>{t('Loading…')}</p>
                    )}
                    {showMemberFilter && (
                      <p
                        id='usage-member-description'
                        className='text-muted-foreground basis-full text-xs'
                      >
                        {t(
                          'Filters by the creator of personal API keys. Shared project keys are included in the unfiltered view.'
                        )}
                      </p>
                    )}
                  </div>
                  <UsageIdFilter
                    id='usage-request-id'
                    label={t('Request ID')}
                    value={draft.requestId}
                    maxBytes={requestIdMaxBytes}
                    invalid={invalidRequestId}
                    onChange={(requestId) =>
                      setSelection({
                        scope: filterScope,
                        linkedFilters,
                        applied,
                        draft: { ...draft, requestId },
                      })
                    }
                  />
                  <UsageIdFilter
                    id='usage-task-id'
                    label={t('Task ID')}
                    value={draft.taskId}
                    maxBytes={taskIdMaxBytes}
                    invalid={invalidTaskId}
                    onChange={(taskId) =>
                      setSelection({
                        scope: filterScope,
                        linkedFilters,
                        applied,
                        draft: { ...draft, taskId },
                      })
                    }
                  />
                  <div className='dc-usage-filter-actions flex flex-wrap items-center gap-2'>
                    <Button
                      type='submit'
                      size={usageMode ? 'sm' : 'default'}
                      disabled={
                        (usageMode && !changed) ||
                        invalidRange ||
                        invalidRequestId ||
                        invalidTaskId
                      }
                    >
                      {usageMode ? t('Apply') : t('Query')}
                    </Button>
                    <Button
                      type='button'
                      size={usageMode ? 'sm' : 'default'}
                      variant='ghost'
                      disabled={!canClear}
                      onClick={() => applyFilters(allUsageFilters)}
                    >
                      {t('Clear filters')}
                    </Button>
                  </div>
                </form>
              )}
              {invalidRange && (
                <p role='alert'>{t('End time must be after start time.')}</p>
              )}
            </>
          )}
        </div>
      </Panel>
      {canRead && !invalidRange && (
        <>
          {usage.isPending && !result && (
            <div role='status' className={usageMode ? 'dc-usage-loading' : ''}>
              {usageMode ? (
                <>
                  <span className='sr-only'>{t('Loading…')}</span>
                  <div className='dc-usage-loading-metrics' aria-hidden='true'>
                    <Skeleton />
                    <Skeleton />
                  </div>
                  <Skeleton className='h-36' aria-hidden='true' />
                </>
              ) : (
                t('Loading…')
              )}
            </div>
          )}
          {usage.isError && (
            <p role='alert'>
              {getServerErrorMessage(usage.error)}{' '}
              <Button
                size='sm'
                variant='outline'
                onClick={() => void usage.refetch()}
              >
                {t('Retry')}
              </Button>
            </p>
          )}
          {result && (
            <>
              {includeRecordedError && result.has_recorded_error && (
                <p className='dc-callout' role='status'>
                  {t(
                    'An error was recorded for this request. A later attempt may have succeeded.'
                  )}
                </p>
              )}
              {usageMode && (
                <dl className='dc-usage-summary'>
                  <div>
                    <dt>{t('Net charges')}</dt>
                    <dd>{formatLogQuota(result.net_quota)}</dd>
                  </div>
                  <div>
                    <dt>{t('Total Tokens')}</dt>
                    <dd>
                      {formatNumber(
                        result.input_tokens + result.output_tokens,
                        locale
                      )}
                    </dd>
                  </div>
                </dl>
              )}
              {usageMode && !focusedReceipt && !showDailyTrend && (
                <div className='dc-usage-trend-hint'>
                  <CalendarRange size={18} aria-hidden='true' />
                  {t(
                    'Choose a date range of up to {{count}} days to view daily costs.',
                    {
                      count: maxDailyTrendDays,
                    }
                  )}
                </div>
              )}
              {usageMode && result.daily && hasDailyCosts && (
                <WorkspaceUsageTrend
                  rows={result.daily}
                  onViewDate={(date) => {
                    setReport({ start: date, end: date })
                    if (usageMode && !showControls) {
                      setControlsOpen(true)
                      requestAnimationFrame(() => startInput.current?.focus())
                    } else {
                      startInput.current?.focus()
                    }
                  }}
                />
              )}
              {usageMode &&
              showDailyTrend &&
              result.daily?.length &&
              !hasDailyCosts ? (
                <Panel className='dc-usage-trend'>
                  <h2>{t('Daily cost trend')}</h2>
                  <div className='dc-usage-chart-empty'>{t('No Data')}</div>
                </Panel>
              ) : null}
              {usageMode && (
                <div className='dc-usage-breakdowns'>
                  <Panel>
                    <h2>{t('Cost')}</h2>
                    <dl>
                      <div>
                        <dt>{t('Charges')}</dt>
                        <dd>{formatLogQuota(result.charged_quota)}</dd>
                      </div>
                      <div>
                        <dt>{t('Refunds')}</dt>
                        <dd>{formatLogQuota(result.refunded_quota)}</dd>
                      </div>
                    </dl>
                  </Panel>
                  <Panel>
                    <h2>{t('Usage')}</h2>
                    <dl>
                      <div>
                        <dt>{t('Input tokens')}</dt>
                        <dd>{formatNumber(result.input_tokens, locale)}</dd>
                      </div>
                      <div>
                        <dt>{t('Output tokens')}</dt>
                        <dd>{formatNumber(result.output_tokens, locale)}</dd>
                      </div>
                    </dl>
                  </Panel>
                </div>
              )}
              {showProjectSummary &&
                result.project_summary &&
                result.project_summary.length > 0 && (
                  <Panel>
                    <h2 className='mb-3 text-base font-semibold'>
                      {t('Project summary')}
                    </h2>
                    <Table aria-label={t('Project summary')}>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('Project')}</TableHead>
                          <TableHead className='text-right'>
                            {t('Charges')}
                          </TableHead>
                          <TableHead className='text-right'>
                            {t('Refunds')}
                          </TableHead>
                          <TableHead className='text-right'>
                            {t('Net charges')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {result.project_summary.map((row) => {
                          const name =
                            projectNames.get(row.project_id) || row.project_name
                          return (
                            <TableRow key={row.project_id}>
                              <TableCell>
                                <Button
                                  variant='link'
                                  className='h-auto px-0'
                                  onClick={() => {
                                    setPage(1)
                                    scope.select(
                                      scope.accountId,
                                      row.project_id
                                    )
                                    projectInput.current?.focus()
                                  }}
                                >
                                  {name}
                                </Button>
                              </TableCell>
                              <TableCell className='text-right'>
                                {formatLogQuota(row.charged_quota)}
                              </TableCell>
                              <TableCell className='text-right'>
                                {formatLogQuota(row.refunded_quota)}
                              </TableCell>
                              <TableCell className='text-right'>
                                {formatLogQuota(row.net_quota)}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </Panel>
                )}
              <Panel
                className={usageMode ? 'dc-usage-records' : 'dc-bills-records'}
              >
                {usageMode && (
                  <header className='dc-usage-records-header'>
                    <h2>{t('API usage records')}</h2>
                  </header>
                )}
                <div
                  className={
                    usageMode
                      ? 'dc-usage-records-scroll'
                      : 'dc-bills-table-scroll'
                  }
                  tabIndex={0}
                  role='region'
                  aria-label={
                    usageMode
                      ? t('API usage records')
                      : t('Consumption details')
                  }
                >
                  <Table withContainer={false}>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('Time')}</TableHead>
                        <TableHead>{t('Request ID')}</TableHead>
                        <TableHead>{t('Task ID')}</TableHead>
                        <TableHead>{t('Project')}</TableHead>
                        <TableHead>{t('Key')}</TableHead>
                        <TableHead>{t('Model')}</TableHead>
                        {showMediaUsage && (
                          <TableHead>{t('Billable media usage')}</TableHead>
                        )}
                        {usageMode && (
                          <>
                            <TableHead>{t('Input tokens')}</TableHead>
                            <TableHead>{t('Output tokens')}</TableHead>
                          </>
                        )}
                        <TableHead>{t('Type')}</TableHead>
                        <TableHead>{t('Percent of list price')}</TableHead>
                        <TableHead>{t('Amount')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.items.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell>
                            {dateFormat.format(row.created_at * 1000)}
                          </TableCell>
                          <TableCell>
                            {row.request_id ? (
                              <div className='dc-usage-request-id flex items-center gap-2'>
                                <span className='whitespace-nowrap'>
                                  {row.request_id}
                                </span>
                                <CopyButton
                                  value={row.request_id}
                                  aria-label={t('Copy {{field}}', {
                                    field: t('Request ID'),
                                  })}
                                />
                              </div>
                            ) : (
                              '—'
                            )}
                          </TableCell>
                          <TableCell className='max-w-48 break-all whitespace-normal'>
                            {row.task_id ? (
                              <div className='dc-usage-row-id flex items-center gap-1'>
                                <span className='max-w-48 break-all whitespace-normal'>
                                  {row.task_id}
                                </span>
                                {usageMode && (
                                  <CopyButton
                                    value={row.task_id}
                                    aria-label={t('Copy {{field}}', {
                                      field: t('Task ID'),
                                    })}
                                  />
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </TableCell>
                          <TableCell>
                            {projectNames.get(row.project_id) ??
                              row.project_name ??
                              (row.project_id ? `#${row.project_id}` : '—')}
                          </TableCell>
                          <TableCell>
                            {row.key_name || `#${row.key_id}`}
                          </TableCell>
                          <TableCell>
                            <span>{row.model_name || '—'}</span>
                            {row.matched_tier && (
                              <span className='text-muted-foreground block text-xs'>
                                {formatPricingTierLabel(row.matched_tier, t)}
                              </span>
                            )}
                            {!usageMode &&
                              row.event_type === 'charge' &&
                              (row.input_tokens > 0 ||
                                row.output_tokens > 0) && (
                                <div className='text-muted-foreground flex flex-wrap gap-x-3 text-xs'>
                                  <span>
                                    {t('Input tokens')}{' '}
                                    {formatNumber(row.input_tokens, locale)}
                                  </span>
                                  <span>
                                    {t('Output tokens')}{' '}
                                    {formatNumber(row.output_tokens, locale)}
                                  </span>
                                </div>
                              )}
                          </TableCell>
                          {showMediaUsage && (
                            <MediaUsageCell
                              media_usage={row.media_usage}
                              media_usage_stage={row.media_usage_stage}
                            />
                          )}
                          {usageMode && (
                            <>
                              <TableCell>
                                {formatNumber(row.input_tokens, locale)}
                              </TableCell>
                              <TableCell>
                                {formatNumber(row.output_tokens, locale)}
                              </TableCell>
                            </>
                          )}
                          <TableCell>
                            <span
                              className='dc-usage-event'
                              data-event={row.event_type}
                            >
                              {row.event_type === 'refund'
                                ? t('Refund')
                                : t('Charges')}
                            </span>
                          </TableCell>
                          <TableCell>
                            {row.discount_basis_points
                              ? new Intl.NumberFormat(locale, {
                                  style: 'percent',
                                  maximumFractionDigits: 2,
                                }).format(row.discount_basis_points / 10000)
                              : '—'}
                          </TableCell>
                          <TableCell>{formatLogQuota(row.quota)}</TableCell>
                        </TableRow>
                      ))}
                      {!result.items.length && (
                        <TableRow>
                          <TableCell
                            colSpan={
                              9 + (usageMode ? 2 : 0) + (showMediaUsage ? 1 : 0)
                            }
                            className='dc-empty'
                          >
                            {usageMode ? (
                              <EmptyState
                                className='dc-usage-empty'
                                icon={Activity}
                                title={t('No usage for these filters')}
                              />
                            ) : (
                              t('No usage for these filters')
                            )}
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
                <nav aria-label={t('Page')} className='dc-pagination'>
                  <label>
                    {t('Per page')}
                    <NativeSelect
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value))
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
                  <span>{t('{{count}} records', { count: result.total })}</span>
                  <div className='dc-page-actions'>
                    <Button
                      variant='ghost'
                      size='icon'
                      disabled={page <= 1}
                      aria-label={t('Previous page')}
                      onClick={() => setPage(Math.max(1, page - 1))}
                    >
                      <ChevronLeft size={16} />
                    </Button>
                    <span className='bg-background min-w-12 rounded border px-2 py-1 text-center font-medium whitespace-nowrap tabular-nums'>
                      {result.page} /{' '}
                      {Math.max(1, Math.ceil(result.total / result.page_size))}
                    </span>
                    <Button
                      variant='ghost'
                      size='icon'
                      disabled={page * result.page_size >= result.total}
                      aria-label={t('Next page')}
                      onClick={() => setPage(page + 1)}
                    >
                      <ChevronRight size={16} />
                    </Button>
                  </div>
                </nav>
              </Panel>
            </>
          )}
        </>
      )}
    </section>
  )
}

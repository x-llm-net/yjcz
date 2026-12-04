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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Activity, ArrowRight, Coins, KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { formatLogQuota, formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import type { AuthUser } from '@/stores/auth-store'

import { Metrics, PageTitle, Panel } from './console-ui'
import { rememberConsoleProject } from './lib/console-project'
import { canEditProjectMetadata } from './lib/project-metadata'
import { beijingDate, daySeconds } from './lib/usage-days'
import { workspaceKeysQuery } from './lib/workspace-keys-query'
import { ProjectAccess } from './project-access'
import { ProjectEditDialog } from './project-edit-dialog'
import { useProjectScope } from './use-project-scope'
import { workspaceAccountName } from './workspace-account-name'
import { WorkspaceAccountPicker } from './workspace-account-picker'
import type { Usage } from './workspace-usage'
import { WorkspaceUsageTrend } from './workspace-usage-trend'

import './project-overview.css'

export default function DomesticProjectOverview({ user }: { user: AuthUser }) {
  const { t } = useTranslation()
  const scope = useProjectScope(user.id, false)
  const { project, workspace, projectId, replaceSearchParams } = scope
  const account = workspace.data?.account
  const visibleProjectId = scope.canRead ? project?.id : undefined
  useEffect(() => {
    if (projectId === undefined && visibleProjectId !== undefined) {
      replaceSearchParams({ project_id: String(visibleProjectId) })
    }
  }, [projectId, visibleProjectId, replaceSearchParams])

  return (
    <section className='dc domestic-project-overview'>
      {scope.canRead && account && project ? (
        <ProjectSummary
          key={`${user.id}:${account.id}:${project.id}`}
          user={user}
          scope={scope}
          account={account}
          project={project}
        />
      ) : (
        <>
          <PageTitle title={t('Project overview')} />
          <Panel>
            {workspace.isPending && <p role='status'>{t('Loading…')}</p>}
            {workspace.isError && (
              <div className='grid max-w-sm gap-3'>
                <p role='alert'>{t('Failed to access account workspace')}</p>
                <WorkspaceAccountPicker
                  scope={scope}
                  onChange={(next) => rememberConsoleProject(user.id, next.id)}
                />
                <Button
                  className='justify-self-start'
                  variant='outline'
                  size='sm'
                  onClick={() => {
                    void workspace.refetch()
                    if (scope.choices.isError) void scope.choices.refetch()
                  }}
                >
                  {t('Retry')}
                </Button>
              </div>
            )}
            {workspace.isSuccess && (
              <div className='flex flex-wrap items-center gap-3'>
                <p role='status'>
                  {projectId === undefined
                    ? t('No accessible projects')
                    : t('This project is unavailable in the current account.')}
                </p>
                <Link
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  to='/portal/$'
                  params={{ _splat: 'account/projects' }}
                  search={{ account_id: scope.accountId }}
                >
                  {t('Choose a project')}
                </Link>
              </div>
            )}
          </Panel>
        </>
      )}
    </section>
  )
}

type ProjectScope = ReturnType<typeof useProjectScope>
type OverviewUsage = Pick<
  Usage,
  | 'total'
  | 'input_tokens'
  | 'output_tokens'
  | 'net_quota'
  | 'items'
  | 'model_summary'
> &
  Required<Pick<Usage, 'daily'>>

function ProjectSummary({
  user,
  scope,
  account,
  project,
}: {
  user: AuthUser
  scope: ProjectScope
  account: NonNullable<ProjectScope['workspace']['data']>['account']
  project: NonNullable<ProjectScope['project']>
}) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const search = { account_id: scope.accountId, project_id: project.id }
  const projectName = project.is_default ? t('Default project') : project.name
  const accountName = workspaceAccountName(
    {
      ...account,
      company_name: scope.choices.data?.find(({ id }) => id === account.id)
        ?.company_name,
    },
    t('Unnamed account'),
    scope.isOwner ? user : null
  )
  const accountRole = scope.workspace.data?.membership?.role
  const roleNames = {
    owner: t('Owner'),
    admin: t('Administrator'),
    member: t('Member'),
  }
  const role = project.project_role ?? accountRole
  const canManageEnterprise = scope.isOwner || accountRole === 'admin'
  const now = Date.now()
  const today = beijingDate.format(now)
  const firstDay = beijingDate.format(now - 6 * daySeconds * 1000)
  const keys = useQuery({
    ...workspaceKeysQuery(user.id, account.id, project.id),
    retry: false,
    meta: { errorToast: false },
  })
  const usage = useQuery({
    queryKey: [
      'domestic-project-overview-usage',
      user.id,
      account.id,
      project.id,
      today,
    ],
    retry: false,
    meta: { errorToast: false },
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        data?: OverviewUsage
      }>(`/api/domestic/projects/${project.id}/usage`, {
        signal,
        skipErrorHandler: true,
        params: {
          start_timestamp: Date.parse(`${firstDay}T00:00:00+08:00`) / 1000,
          end_timestamp:
            Date.parse(`${today}T00:00:00+08:00`) / 1000 + daySeconds,
          page_size: 5,
          model_summary: true,
          daily: true,
          skip_filter_options: true,
        },
      })
      const result = requireServerSuccess(data).data
      if (!result || !Array.isArray(result.daily)) {
        throw new Error('Invalid response')
      }
      return result
    },
  })
  const activeKeys = keys.isSuccess
    ? keys.data.filter((key) => key.enabled && !key.expired)
    : undefined
  const recent = usage.isSuccess ? usage.data : undefined
  const hasRecordedUse = keys.data?.some(
    (key) => (key.last_recorded_usage_at ?? 0) > 0 || (key.used_quota ?? 0) > 0
  )
  const emptyKeys = activeKeys?.length === 0
  const showQuickStart =
    !!activeKeys?.length &&
    recent?.total === 0 &&
    !hasRecordedUse &&
    activeKeys.every((key) => key.last_recorded_usage_at === 0)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const dateTime = new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Shanghai',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  const usageSearch = { ...search, days: 7 }
  const hasTrend = !!recent?.daily.length && recent.total > 0
  let firstAction: { title: string; label: string; path: string } | undefined
  if (emptyKeys) {
    firstAction = {
      title: t('No active API keys'),
      label: t('Create API key'),
      path: 'account/keys',
    }
  } else if (showQuickStart) {
    firstAction = {
      title: t('Call the API'),
      label: t('Quick start'),
      path: 'docs',
    }
  }

  return (
    <>
      <div className='domestic-project-heading'>
        <div className='domestic-project-context'>
          <span className='min-w-0 wrap-break-word'>{accountName}</span>
          {role && <Badge variant='outline'>{roleNames[role]}</Badge>}
        </div>
        <PageTitle title={projectName} description={project.description}>
          <div className='domestic-project-actions'>
            {account.kind === 'enterprise' &&
              (scope.isOwner || role === 'admin') && (
                <ProjectAccess
                  userId={user.id}
                  projectId={project.id}
                  projectName={projectName}
                  canManageProjectAdmins={canManageEnterprise}
                />
              )}
            {canEditProjectMetadata(project) && (
              <Button
                variant='outline'
                size='sm'
                onClick={() => setEditing(true)}
              >
                {t('Project settings')}
              </Button>
            )}
          </div>
        </PageTitle>
      </div>

      {(keys.isPending || usage.isPending) && (
        <span className='sr-only' role='status'>
          {t('Loading…')}
        </span>
      )}
      <Metrics
        items={[
          {
            label: t('Net charges · Last 7 days'),
            value: recent ? formatLogQuota(recent.net_quota) : '—',
            icon: <Coins aria-hidden='true' />,
          },
          {
            label: t('Recorded tokens · Last 7 days'),
            value: recent
              ? formatNumber(recent.input_tokens + recent.output_tokens, locale)
              : '—',
            icon: <Activity aria-hidden='true' />,
          },
          {
            label: t('Active API keys'),
            value: activeKeys ? (
              <Link
                className='domestic-project-metric-link'
                to='/portal/$'
                params={{ _splat: 'account/keys' }}
                search={search}
                aria-label={t('API Keys')}
              >
                {formatNumber(activeKeys.length, locale)}
                <ArrowRight aria-hidden='true' />
              </Link>
            ) : (
              '—'
            ),
            icon: <KeyRound aria-hidden='true' />,
          },
        ]}
      />
      {(keys.isError || usage.isError) && (
        <div className='flex flex-wrap items-center gap-3 text-sm' role='alert'>
          {t('Some project data could not be loaded.')}
          <Button
            variant='outline'
            size='sm'
            onClick={() => {
              if (keys.isError) void keys.refetch()
              if (usage.isError) void usage.refetch()
            }}
          >
            {t('Retry')}
          </Button>
        </div>
      )}
      {hasTrend && (
        <div className='domestic-project-insights'>
          <WorkspaceUsageTrend
            compact
            title={t('Cost trend · Last 7 days')}
            rows={recent.daily}
            onViewDate={(date) =>
              void navigate({
                to: '/portal/$',
                params: { _splat: 'account/usage' },
                search: { ...search, date },
              })
            }
          />
          <Panel className='domestic-project-models'>
            <h2>{t('Model spending')}</h2>
            {recent.model_summary?.length ? (
              <ul>
                {recent.model_summary.map((model) => (
                  <li key={model.model_name}>
                    <Link
                      to='/portal/$'
                      params={{ _splat: 'account/usage' }}
                      search={{ ...usageSearch, model_name: model.model_name }}
                    >
                      <span title={model.model_name}>{model.model_name}</span>
                      <strong>{formatLogQuota(model.net_quota)}</strong>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className='text-muted-foreground text-sm'>{t('No data')}</p>
            )}
          </Panel>
        </div>
      )}
      {!!recent?.items?.length && (
        <Panel className='domestic-project-records'>
          <div className='domestic-project-records-header'>
            <h2>{t('Recent spending')}</h2>
            <Link
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
              to='/portal/$'
              params={{ _splat: 'account/usage' }}
              search={usageSearch}
            >
              {t('View usage')} <ArrowRight aria-hidden='true' />
            </Link>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Time')}</TableHead>
                <TableHead>{t('Model')}</TableHead>
                <TableHead>{t('Key')}</TableHead>
                <TableHead>{t('Type')}</TableHead>
                <TableHead className='text-right'>{t('Amount')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recent.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    {dateTime.format(row.created_at * 1000)}
                  </TableCell>
                  <TableCell>
                    {row.request_id || row.task_id ? (
                      <Link
                        className='domestic-project-receipt-link'
                        to='/portal/$'
                        params={{ _splat: 'account/usage' }}
                        search={{
                          ...search,
                          request_id: row.task_id ? undefined : row.request_id,
                          task_id: row.task_id || undefined,
                        }}
                      >
                        {row.model_name || t('View details')}
                      </Link>
                    ) : (
                      row.model_name || '—'
                    )}
                  </TableCell>
                  <TableCell>{row.key_name || `#${row.key_id}`}</TableCell>
                  <TableCell>
                    {row.event_type === 'refund' ? t('Refund') : t('Charges')}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatLogQuota(row.quota)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}
      {(firstAction || recent?.total === 0) && (
        <Panel className='domestic-project-empty-panel'>
          <Empty className='domestic-project-empty'>
            <EmptyMedia variant='icon'>
              {emptyKeys ? (
                <KeyRound aria-hidden='true' />
              ) : (
                <Activity aria-hidden='true' />
              )}
            </EmptyMedia>
            <EmptyHeader>
              {firstAction && <h2>{firstAction.title}</h2>}
              {recent?.total === 0 && (
                <EmptyDescription>
                  {t('No usage recorded in the last 7 days')}
                </EmptyDescription>
              )}
            </EmptyHeader>
            {firstAction && (
              <Link
                className={buttonVariants({ className: 'dc-primary' })}
                to='/portal/$'
                params={{ _splat: firstAction.path }}
                search={{ ...search, create_key: emptyKeys ? 1 : undefined }}
                hash={showQuickStart ? 'quickstart' : undefined}
              >
                {firstAction.label}
                <ArrowRight aria-hidden='true' />
              </Link>
            )}
          </Empty>
        </Panel>
      )}
      {editing && canEditProjectMetadata(project) && (
        <ProjectEditDialog
          project={{ ...project, description: project.description ?? '' }}
          close={() => setEditing(false)}
          onSaved={() => {
            void queryClient.invalidateQueries({
              queryKey: ['domestic-scoped-workspace', user.id, account.id],
            })
            if (scope.isOwner) {
              void queryClient.invalidateQueries({
                queryKey: ['domestic-workspace', user.id],
              })
            }
          }}
        />
      )}
    </>
  )
}

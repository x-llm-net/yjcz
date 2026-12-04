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
import {
  Activity,
  ArrowRight,
  ChevronRight,
  Coins,
  KeyRound,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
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
      <div className='dc-breadcrumb'>
        <Link
          className='hover:underline'
          to='/portal/$'
          params={{ _splat: 'account/projects' }}
          search={{ account_id: scope.accountId }}
        >
          {t('Project list')}
        </Link>
        <ChevronRight size={12} aria-hidden='true' />
        <b>{t('Project overview')}</b>
      </div>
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
  'total' | 'daily' | 'input_tokens' | 'output_tokens'
>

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
          page_size: 1,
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
  const todayCost = recent?.daily?.find(({ date }) => date === today)?.net_quota
  const hasRecordedUse = keys.data?.some(
    (key) => (key.last_recorded_usage_at ?? 0) > 0 || (key.used_quota ?? 0) > 0
  )
  const emptyKeys = activeKeys?.length === 0
  const readyForFirstCall =
    !!activeKeys?.length &&
    recent?.total === 0 &&
    !hasRecordedUse &&
    activeKeys.every((key) => key.last_recorded_usage_at === 0)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  let action = {
    title: t('Track usage and costs'),
    label: t('View usage'),
    path: 'account/usage',
  }
  if (emptyKeys) {
    action = {
      title: t('Create an API key to get started'),
      label: t('Create API key'),
      path: 'account/keys',
    }
  } else if (readyForFirstCall) {
    action = {
      title: t('Make your first API call'),
      label: t('Quick start'),
      path: 'docs',
    }
  }
  const emptyTrend = usage.isPending ? t('Loading…') : '—'

  return (
    <>
      <PageTitle title={projectName} description={project.description}>
        <div className='text-muted-foreground flex max-w-full flex-wrap items-center gap-2 text-sm'>
          <span className='min-w-0 wrap-break-word'>{accountName}</span>
          {role && <Badge variant='outline'>{roleNames[role]}</Badge>}
        </div>
      </PageTitle>

      <Panel className='domestic-project-next'>
        <h2 className='font-semibold wrap-break-word'>{action.title}</h2>
        <Link
          className={buttonVariants({ className: 'dc-primary' })}
          to='/portal/$'
          params={{ _splat: action.path }}
          search={{ ...search, create_key: emptyKeys ? 1 : undefined }}
          hash={readyForFirstCall ? 'quickstart' : undefined}
        >
          {action.label}
          <ArrowRight aria-hidden='true' />
        </Link>
      </Panel>

      {(keys.isPending || usage.isPending) && (
        <span className='sr-only' role='status'>
          {t('Loading…')}
        </span>
      )}
      <Metrics
        items={[
          {
            label: t("Today's net charges"),
            value: todayCost === undefined ? '—' : formatLogQuota(todayCost),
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
            value: activeKeys ? formatNumber(activeKeys.length, locale) : '—',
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
      {recent?.daily && recent.total > 0 ? (
        <WorkspaceUsageTrend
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
      ) : (
        <Panel>
          <h2 className='text-sm font-semibold'>
            {t('Cost trend · Last 7 days')}
          </h2>
          <p className='dc-empty'>
            {recent ? t('No usage recorded') : emptyTrend}
          </p>
        </Panel>
      )}
      <Panel className='flex flex-wrap items-center gap-2'>
        <Link
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
          to='/portal/$'
          params={{ _splat: 'account/keys' }}
          search={search}
        >
          {t('API Keys')}
        </Link>
        <Link
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
          to='/portal/$'
          params={{ _splat: 'account/usage' }}
          search={search}
        >
          {t('Usage analytics')}
        </Link>
        {account.kind === 'enterprise' &&
          project.is_default &&
          canManageEnterprise && (
            <Link
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
              to='/portal/$'
              params={{ _splat: 'account/members' }}
              search={search}
            >
              {t('Account members')}
            </Link>
          )}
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
          <Button variant='outline' size='sm' onClick={() => setEditing(true)}>
            {t('Project settings')}
          </Button>
        )}
      </Panel>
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

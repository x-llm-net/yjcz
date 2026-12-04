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
import { Link, useNavigate } from '@tanstack/react-router'
import {
  ArrowLeftRight,
  ArrowUpRight,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  FileText,
  Folder,
  IdCard,
  KeyRound,
  LogOut,
  Plus,
  Settings,
  TriangleAlert,
  UsersRound,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { getUserProfile } from '@/features/profile/api'
import { formatLogQuota } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import type { AuthUser } from '@/stores/auth-store'

import { ConsoleDialog, FormActions } from './console-ui'
import { rememberConsoleProject } from './lib/console-project'
import { useProjectScope } from './use-project-scope'
import { workspaceAccountName } from './workspace-account-name'

type AccountContextProps = {
  user: AuthUser
  section: string
  accountScoped?: boolean
  sidebar?: boolean
  onSignOut?: () => void
}

export function ConsoleAccountContext(props: AccountContextProps) {
  const { t } = useTranslation()
  const [accountOpen, setAccountOpen] = useState(false)
  const [projectOpen, setProjectOpen] = useState(false)
  const [switchOpen, setSwitchOpen] = useState(false)
  const [switchToId, setSwitchToId] = useState<number>()
  const navigate = useNavigate()
  const ownAccountOnly = props.accountScoped === false
  const scope = useProjectScope(props.user.id, false, ownAccountOnly)
  const account = scope.workspace.data?.account
  const scopedProjectId =
    scope.projectId === scope.project?.id ? scope.projectId : undefined
  useEffect(() => {
    if (
      !props.sidebar &&
      props.accountScoped &&
      scope.workspace.isSuccess &&
      account?.id &&
      scopedProjectId !== undefined
    ) {
      rememberConsoleProject(props.user.id, account.id, scopedProjectId)
    }
  }, [
    props.sidebar,
    props.accountScoped,
    scope.workspace.isSuccess,
    props.user.id,
    account?.id,
    scopedProjectId,
  ])
  const currentId = scope.accountId ?? account?.id
  const choices = scope.choices.data ?? []
  const chosen = choices.find((choice) => choice.id === currentId)
  const current = account
    ? { ...chosen, ...account, name: account.name || chosen?.name }
    : chosen
  const role = scope.workspace.data?.membership.role ?? chosen?.role
  const roleNames = {
    owner: t('Owner'),
    admin: t('Administrator'),
    member: t('Member'),
  }
  const unnamed = t('Unnamed account')
  let accountLabel = t('Loading…')
  if (scope.workspace.isError) accountLabel = t('Account not found')
  else if (current) {
    accountLabel = workspaceAccountName(
      current,
      unnamed,
      role === 'owner' ? props.user : null
    )
  }
  const AccountIcon =
    current?.kind === 'enterprise' ? Building2 : CircleUserRound
  const avatar = (
    <Avatar className='domestic-account-avatar' size='lg'>
      {account?.avatar && <AvatarImage src={account.avatar} alt='' />}
      <AvatarFallback>
        <AccountIcon aria-hidden='true' />
      </AvatarFallback>
    </Avatar>
  )
  const balance = useQuery({
    queryKey: ['domestic-account-balance', props.user.id],
    enabled: !props.sidebar && scope.workspace.isSuccess && scope.isOwner,
    meta: { errorToast: false },
    queryFn: async () => requireServerSuccess(await getUserProfile()).data,
  })
  const projectName = (project: (typeof scope.projects)[number]) =>
    project.is_default ? t('Default project') : project.name

  if (props.sidebar) {
    if (
      props.section === 'keys' &&
      scope.project &&
      scope.searchParams.get('key_scope') !== 'account'
    ) {
      return (
        <div className='domestic-account-label domestic-project-label'>
          <Folder size={16} aria-hidden='true' />
          <strong>{projectName(scope.project)}</strong>
        </div>
      )
    }
    return (
      <div className='domestic-account-label'>
        {avatar}
        <div className='domestic-account-identity'>
          <strong title={accountLabel}>{accountLabel}</strong>
          {role === 'owner' && current && !scope.workspace.isError && (
            <span>{t('Default account')}</span>
          )}
        </div>
      </div>
    )
  }

  const projectLabel = scope.project
    ? projectName(scope.project)
    : t('Project space')
  const accountSearch = {
    account_id: scope.accountId,
    project_id: scope.projectId,
  }
  const lowBalance = balance.data !== undefined && balance.data.quota <= 0
  const adminBalance =
    role === 'admin' ? scope.workspace.data?.balance_quota : undefined
  const accountLinks = [
    { path: 'profile', label: t('Basic Information'), icon: IdCard },
    { path: 'members', label: t('Member management'), icon: UsersRound },
    { path: 'keys', label: t('Key management'), icon: KeyRound },
    { path: 'bills', label: t('Billing statements'), icon: FileText },
  ]

  return (
    <div className='domestic-scope'>
      {scope.isOwner && lowBalance && (
        <Link
          className='domestic-balance-warning'
          to='/portal/$'
          params={{ _splat: 'account/recharge' }}
          search={accountSearch}
        >
          <TriangleAlert aria-hidden='true' />
          {t('Insufficient account balance. Please top up.')}
        </Link>
      )}
      <Popover open={accountOpen} onOpenChange={setAccountOpen}>
        <PopoverTrigger
          className='domestic-scope-trigger domestic-scope-account'
          aria-label={t('Account: {{name}}', { name: accountLabel })}
        >
          {avatar}
          <span>{accountLabel}</span>
          <ChevronDown aria-hidden='true' />
        </PopoverTrigger>
        <PopoverContent
          aria-label={t('Account management')}
          className='domestic-scope-popup domestic-account-popup'
          sideOffset={8}
          align='end'
          collisionPadding={12}
        >
          <div className='domestic-account-popup-header'>
            {avatar}
            <div className='domestic-account-identity'>
              <strong title={accountLabel}>{accountLabel}</strong>
              {role && (
                <span>
                  {role === 'owner' && (
                    <>
                      {t('Default account')}
                      <span aria-hidden='true'> ｜ </span>
                    </>
                  )}
                  {roleNames[role]}
                </span>
              )}
            </div>
            <Button
              variant='outline'
              size='sm'
              disabled={choices.length === 0}
              onClick={() => {
                setSwitchToId(currentId)
                setAccountOpen(false)
                setSwitchOpen(true)
              }}
            >
              <ArrowLeftRight aria-hidden='true' />
              {t('Switch')}
            </Button>
          </div>
          {scope.workspace.isSuccess && scope.isOwner && (
            <Link
              className='domestic-account-balance'
              to='/portal/$'
              params={{ _splat: 'account/recharge' }}
              search={accountSearch}
              onClick={() => setAccountOpen(false)}
            >
              <span>
                {t('Current Balance')}
                {lowBalance && <b>{t('Balance alert')}</b>}
              </span>
              <div>
                <strong>
                  {balance.isPending && t('Loading…')}
                  {balance.isError && '—'}
                  {balance.data && formatLogQuota(balance.data.quota)}
                </strong>
                <span>
                  {t('Go to recharge')} <ArrowUpRight aria-hidden='true' />
                </span>
              </div>
            </Link>
          )}
          {adminBalance !== undefined && (
            <div className='domestic-account-balance'>
              <span>{t('Current Balance')}</span>
              <div>
                <strong>{formatLogQuota(adminBalance)}</strong>
              </div>
            </div>
          )}
          <div className='domestic-account-popup-group'>
            <div className='domestic-scope-caption'>
              {t('Account management')}
              {scope.workspace.isSuccess && current?.kind === 'enterprise' && (
                <span className='domestic-account-verified'>
                  {t('Verified')}
                </span>
              )}
            </div>
            {accountLinks.map(({ path, label, icon: Icon }) => (
              <Link
                key={path}
                className='domestic-scope-row'
                to='/portal/$'
                params={{ _splat: `account/${path}` }}
                search={{
                  ...accountSearch,
                  key_scope: path === 'keys' ? 'account' : undefined,
                }}
                onClick={() => setAccountOpen(false)}
              >
                <Icon aria-hidden='true' />
                <span>{label}</span>
                <ChevronRight aria-hidden='true' />
              </Link>
            ))}
          </div>
          <div className='domestic-account-popup-group domestic-account-user'>
            <div className='domestic-scope-caption'>
              {t('Current signed-in user')}
              <span title={props.user.username}>{props.user.username}</span>
            </div>
            <Link
              className='domestic-scope-row'
              to='/profile'
              onClick={() => setAccountOpen(false)}
            >
              <CircleUserRound aria-hidden='true' />
              <span>{t('Personal center')}</span>
              <ChevronRight aria-hidden='true' />
            </Link>
            <Button
              className='domestic-scope-row'
              variant='ghost'
              onClick={() => {
                setAccountOpen(false)
                props.onSignOut?.()
              }}
            >
              <LogOut aria-hidden='true' />
              <span>{t('Log out')}</span>
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {scope.projects.length > 0 && (
        <>
          <span className='domestic-scope-divider' aria-hidden='true'>
            /
          </span>
          <Popover open={projectOpen} onOpenChange={setProjectOpen}>
            <PopoverTrigger
              className='domestic-scope-trigger domestic-scope-project'
              aria-label={t('Project: {{name}}', { name: projectLabel })}
            >
              <Folder aria-hidden='true' />
              <span>{projectLabel}</span>
              <ChevronDown aria-hidden='true' />
            </PopoverTrigger>
            <PopoverContent
              aria-label={t('Project')}
              className='domestic-scope-popup domestic-project-popup'
              sideOffset={8}
              align='end'
              collisionPadding={12}
            >
              <div className='domestic-scope-project-list'>
                {scope.projects.map((project) => {
                  const active = project.id === scope.project?.id
                  return (
                    <Button
                      key={project.id}
                      className='domestic-scope-row'
                      variant='ghost'
                      aria-current={active ? 'true' : undefined}
                      onClick={() => {
                        setProjectOpen(false)
                        if (ownAccountOnly) {
                          void navigate({
                            to: '/portal/$',
                            params: { _splat: 'account/projects' },
                            search: { project_id: project.id },
                          })
                        } else if (
                          props.section === 'keys' &&
                          scope.searchParams.get('key_scope') === 'account'
                        ) {
                          void navigate({
                            to: '/portal/$',
                            params: { _splat: 'account/keys' },
                            search: {
                              account_id: scope.accountId,
                              project_id: project.id,
                              return_to:
                                scope.searchParams.get('return_to') ||
                                undefined,
                            },
                          })
                        } else {
                          scope.select(scope.accountId, project.id)
                        }
                      }}
                    >
                      <Folder aria-hidden='true' />
                      <span>{projectName(project)}</span>
                      {active && (
                        <Check
                          className='domestic-scope-check'
                          aria-hidden='true'
                        />
                      )}
                    </Button>
                  )
                })}
              </div>
              <div className='domestic-scope-project-actions'>
                {(role === 'owner' || role === 'admin') && (
                  <Link
                    className='domestic-scope-row'
                    to='/portal/$'
                    params={{ _splat: 'account/projects' }}
                    search={{ account_id: scope.accountId, create_project: 1 }}
                    onClick={() => setProjectOpen(false)}
                  >
                    <Plus aria-hidden='true' />
                    <span>{t('Create project')}</span>
                  </Link>
                )}
                <Link
                  className='domestic-scope-row'
                  to='/portal/$'
                  params={{ _splat: 'account/projects' }}
                  search={{ account_id: scope.accountId }}
                  onClick={() => setProjectOpen(false)}
                >
                  <Settings aria-hidden='true' />
                  <span>{t('All project management')}</span>
                </Link>
              </div>
            </PopoverContent>
          </Popover>
        </>
      )}
      <ConsoleDialog
        open={switchOpen}
        close={() => setSwitchOpen(false)}
        title={t('Switch workspace')}
        description={t('Choose an account to open.')}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const next = choices.find((choice) => choice.id === switchToId)
            if (!next) return
            setSwitchOpen(false)
            if (next.id === currentId && scope.workspace.isSuccess) return
            rememberConsoleProject(props.user.id, next.id)
            const nextId = next.role === 'owner' ? undefined : next.id
            if (ownAccountOnly) {
              void navigate({
                to: '/portal/$',
                params: { _splat: 'account/profile' },
                search: { account_id: nextId },
              })
            } else {
              scope.select(nextId)
            }
          }}
        >
          <RadioGroup
            aria-label={t('Workspaces')}
            value={switchToId ?? null}
            onValueChange={(value) => setSwitchToId(Number(value))}
            className='domestic-switch-list'
          >
            {choices.map((choice) => (
              <label key={choice.id} className='domestic-switch-option'>
                <RadioGroupItem value={choice.id} />
                <span>
                  <strong>
                    {workspaceAccountName(
                      choice,
                      unnamed,
                      choice.role === 'owner' ? props.user : null
                    )}
                  </strong>
                  <small>
                    {choice.role === 'owner' && <>{t('Default account')} · </>}
                    {roleNames[choice.role]}
                  </small>
                </span>
                {choice.id === currentId && <small>{t('Current')}</small>}
              </label>
            ))}
          </RadioGroup>
          <FormActions
            close={() => setSwitchOpen(false)}
            save={t('Confirm switch')}
          />
        </form>
      </ConsoleDialog>
    </div>
  )
}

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
import { Link, Outlet, useRouterState } from '@tanstack/react-router'
import {
  Activity,
  BookOpen,
  Building2,
  ChevronLeft,
  ChevronRight,
  CircleUserRound,
  FileText,
  FolderOpen,
  Gift,
  KeyRound,
  LogOut,
  Menu,
  Search,
  ShieldCheck,
  Tags,
  UsersRound,
  Wallet,
  X,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { HtmlContent } from '@/components/html-content'
import { SignOutDialog } from '@/components/sign-out-dialog'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { DomesticAuthPage } from './auth-page'
import { DomesticConsolePages } from './console-pages'
import { getDomesticPreview } from './demo-access'
import { DomesticPlaygroundPage } from './playground-page'
import { DomesticPublicPages } from './public-pages'
import { useProjectScope } from './use-project-scope'
import { workspaceAccountName } from './workspace-account-name'
import { DomesticCampaigns } from './workspace-campaigns'
import { DomesticDiscounts } from './workspace-discounts'
import { DomesticWorkspaceEnterprise } from './workspace-enterprise'
import { DomesticEnterpriseReview } from './workspace-enterprise-review'
import { DomesticWorkspaceKeys } from './workspace-keys'
import { DomesticWorkspacePage } from './workspace-page'
import { DomesticRecharge } from './workspace-recharge'
import { DomesticBankReconciliation } from './workspace-recharge-bank'
import { DomesticWorkspaceUsage } from './workspace-usage'

import './portal-shell.css'

const consoleSections = [
  'overview',
  'identity',
  'members',
  'projects',
  'keys',
  'usage',
  'bills',
  'recharge',
  'activity',
  'reviews',
  'bank-reconciliation',
  'discounts',
] as const

type Section = (typeof consoleSections)[number]

const accountScopedSections = new Set([
  '',
  'overview',
  'profile',
  'members',
  'projects',
  'keys',
  'usage',
  'bills',
])

function isConsoleSection(section: string): section is Section {
  return consoleSections.some((candidate) => candidate === section)
}

function ConsoleAccountContext({
  userId,
  section,
  sidebar = false,
}: {
  userId: number
  section: string
  sidebar?: boolean
}) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const scope = useProjectScope(userId, false)
  const account = scope.workspace.data?.account
  const chosenId = scope.accountId ?? account?.id
  const choices = scope.choices.data ?? []
  const chosen = choices.find((choice) => choice.id === chosenId)
  const kindNames = { personal: t('Individual'), enterprise: t('Enterprise') }
  const kind = chosen?.kind ?? account?.kind
  const kindLabel = kind ? kindNames[kind] : undefined
  const unnamed = t('Unnamed account')
  const current = account
    ? { ...chosen, ...account, name: account.name || chosen?.name }
    : chosen
  let accountLabel = t('Loading…')
  if (scope.workspace.isError) accountLabel = t('Account not found')
  else if (current) {
    accountLabel = workspaceAccountName(
      current,
      unnamed,
      scope.isOwner ? user : null
    )
  }
  const AccountIcon = kind === 'enterprise' ? Building2 : CircleUserRound
  const avatar = (
    <Avatar className='domestic-account-avatar' size={sidebar ? 'lg' : 'sm'}>
      {account?.avatar && <AvatarImage src={account.avatar} alt='' />}
      <AvatarFallback>
        <AccountIcon aria-hidden='true' />
      </AvatarFallback>
    </Avatar>
  )

  if (sidebar) {
    return (
      <div className='domestic-account-label'>
        {avatar}
        <div className='domestic-account-identity'>
          <strong title={accountLabel}>{accountLabel}</strong>
          {kindLabel && current && !scope.workspace.isError && (
            <span>{kindLabel}</span>
          )}
        </div>
      </div>
    )
  }

  const canChooseAll =
    (scope.isOwner || scope.workspace.data?.membership?.role === 'admin') &&
    (section === 'keys' || section === 'usage' || section === 'bills')
  const allProjects =
    canChooseAll &&
    (section === 'keys'
      ? scope.searchParams.get('key_scope') === 'account'
      : scope.projectId === undefined)
  return (
    <div className='domestic-scope'>
      <div className='domestic-scope-account'>
        {avatar}
        <NativeSelect
          size='sm'
          aria-label={t('Workspaces')}
          className='domestic-scope-select'
          value={chosen?.id ?? ''}
          disabled={choices.length === 0}
          onChange={(event) => {
            const next = choices.find(
              (choice) => choice.id === Number(event.target.value)
            )
            if (next) scope.select(next.role === 'owner' ? undefined : next.id)
          }}
        >
          {!chosen && (
            <NativeSelectOption value='' disabled>
              {accountLabel}
            </NativeSelectOption>
          )}
          {choices.map((choice) => (
            <NativeSelectOption key={choice.id} value={choice.id}>
              {choice.id === chosenId
                ? accountLabel
                : workspaceAccountName(
                    choice,
                    unnamed,
                    choice.role === 'owner' ? user : null
                  )}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {(section === 'projects' ||
        section === 'keys' ||
        section === 'usage' ||
        section === 'bills') && (
        <div className='domestic-scope-project'>
          <FolderOpen aria-hidden='true' />
          <NativeSelect
            size='sm'
            aria-label={t('Project')}
            className='domestic-scope-select'
            value={allProjects ? 'all' : (scope.project?.id ?? '')}
            disabled={scope.projects.length === 0}
            onChange={(event) => {
              if (event.target.value === 'all') {
                scope.select(scope.accountId)
                if (section === 'keys') {
                  scope.replaceSearchParams({ key_scope: 'account' })
                }
                return
              }
              scope.select(scope.accountId, Number(event.target.value))
              if (scope.searchParams.has('key_scope')) {
                scope.replaceSearchParams({ key_scope: '' })
              }
            }}
          >
            {!scope.project && !allProjects && (
              <NativeSelectOption value='' disabled>
                {scope.workspace.isPending
                  ? t('Loading…')
                  : t('No matching projects')}
              </NativeSelectOption>
            )}
            {canChooseAll && (
              <NativeSelectOption value='all'>
                {t('All projects')}
              </NativeSelectOption>
            )}
            {scope.projects.map((project) => (
              <NativeSelectOption key={project.id} value={project.id}>
                {project.is_default ? t('Default project') : project.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      )}
    </div>
  )
}

export function DomesticPortalLayout({ children }: { children?: ReactNode }) {
  const { t } = useTranslation()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const auth = pathname === '/portal/auth'
  const console = /^\/portal\/account(?:\/|$)/.test(pathname)
  const section = pathname.split('/')[3] ?? ''
  const accountScoped = accountScopedSections.has(section)
  let layout = 'public'
  if (auth) layout = 'auth'
  if (console) layout = 'console'
  const user = useAuthStore((state) => state.auth.user)
  const footerHtml = useSystemConfigStore((state) => state.config.footerHtml)
  const hasPreview =
    typeof window !== 'undefined' && Boolean(getDomesticPreview())
  const [searchOpen, setSearchOpen] = useState(false)
  const [signOutOpen, setSignOutOpen] = useState(false)
  const nav = [
    { path: '/portal', label: t('Home') },
    {
      path: '/portal/models',
      label: t('Model catalog', { defaultValue: '模型广场' }),
    },
    {
      path: '/portal/playground',
      label: t('Model playground', { defaultValue: '模型体验' }),
    },
    { path: '/portal/docs', label: t('Docs') },
  ]

  return (
    <div className='domestic-portal' data-layout={layout}>
      <header className='domestic-topbar'>
        <div className='domestic-topbar-content'>
          <a className='domestic-brand' href='/portal'>
            <span className='domestic-mark' aria-hidden='true'>
              <span />
            </span>
            <span>
              {t('Domestic AI Platform', { defaultValue: '国产模型开放平台' })}
            </span>
          </a>
          <nav className='domestic-top-nav' aria-label={t('Navigation')}>
            {nav
              .filter(
                (item) =>
                  !auth ||
                  item.path === '/portal/models' ||
                  item.path === '/portal/docs'
              )
              .map(({ path, label }) => (
                <a
                  href={path}
                  key={path}
                  aria-current={pathname === path ? 'page' : undefined}
                >
                  {label}
                </a>
              ))}
          </nav>
          <div className='domestic-topbar-actions'>
            {!auth && (
              <Button
                type='button'
                variant='ghost'
                className='domestic-search-trigger'
                aria-label={t('Search models')}
                aria-expanded={searchOpen}
                onClick={() => setSearchOpen(!searchOpen)}
              >
                {searchOpen ? (
                  <X aria-hidden='true' />
                ) : (
                  <Search aria-hidden='true' />
                )}
                <span>{t('Search models', { defaultValue: '搜索模型' })}</span>
              </Button>
            )}
            {!auth && !console && (
              <Button
                className='domestic-enter'
                render={
                  <a
                    href={
                      user || hasPreview
                        ? '/portal/account'
                        : '/sign-in?redirect=%2Fportal%2Faccount'
                    }
                  />
                }
              >
                {user || hasPreview
                  ? t('Console')
                  : t('Get started', { defaultValue: '立即开始' })}
                <ChevronRight aria-hidden='true' />
              </Button>
            )}
            {console && user && accountScoped && (
              <ConsoleAccountContext userId={user.id} section={section} />
            )}
            {console && user && (
              <Button
                variant='outline'
                className='domestic-sign-out'
                aria-label={t('Sign out')}
                onClick={() => setSignOutOpen(true)}
              >
                <LogOut aria-hidden='true' />
                <span>{t('Sign out')}</span>
              </Button>
            )}
          </div>
        </div>
        {searchOpen && (
          <form className='domestic-top-search' action='/portal/models'>
            <Input
              name='q'
              required
              aria-label={t('Search models', { defaultValue: '搜索模型' })}
              placeholder={t('Search by model name', {
                defaultValue: '输入模型名称',
              })}
            />
            <Button type='submit'>{t('Search')}</Button>
          </form>
        )}
      </header>
      {console && user && (
        <SignOutDialog open={signOutOpen} onOpenChange={setSignOutOpen} />
      )}
      {children ?? <Outlet />}
      {!console && (
        <footer className='domestic-footer'>
          <span>
            {t('Domestic AI Platform', { defaultValue: '国产模型开放平台' })}
          </span>
          <div className='domestic-footer-links'>
            <a href='/user-agreement'>{t('User Agreement')}</a>
            <a href='/privacy-policy'>{t('Privacy Policy')}</a>
            <a href='https://github.com/QuantumNous/new-api'>{t('New API')}</a>
          </div>
          {footerHtml?.trim() && (
            <HtmlContent
              content={footerHtml}
              className='domestic-footer-disclosures not-prose'
            />
          )}
        </footer>
      )}
    </div>
  )
}

function ConsoleShell({ section }: { section: Section }) {
  const { t } = useTranslation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const hasPreview = Boolean(getDomesticPreview())
  const user = useAuthStore((state) => state.auth.user)
  let content
  if (section === 'reviews') {
    content = <DomesticEnterpriseReview />
  } else if (section === 'bank-reconciliation') {
    content = <DomesticBankReconciliation />
  } else if (section === 'discounts') {
    content = <DomesticDiscounts />
  } else {
    content = <DomesticConsolePages section={section} />
  }
  if (user && (section === 'overview' || section === 'projects')) {
    content = (
      <DomesticWorkspacePage
        userId={user.id}
        projects={section === 'projects'}
      />
    )
  }
  if (user && section === 'activity') {
    content = <DomesticCampaigns />
  }
  if (user && section === 'recharge') {
    content = <DomesticRecharge userId={user.id} />
  }
  if (user && section === 'keys') {
    content = <DomesticWorkspaceKeys userId={user.id} />
  }
  if (user && (section === 'usage' || section === 'bills')) {
    content = <DomesticWorkspaceUsage userId={user.id} mode={section} />
  }
  if (user && (section === 'identity' || section === 'members')) {
    content = <DomesticWorkspaceEnterprise userId={user.id} mode={section} />
  }
  if (!hasPreview && !user) {
    content = (
      <div className='domestic-account-gate'>
        <CircleUserRound aria-hidden='true' />
        <h1>
          {t('Sign in to view your account', {
            defaultValue: '登录后查看账户',
          })}
        </h1>
        <Button
          className='domestic-enter'
          render={
            <a
              href={`/sign-in?redirect=${encodeURIComponent(window.location.pathname + window.location.search + window.location.hash)}`}
            />
          }
        >
          {t('Sign In')}
        </Button>
      </div>
    )
  }
  const navigation = [
    {
      label: t('Account management'),
      items: [
        { id: 'overview', text: t('Basic Information'), icon: CircleUserRound },
        {
          id: 'identity',
          text: t('Identity verification', { defaultValue: '实名认证' }),
          icon: ShieldCheck,
        },
      ],
    },
    {
      label: t('Manage'),
      items: [
        {
          id: 'members',
          text: t('Members', { defaultValue: '成员' }),
          icon: UsersRound,
        },
        {
          id: 'projects',
          text: t('Projects', { defaultValue: '项目管理' }),
          icon: FolderOpen,
        },
        { id: 'keys', text: t('API Keys'), icon: KeyRound },
      ],
    },
    {
      label: t('Observability'),
      items: [
        {
          id: 'usage',
          text: t('Usage analysis', { defaultValue: '用量分析' }),
          icon: Activity,
        },
      ],
    },
    {
      label: t('Finance'),
      items: [
        {
          id: 'recharge',
          text: t('Account recharge', { defaultValue: '账户充值' }),
          icon: Wallet,
        },
        {
          id: 'bills',
          text: t('Billing', { defaultValue: '费用账单' }),
          icon: FileText,
        },
      ],
    },
  ]
  if (user?.role === ROLE.SUPER_ADMIN || (hasPreview && !user)) {
    navigation.push({
      label: t('System Administration'),
      items: [
        {
          id: 'activity',
          text: t('Campaign management', { defaultValue: '活动管理' }),
          icon: Gift,
        },
        ...(user?.role === ROLE.SUPER_ADMIN
          ? [
              {
                id: 'bank-reconciliation',
                text: t('Bank reconciliation'),
                icon: Building2,
              },
              { id: 'discounts', text: t('Model discounts'), icon: Tags },
              {
                id: 'reviews',
                text: t('Enterprise verification reviews', {
                  defaultValue: '企业认证审核',
                }),
                icon: ShieldCheck,
              },
            ]
          : []),
      ],
    })
  }

  return (
    <div className='domestic-console'>
      <Button
        variant='outline'
        className='domestic-mobile-menu'
        aria-expanded={sidebarOpen}
        aria-controls='domestic-account-sidebar'
        onClick={() => setSidebarOpen(!sidebarOpen)}
      >
        {sidebarOpen ? <X aria-hidden='true' /> : <Menu aria-hidden='true' />}
        {t('Account management')}
      </Button>
      <aside
        className='domestic-sidebar'
        id='domestic-account-sidebar'
        data-open={sidebarOpen}
      >
        {user && accountScopedSections.has(section) && (
          <ConsoleAccountContext userId={user.id} section={section} sidebar />
        )}
        <nav aria-label={t('Account management', { defaultValue: '账户管理' })}>
          {navigation.map(({ label, items }) => (
            <div
              className='domestic-sidebar-group'
              key={label}
              role='group'
              aria-label={label}
            >
              <span className='domestic-sidebar-group-label'>{label}</span>
              {items.map(({ id, text, icon: Icon }) => (
                <Link
                  key={id}
                  to='/portal/$'
                  params={{
                    _splat:
                      id === 'overview' ? 'account/profile' : `account/${id}`,
                  }}
                  search={(current: Record<string, unknown>) => {
                    if (!user) return {}
                    return {
                      account_id: current.account_id,
                      project_id: current.project_id,
                      key_scope: id === 'keys' ? 'account' : undefined,
                    }
                  }}
                  activeOptions={{ exact: true, includeSearch: false }}
                  aria-current={section === id ? 'page' : undefined}
                  onClick={() => setSidebarOpen(false)}
                >
                  <Icon aria-hidden='true' />
                  {text}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <a className='domestic-sidebar-exit' href='/portal/models'>
          <ChevronLeft aria-hidden='true' />
          {t('Model catalog', { defaultValue: '模型广场' })}
        </a>
      </aside>
      <main className='domestic-console-main'>{content}</main>
    </div>
  )
}

export function DomesticPortalPage({ path }: { path: string }) {
  const { t } = useTranslation()
  const [first, ...rest] = path.replace(/\/+$/, '').split('/')
  const argument = rest.join('/')
  if (first === 'models') {
    if (argument) {
      return (
        <DomesticPublicPages key={argument} view='model' modelId={argument} />
      )
    }
    return <DomesticPublicPages view='catalog' />
  }
  if (first === 'docs' && !argument) return <DomesticPublicPages view='docs' />
  if (first === 'playground') {
    return (
      <DomesticPlaygroundPage
        key={argument}
        initialModelId={argument || undefined}
      />
    )
  }
  if (first === 'auth' && !argument) return <DomesticAuthPage />
  if (first === 'account') {
    if (!argument || argument === 'profile') {
      return <ConsoleShell section='overview' />
    }
    if (isConsoleSection(argument)) return <ConsoleShell section={argument} />
  }
  return (
    <main className='domestic-account-gate'>
      <BookOpen aria-hidden='true' />
      <h1>{t('Page not found', { defaultValue: '页面不存在' })}</h1>
      <Button render={<a href='/portal' />}>
        {t('Back to home', { defaultValue: '返回首页' })}
      </Button>
    </main>
  )
}

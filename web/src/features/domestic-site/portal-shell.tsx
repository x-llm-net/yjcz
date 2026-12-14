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
  Calculator,
  ChevronRight,
  CircleUserRound,
  FileText,
  FolderOpen,
  LayoutDashboard,
  Gift,
  Images,
  KeyRound,
  Menu,
  Radio,
  Search,
  ShieldCheck,
  Tags,
  UsersRound,
  Wallet,
  X,
} from 'lucide-react'
import {
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { HtmlContent } from '@/components/html-content'
import { SignOutDialog } from '@/components/sign-out-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { DomesticAuthPage } from './auth-page'
import { DomesticBrand, domesticBrandName } from './brand'
import { ConsoleAccountContext } from './console-account-context'
import { DomesticConsolePages } from './console-pages'
import { getDomesticPreview } from './demo-access'
import { DomesticPlaygroundPage } from './playground-page'
import { DomesticPublicPages } from './public-pages'
import { useIncomingInvitations } from './use-incoming-invitations'
import { useProjectScopeLocation } from './use-project-scope'
import { DomesticCampaigns } from './workspace-campaigns'
import { DomesticDiscounts } from './workspace-discounts'
import {
  DomesticWorkspaceEnterprise,
  PendingInvitationDot,
} from './workspace-enterprise'
import { DomesticEnterpriseReview } from './workspace-enterprise-review'
import { DomesticInvoicePage } from './workspace-invoices'
import { DomesticWorkspaceKeys } from './workspace-keys'
import { DomesticWorkspacePage } from './workspace-page'
import { DomesticRecharge } from './workspace-recharge'
import { DomesticBankReconciliation } from './workspace-recharge-bank'
import { DomesticWorkspaceUsage } from './workspace-usage'

import './portal-shell.css'

const DomesticProjectOverview = lazy(() => import('./project-overview'))
const DomesticChannels = lazy(() => import('./workspace-channels'))
const DomesticModelPricing = lazy(() => import('./workspace-model-pricing'))
const DomesticPaymentSettings = lazy(
  () => import('./workspace-payment-settings')
)

const DomesticHomepageSettings = lazy(() => import('./workspace-homepage'))
const DomesticPromotions = lazy(() => import('./workspace-promotions'))

const consoleSections = [
  'overview',
  'identity',
  'members',
  'projects',
  'project-overview',
  'keys',
  'usage',
  'bills',
  'recharge',
  'invoices',
  'activity',
  'my-promotions',
  'promotions',
  'reviews',
  'bank-reconciliation',
  'invoice-review',
  'payment-settings',
  'homepage',
  'discounts',
  'channels',
  'model-pricing',
] as const

type Section = (typeof consoleSections)[number]

const accountScopedSections = new Set([
  '',
  'overview',
  'profile',
  'identity',
  'members',
  'projects',
  'project-overview',
  'keys',
  'usage',
  'bills',
  'recharge',
  'invoices',
])

function isConsoleSection(section: string): section is Section {
  return consoleSections.some((candidate) => candidate === section)
}

export function DomesticPortalLayout({ children }: { children?: ReactNode }) {
  const { t } = useTranslation()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const auth = pathname === '/portal/auth'
  const console = /^\/portal\/account(?:\/|$)/.test(pathname)
  const section = pathname.split('/')[3] ?? ''
  let layout = 'public'
  if (auth) layout = 'auth'
  if (console) layout = 'console'
  const user = useAuthStore((state) => state.auth.user)
  const footerHtml = useSystemConfigStore((state) => state.config.footerHtml)
  const hasPreview =
    typeof window !== 'undefined' && Boolean(getDomesticPreview())
  const [signOutOpen, setSignOutOpen] = useState(false)
  const home = pathname.replace(/\/+$/, '') === '/portal'
  const nav = home
    ? [
        { path: '#services', label: t('Platform services') },
        { path: '/portal/models', label: t('View models and pricing') },
        { path: '#solutions', label: t('Industry solutions') },
      ]
    : [
        { path: '/portal', label: console ? t('Home page') : t('Home') },
        {
          path: '/portal/models',
          label: console ? t('Models') : t('Model catalog'),
        },
        {
          path: '/portal/playground',
          label: console ? t('Try models') : t('Model playground'),
        },
        { path: '/portal/docs', label: t('Docs') },
      ]

  return (
    <div
      className='domestic-portal'
      data-layout={layout}
      data-home={home || undefined}
    >
      <header className='domestic-topbar'>
        <div className='domestic-topbar-content'>
          <a className='domestic-brand' href='/portal'>
            <DomesticBrand />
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
                  aria-current={
                    pathname === path ||
                    (path !== '/portal' && pathname.startsWith(`${path}/`))
                      ? 'page'
                      : undefined
                  }
                >
                  {label}
                </a>
              ))}
          </nav>
          <div className='domestic-topbar-actions'>
            {console && (
              <form className='domestic-header-search' action='/portal/models'>
                <Search size={15} aria-hidden='true' />
                <Input
                  name='q'
                  aria-label={t('Search models')}
                  placeholder={t('Search models or providers…')}
                />
              </form>
            )}
            {!auth && !console && !home && (
              <Dialog
                title={t('Search models')}
                contentClassName='domestic-model-search-dialog sm:max-w-lg'
                trigger={
                  <Button
                    type='button'
                    variant='ghost'
                    className='domestic-search-trigger'
                    aria-label={t('Search models')}
                  >
                    <Search aria-hidden='true' />
                    <span>{t('Search models')}</span>
                  </Button>
                }
              >
                <form
                  className='domestic-model-search-form'
                  action='/portal/models'
                >
                  <Input
                    name='q'
                    required
                    aria-label={t('Search models')}
                    placeholder={t('Search models or providers…')}
                    className='min-w-0'
                  />
                  <Button type='submit'>{t('Search')}</Button>
                </form>
              </Dialog>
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
                {home || user || hasPreview
                  ? t('Console')
                  : t('Get started', { defaultValue: '立即开始' })}
                <ChevronRight aria-hidden='true' />
              </Button>
            )}
            {console && user && (
              <ConsoleAccountContext
                user={user}
                section={section}
                accountScoped={accountScopedSections.has(section)}
                onSignOut={() => setSignOutOpen(true)}
              />
            )}
          </div>
        </div>
      </header>
      {console && user && (
        <SignOutDialog open={signOutOpen} onOpenChange={setSignOutOpen} />
      )}
      {children ?? <Outlet />}
      {!console && (
        <footer className='domestic-footer'>
          <span>{domesticBrandName}</span>
          <div className='domestic-footer-links'>
            <a href='/user-agreement'>{t('User Agreement')}</a>
            <a href='/privacy-policy'>{t('Privacy Policy')}</a>
            <a href='https://github.com/QuantumNous/new-api'>{t('New API')}</a>
          </div>
          {globalThis.location?.hostname === 'gnyn.cn' && (
            <div className='domestic-footer-filings'>
              <a
                href='https://beian.miit.gov.cn/'
                target='_blank'
                rel='noopener noreferrer'
              >
                苏ICP备2026013670号-5
              </a>
              <a
                href='https://beian.mps.gov.cn/#/query/webSearch?code=32059002008842'
                target='_blank'
                rel='noopener noreferrer'
              >
                <img
                  src='/gnyn-police-filing.png'
                  alt=''
                  width={18}
                  height={20}
                />
                苏公网安备32059002008842号
              </a>
            </div>
          )}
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
  const location = useProjectScopeLocation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const main = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = 0
  }, [section])
  const hasPreview = Boolean(getDomesticPreview())
  const user = useAuthStore((state) => state.auth.user)
  const invitations = useIncomingInvitations(user?.id, true)
  const hasInvitations = (invitations.data?.length ?? 0) > 0
  const hasProjectScope =
    location.accountId !== undefined || location.projectId !== undefined
  const projectKeysView =
    section === 'project-overview' ||
    (!!user &&
      accountScopedSections.has(section) &&
      location.projectId !== undefined &&
      !(
        section === 'keys' &&
        location.searchParams.get('key_scope') === 'account'
      ))
  let content
  if (section === 'project-overview') {
    content = user ? (
      <Suspense fallback={<p role='status'>{t('Loading…')}</p>}>
        <DomesticProjectOverview user={user} />
      </Suspense>
    ) : (
      <DomesticConsolePages section='overview' />
    )
  } else if (section === 'reviews') {
    content = <DomesticEnterpriseReview />
  } else if (section === 'bank-reconciliation') {
    content = <DomesticBankReconciliation />
  } else if (section === 'invoices' || section === 'invoice-review') {
    content = user && (
      <DomesticInvoicePage
        key={`${user.id}:${section}`}
        userId={user.id}
        review={section === 'invoice-review'}
      />
    )
  } else if (section === 'my-promotions' || section === 'promotions') {
    content =
      user &&
      (section === 'promotions' && user.role !== ROLE.SUPER_ADMIN ? (
        <p role='alert'>{t('Unauthorized, insufficient privileges')}</p>
      ) : (
        <Suspense fallback={<p role='status'>{t('Loading…')}</p>}>
          <DomesticPromotions
            key={`${user.id}:${section}`}
            userId={user.id}
            admin={section === 'promotions'}
          />
        </Suspense>
      ))
  } else if (section === 'discounts') {
    content = <DomesticDiscounts />
  } else if (
    section === 'channels' ||
    section === 'model-pricing' ||
    section === 'payment-settings' ||
    section === 'homepage'
  ) {
    if (user?.role === ROLE.SUPER_ADMIN) {
      let adminPage
      if (section === 'channels') {
        adminPage = <DomesticChannels key={user.id} userId={user.id} />
      } else if (section === 'homepage') {
        adminPage = <DomesticHomepageSettings key={user.id} userId={user.id} />
      } else if (section === 'payment-settings') {
        adminPage = <DomesticPaymentSettings key={user.id} userId={user.id} />
      } else {
        adminPage = (
          <DomesticModelPricing
            key={user.id}
            userId={user.id}
            modelName={location.searchParams.get('model')?.trim() || undefined}
          />
        )
      }
      content = (
        <Suspense fallback={<p role='status'>{t('Loading…')}</p>}>
          {adminPage}
        </Suspense>
      )
    } else {
      content = (
        <div className='domestic-account-gate'>
          <ShieldCheck aria-hidden='true' />
          <h1>{t('Unauthorized, insufficient privileges')}</h1>
        </div>
      )
    }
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
      label: t('Project'),
      items: [
        ...(user
          ? [
              {
                id: 'project-overview',
                destination:
                  section === 'project-overview' || hasProjectScope
                    ? 'account/project-overview'
                    : 'account',
                text: t('Project overview'),
                icon: LayoutDashboard,
              },
            ]
          : []),
        {
          id: 'keys',
          text: projectKeysView ? t('API Keys') : t('Key management'),
          icon: KeyRound,
        },
        {
          id: 'usage',
          text: t('Usage analysis', { defaultValue: '用量分析' }),
          icon: Activity,
        },
        {
          id: 'projects',
          text: t('Project management'),
          icon: FolderOpen,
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
          text: t('Billing statements'),
          icon: FileText,
        },
        { id: 'invoices', text: t('Invoices'), icon: FileText },
        { id: 'my-promotions', text: t('My promotions'), icon: Gift },
      ],
    },
    {
      label: t('Account'),
      items: [
        { id: 'overview', text: t('Basic Information'), icon: CircleUserRound },
        {
          id: 'identity',
          text: t('Identity verification', { defaultValue: '实名认证' }),
          icon: ShieldCheck,
        },
        {
          id: 'members',
          text: t('Account members'),
          icon: UsersRound,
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
              { id: 'promotions', text: t('Promotion management'), icon: Gift },
              { id: 'channels', text: t('Channel Management'), icon: Radio },
              { id: 'homepage', text: t('Homepage carousel'), icon: Images },
              {
                id: 'model-pricing',
                text: t('Model Pricing'),
                icon: Calculator,
              },
              {
                id: 'payment-settings',
                text: t('Payment settings'),
                icon: Wallet,
              },
              {
                id: 'bank-reconciliation',
                text: t('Bank reconciliation'),
                icon: Building2,
              },
              {
                id: 'invoice-review',
                text: t('Invoice review'),
                icon: FileText,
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
        {t('Console')}
        {hasInvitations && <PendingInvitationDot />}
      </Button>
      <aside
        className='domestic-sidebar'
        id='domestic-account-sidebar'
        data-open={sidebarOpen}
      >
        {user && (
          <ConsoleAccountContext
            user={user}
            section={section}
            accountScoped={accountScopedSections.has(section)}
            sidebar
          />
        )}
        <nav aria-label={t('Console')}>
          {navigation.map(({ label, items }) => (
            <div
              className='domestic-sidebar-group'
              key={label}
              role='group'
              aria-label={label}
            >
              <span className='domestic-sidebar-group-label'>{label}</span>
              {items.map(({ id, destination, text, icon: Icon }) => (
                <Link
                  key={id}
                  to='/portal/$'
                  params={{
                    _splat:
                      destination ??
                      (id === 'overview' ? 'account/profile' : `account/${id}`),
                  }}
                  search={(current: Record<string, unknown>) => {
                    if (id === 'members' && hasInvitations) {
                      return { tab: 'received' }
                    }
                    if (!user || id === 'channels' || id === 'model-pricing') {
                      return {}
                    }
                    return {
                      account_id: current.account_id,
                      project_id: current.project_id,
                      key_scope:
                        id === 'keys' && !projectKeysView
                          ? 'account'
                          : undefined,
                    }
                  }}
                  activeOptions={{ exact: true, includeSearch: false }}
                  aria-current={section === id ? 'page' : undefined}
                  onClick={() => setSidebarOpen(false)}
                >
                  <Icon aria-hidden='true' />
                  {text}
                  {id === 'members' && hasInvitations && (
                    <PendingInvitationDot />
                  )}
                </Link>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <main ref={main} className='domestic-console-main'>
        {content}
      </main>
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
    if (!argument) return <ConsoleShell section='project-overview' />
    if (argument === 'profile') return <ConsoleShell section='overview' />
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

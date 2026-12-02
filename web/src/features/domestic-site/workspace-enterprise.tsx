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
import { Link, useNavigate } from '@tanstack/react-router'
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Funnel,
  Plus,
  RefreshCw,
  UserRound,
} from 'lucide-react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useDebounce } from '@/hooks/use-debounce'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { getCurrencyDisplay } from '@/lib/currency'
import {
  formatLogQuota,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
} from '@/lib/format'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  ConsoleDialog,
  DataTable,
  FormActions,
  PageTitle,
  Panel,
  SearchBox,
  Tabs,
} from './console-ui'
import {
  incomingInvitationsKey,
  useIncomingInvitations,
} from './use-incoming-invitations'
import {
  useProjectScope,
  useProjectScopeLocation,
  type WorkspaceChoice,
} from './use-project-scope'
import { workspaceAccountName } from './workspace-account-name'
import { WorkspaceAccountPicker } from './workspace-account-picker'

import './console-pages.css'

type Enterprise = {
  account_id: number
  kind: string
  application: null | {
    id: number
    company_name: string
    credit_code: string
    status: 'pending' | 'approved' | 'rejected'
    published_at: number
    reject_reason?: string
    reviewed_at: number
  }
}
type Member = {
  user_id: number
  username: string
  display_name?: string
  role: WorkspaceChoice['role']
  created_at: number
  monthly_quota?: number | null
  monthly_quota_used?: number
}
type Invitation = {
  id: number
  account_id: number
  user_id: number
  username: string
  company_name: string
  role?: 'admin' | 'member'
  status: string
  created_at: number
}
type Team = { members: Member[]; invitations: Invitation[] }

async function readEnterpriseResource<T>(
  path: string,
  signal: AbortSignal,
  disableDuplicate = false
): Promise<T> {
  const { data } = await api.get<{ success: boolean; data?: T }>(path, {
    signal,
    skipErrorHandler: true,
    ...(disableDuplicate && { disableDuplicate: true }),
  })
  const value = requireServerSuccess(data).data
  if (value == null) throw new Error('Invalid response')
  return value
}

export function PendingInvitationDot() {
  const { t } = useTranslation()
  return (
    <span className='inline-flex shrink-0 items-center'>
      <span aria-hidden='true' className='bg-destructive size-2 rounded-full' />
      <span className='sr-only'>{t('Enterprise invitation pending')}</span>
    </span>
  )
}

export function DomesticWorkspaceEnterprise(props: {
  userId: number
  mode: 'identity' | 'members'
}) {
  if (props.mode === 'members') return <ManagedMembers userId={props.userId} />
  return <WorkspaceIdentity userId={props.userId} />
}

function WorkspaceIdentity({ userId }: { userId: number }) {
  const scope = useProjectScopeLocation()
  if (scope.accountId === undefined) return <OwnVerification userId={userId} />
  return <ScopedVerification userId={userId} />
}

function ScopedVerification({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const scope = useProjectScope(userId, false)
  const workspace = scope.workspace
  if (workspace.isSuccess && scope.isOwner) {
    return <OwnVerification userId={userId} />
  }

  const account = workspace.data?.account
  const choice = scope.choices.data?.find((item) => item.id === account?.id)
  return (
    <section className='dc mx-auto w-full max-w-[820px] gap-3'>
      <PageTitle title={t('Identity verification')} />
      {workspace.isPending && <p role='status'>{t('Loading…')}</p>}
      {workspace.isError && (
        <p role='alert'>{getServerErrorMessage(workspace.error)}</p>
      )}
      {account?.kind === 'enterprise' && (
        <Panel className='grid gap-3'>
          <h2>
            {choice?.company_name ||
              workspaceAccountName(account, t('Enterprise'))}
          </h2>
          <p>
            <Badge variant='secondary'>{t('Verified')}</Badge>
          </p>
          <Link
            className='dc-link justify-self-start'
            to='/portal/$'
            params={{ _splat: 'account/identity' }}
            search={{}}
          >
            {t('Verify my account')}
          </Link>
        </Panel>
      )}
    </section>
  )
}

function OwnVerification({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const cache = useQueryClient()
  const status = useQuery({
    queryKey: ['domestic-enterprise', userId],
    queryFn: ({ signal }) =>
      // React Query already deduplicates this query. Axios may still hold the
      // previous request after React Query aborts it and starts a fresh one.
      readEnterpriseResource<Enterprise>(
        '/api/domestic/enterprise',
        signal,
        true
      ),
  })
  const verifiedAccountId =
    status.data?.kind === 'enterprise' ? status.data.account_id : undefined
  useEffect(() => {
    if (!verifiedAccountId) return
    for (const queryKey of [
      ['domestic-workspace', userId],
      ['domestic-scoped-workspace', userId, verifiedAccountId],
      ['domestic-workspaces', userId],
      ['domestic-recharge-owner', userId],
    ]) {
      void cache.invalidateQueries({ queryKey })
    }
  }, [cache, userId, verifiedAccountId])
  return (
    <section className='dc mx-auto w-full max-w-[820px] gap-3'>
      <header>
        <p className='dc-breadcrumb mb-2 text-xs'>
          <span>{t('Account management')}</span>
          <ChevronRight className='size-3 text-slate-400' aria-hidden='true' />
          <b>{t('Identity verification')}</b>
        </p>
        <h1 className='text-xl leading-tight font-semibold'>
          {t('Identity verification')}
        </h1>
        <p className='text-muted-foreground mt-1.5 text-[13px]'>
          {t(
            'Complete identity verification to unlock higher limits and enterprise features.',
            {
              defaultValue: '完成实名认证以解锁更高额度与企业能力。',
            }
          )}
        </p>
      </header>
      {status.isPending && <p role='status'>{t('Loading…')}</p>}
      {status.isError && (
        <Panel>
          <div className='flex items-center justify-between gap-3'>
            <p role='alert'>{getServerErrorMessage(status.error)}</p>
            <Button
              variant='outline'
              size='sm'
              onClick={() => void status.refetch()}
            >
              {t('Refresh')}
            </Button>
          </div>
        </Panel>
      )}
      {status.isSuccess && (
        <>
          <p className='text-muted-foreground text-sm'>
            {t('Account: {{name}}', {
              name:
                status.data.kind === 'enterprise'
                  ? status.data.application?.company_name ||
                    `#${status.data.account_id}`
                  : user?.display_name ||
                    user?.username ||
                    `#${status.data.account_id}`,
            })}
          </p>
          <Verification
            key={status.data.account_id}
            userId={userId}
            info={status.data}
            refresh={() => void status.refetch()}
            refreshing={status.isFetching}
          />
        </>
      )}
    </section>
  )
}

function ManagedMembers({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const scope = useProjectScope(userId, false)
  const workspace = scope.workspace
  const role = workspace.data?.membership?.role
  const joined = (scope.choices.data ?? []).filter(
    (item) => item.kind === 'enterprise' && item.role !== 'owner'
  )
  const accountPicker = (
    <WorkspaceAccountPicker scope={scope} managedOnly={role !== 'member'} />
  )
  if (workspace.isSuccess && role === 'member') {
    const account = workspace.data.account
    const current = joined.find((item) => item.id === account.id)
    return (
      <section className='dc'>
        <PageTitle title={t('Members')} />
        {accountPicker}
        <Panel className='grid gap-3'>
          <h2>{workspaceAccountName(current ?? account, t('Enterprise'))}</h2>
          <p className='text-muted-foreground'>{t('Member')}</p>
          <EnterpriseWorkspaceLinks accountId={account.id} />
        </Panel>
      </section>
    )
  }
  if (workspace.isSuccess && (role === 'owner' || role === 'admin')) {
    const requestedTab = scope.searchParams.get('tab')
    const tab =
      requestedTab === 'pending' ||
      (requestedTab === 'received' && role === 'owner')
        ? requestedTab
        : 'members'
    return (
      <EnterpriseMembers
        key={`${workspace.data.account.id}-${role}`}
        userId={userId}
        account={workspace.data.account}
        role={role}
        accountPicker={
          <>
            {accountPicker}
            {role === 'owner' && joined.length > 0 && (
              <Panel className='grid gap-3'>
                <h2>{t('Joined enterprises')}</h2>
                <ul className='grid gap-3'>
                  {joined.map((item) => (
                    <li
                      key={item.id}
                      className='flex flex-wrap items-center justify-between gap-3'
                    >
                      <strong>
                        {workspaceAccountName(item, t('Enterprise'))}
                      </strong>
                      <EnterpriseWorkspaceLinks accountId={item.id} />
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </>
        }
        tab={tab}
        onTabChange={(next) =>
          scope.replaceSearchParams({ tab: next === 'members' ? '' : next })
        }
      />
    )
  }
  return (
    <section className='dc'>
      <PageTitle title={t('Members')} />
      {accountPicker}
      {workspace.isPending && <p role='status'>{t('Loading…')}</p>}
      {workspace.isError && (
        <p role='alert'>
          {getServerErrorMessage(workspace.error)}{' '}
          <Button variant='outline' onClick={() => void workspace.refetch()}>
            {t('Retry')}
          </Button>
        </p>
      )}
      {workspace.isSuccess && (
        <p role='alert'>
          {t('You do not have permission to perform this action.')}
        </p>
      )}
    </section>
  )
}

function EnterpriseWorkspaceLinks({ accountId }: { accountId: number }) {
  const { t } = useTranslation()
  const className = buttonVariants({ size: 'sm', variant: 'outline' })
  return (
    <div className='flex flex-wrap gap-2'>
      <Link
        className={className}
        to='/portal/$'
        params={{ _splat: 'account/profile' }}
        search={{ account_id: accountId }}
      >
        {t('Basic Information')}
      </Link>
      <Link
        className={className}
        to='/portal/$'
        params={{ _splat: 'account/projects' }}
        search={{ account_id: accountId }}
      >
        {t('Project management')}
      </Link>
    </div>
  )
}

function Verification(props: {
  userId: number
  info: Enterprise
  refresh: () => void
  refreshing: boolean
}) {
  const { t, i18n } = useTranslation()
  const cache = useQueryClient()
  const [company, setCompany] = useState('')
  const [credit, setCredit] = useState('')
  const current = props.info.application
  const [selectedMethod, setSelectedMethod] = useState<
    'personal' | 'enterprise'
  >()
  const apply = useMutation({
    retry: false,
    mutationFn: async () => {
      const { data } = await api.post(
        '/api/domestic/enterprise/apply',
        {
          company_name: company.trim(),
          credit_code: credit.trim().toUpperCase(),
        },
        { skipErrorHandler: true }
      )
      requireServerSuccess(data)
    },
    onSuccess: async () => {
      setCompany('')
      setCredit('')
      await cache.invalidateQueries({
        queryKey: ['domestic-enterprise', props.userId],
      })
    },
  })
  const statusLabel = {
    pending: t('Awaiting review', { defaultValue: '待审核' }),
    approved: t('Approved', { defaultValue: '已通过' }),
    rejected: t('Rejected', { defaultValue: '已驳回' }),
  }
  const enterprise = props.info.kind === 'enterprise'
  const method = enterprise
    ? 'enterprise'
    : (selectedMethod ?? (current ? 'enterprise' : 'personal'))
  const canApply = !enterprise && (!current || current.status === 'rejected')
  const validApplication =
    !!company.trim() && /^[0-9A-HJ-NPQRTUWXY]{18}$/.test(credit)
  const statusLabelVariant = {
    pending: 'warning',
    approved: 'secondary',
    rejected: 'destructive',
  } as const
  const methods = [
    {
      id: 'personal' as const,
      icon: UserRound,
      title: t('Individual verification', { defaultValue: '个人认证' }),
      description: t(
        'Verify your identity with your legal name and ID number.',
        {
          defaultValue: '使用真实姓名和证件号码完成个人身份认证',
        }
      ),
    },
    {
      id: 'enterprise' as const,
      icon: Building2,
      title: t('Enterprise verification'),
      description: t(
        'Submit your registered company name and unified social credit code for review.'
      ),
    },
  ]
  const timestamp =
    current?.status === 'approved' ? current.reviewed_at : current?.published_at
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <div className='grid gap-6'>
      <div className='grid gap-2'>
        {methods
          .filter((item) => !enterprise || item.id === 'enterprise')
          .map((item) => (
            <Button
              key={item.id}
              type='button'
              variant='outline'
              aria-pressed={method === item.id}
              onClick={() => setSelectedMethod(item.id)}
              className='h-auto min-h-[87px] w-full justify-start gap-3 rounded border-[var(--dc-line)] bg-white p-5 text-left whitespace-normal aria-pressed:border-[#6e29f6] aria-pressed:bg-[#fbf9fe]'
            >
              <span className='grid size-10 shrink-0 place-items-center rounded-lg bg-[#f0e9ff] text-[#6e29f6]'>
                <item.icon className='size-5' aria-hidden='true' />
              </span>
              <span className='min-w-0 flex-1'>
                <span className='block text-[15px] font-semibold'>
                  {item.title}
                </span>
                <span className='text-muted-foreground mt-1 block text-[13px] font-normal'>
                  {item.description}
                </span>
              </span>
              {item.id === 'personal' && (
                <Badge variant='outline'>
                  {t('Unverified', { defaultValue: '未认证' })}
                </Badge>
              )}
              {item.id === 'enterprise' && current && (
                <Badge variant={statusLabelVariant[current.status]}>
                  {current.status === 'approved'
                    ? t('Verified', { defaultValue: '已认证' })
                    : statusLabel[current.status]}
                </Badge>
              )}
            </Button>
          ))}
      </div>
      <Panel className='rounded-md'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <h2 className='text-[14px]!'>
              {t('Verification information', { defaultValue: '认证信息' })}
            </h2>
            {method === 'enterprise' && current && (
              <Badge variant={statusLabelVariant[current.status]} role='status'>
                {statusLabel[current.status]}
              </Badge>
            )}
            {method === 'enterprise' && !current && (
              <Badge variant='outline'>
                {t('No application submitted', { defaultValue: '未提交申请' })}
              </Badge>
            )}
          </div>
          {method === 'enterprise' && current?.status === 'pending' && (
            <Button
              variant='outline'
              size='sm'
              onClick={props.refresh}
              disabled={props.refreshing}
            >
              <RefreshCw aria-hidden='true' />
              {t('Refresh')}
            </Button>
          )}
        </div>
        {method === 'personal' && (
          <p className='text-muted-foreground mt-4 text-[13px] leading-6'>
            {t('Alipay face verification is pending integration.', {
              defaultValue: '支付宝人脸核验暂未开通。',
            })}
          </p>
        )}
        {method === 'enterprise' && current && (
          <dl className='mt-4 grid gap-x-8 gap-y-4 text-[13px] sm:grid-cols-2'>
            <div className='min-w-0'>
              <dt className='text-muted-foreground'>
                {t('Company name', { defaultValue: '企业全称' })}
              </dt>
              <dd className='mt-1 wrap-anywhere'>{current.company_name}</dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground'>
                {t('Unified social credit code', {
                  defaultValue: '统一社会信用代码',
                })}
              </dt>
              <dd className='mt-1 font-mono wrap-anywhere'>
                {current.credit_code}
              </dd>
            </div>
            {timestamp != null && timestamp > 0 && (
              <div className='min-w-0'>
                <dt className='text-muted-foreground'>
                  {current.status === 'approved'
                    ? t('Verified at', { defaultValue: '认证时间' })
                    : t('Submitted at')}
                </dt>
                <dd className='mt-1'>
                  {new Intl.DateTimeFormat(locale, {
                    timeZone: 'Asia/Shanghai',
                    dateStyle: 'short',
                    timeStyle: 'short',
                  }).format(timestamp * 1000)}
                </dd>
              </div>
            )}
            {current.status === 'rejected' && current.reject_reason && (
              <div className='min-w-0'>
                <dt className='text-muted-foreground'>{t('Reason')}</dt>
                <dd className='mt-1 wrap-anywhere'>{current.reject_reason}</dd>
              </div>
            )}
          </dl>
        )}
        {method === 'enterprise' && canApply && (
          <form
            className='mt-4 grid gap-4 sm:grid-cols-2'
            onSubmit={(event) => {
              event.preventDefault()
              if (!apply.isPending && validApplication) {
                apply.mutate()
              }
            }}
          >
            <label className='grid gap-2 font-medium'>
              {t('Company name', { defaultValue: '企业全称' })}
              <Input
                className='h-10 font-normal'
                required
                autoComplete='organization'
                maxLength={128}
                value={company}
                onChange={(e) => setCompany(e.target.value)}
              />
            </label>
            <label className='grid gap-2 font-medium'>
              {t('Unified social credit code', {
                defaultValue: '统一社会信用代码',
              })}
              <Input
                className='h-10 font-mono font-normal'
                required
                minLength={18}
                maxLength={18}
                pattern='[0-9A-HJ-NPQRTUWXY]{18}'
                spellCheck={false}
                autoComplete='off'
                value={credit}
                onChange={(e) => setCredit(e.target.value.toUpperCase())}
              />
            </label>
            {apply.isError && (
              <p role='alert' className='sm:col-span-2'>
                {getServerErrorMessage(apply.error)}
              </p>
            )}
            <Button
              type='submit'
              className='dc-primary justify-self-start sm:col-span-2'
              disabled={apply.isPending || !validApplication}
            >
              {t('Submit')}
            </Button>
          </form>
        )}
      </Panel>
      <Panel className='rounded-md'>
        <h2 className='text-[14px]!'>
          {t('About identity verification', { defaultValue: '关于实名认证' })}
        </h2>
        <ul className='text-muted-foreground mt-2 list-disc space-y-1 pl-5 text-[13px] leading-5'>
          <li>
            {t(
              'Enterprise verification takes effect on your existing account after approval.',
              {
                defaultValue: '企业认证通过后在原账户即时生效。',
              }
            )}
          </li>
        </ul>
      </Panel>
    </div>
  )
}

type TeamAction =
  | { kind: 'invite'; username: string; role: 'member' | 'admin' }
  | { kind: 'role'; userId: number; role: 'member' | 'admin' }
  | { kind: 'monthly-quota'; userId: number; quota: number | null }
  | { kind: 'remove'; userId: number; name: string }
  | { kind: 'revoke'; id: number; name: string }
  | { kind: 'accept' | 'decline'; id: number }

function EnterpriseMembers(props: {
  userId: number
  accountPicker: ReactNode
  account: { id: number; kind: 'personal' | 'enterprise' }
  role: 'owner' | 'admin'
  tab: string
  onTabChange: (tab: string) => void
}) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const navigate = useNavigate()
  const tab = props.tab
  const [search, setSearch] = useState('')
  const [roles, setRoles] = useState<WorkspaceChoice['role'][]>([])
  const [joinedDescending, setJoinedDescending] = useState(false)
  const [open, setOpen] = useState(false)
  const [username, setUsername] = useState<string | null>(null)
  const [inviteInput, setInviteInput] = useState('')
  const usernameFieldId = useId()
  const usernameAnchor = useComboboxAnchor()
  const inviteKeyword = inviteInput.trim()
  const debouncedKeyword = useDebounce(inviteKeyword, 350)
  const inviteSearching =
    open &&
    username === null &&
    inviteKeyword !== '' &&
    [...inviteKeyword].length <= 20
  const [quotaMember, setQuotaMember] = useState<Member>()
  const [quotaAmount, setQuotaAmount] = useState('')
  const { meta: quotaDisplay } = getCurrencyDisplay()
  const quotaValue = quotaAmount.trim()
  const monthlyQuota = quotaValue
    ? parseQuotaFromDollars(Number(quotaValue))
    : null
  const validQuota =
    monthlyQuota === null ||
    (/^\d+(?:\.\d{1,2})?$/.test(quotaValue) &&
      Number.isFinite(Number(quotaValue)) &&
      (quotaDisplay.kind !== 'tokens' || !quotaValue.includes('.')) &&
      Number.isSafeInteger(monthlyQuota) &&
      (monthlyQuota > 0 || Number(quotaValue) === 0))
  const [inviteRole, setInviteRole] = useState<'member' | 'admin'>('member')
  const [confirmation, setConfirmation] =
    useState<Extract<TeamAction, { kind: 'remove' | 'revoke' }>>()
  const canInvite = props.account.kind === 'enterprise'
  const isOwner = props.role === 'owner'
  const base = canInvite
    ? `/api/domestic/workspaces/${props.account.id}/enterprise`
    : '/api/domestic/enterprise'
  const teamKey = [
    'domestic-enterprise-team',
    props.userId,
    props.account.id,
    props.role,
  ]
  const candidates = useQuery({
    queryKey: [
      'domestic-invite-candidates',
      props.userId,
      props.account.id,
      inviteKeyword,
    ],
    enabled: canInvite && inviteSearching && inviteKeyword === debouncedKeyword,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      readEnterpriseResource<string[]>(
        `${base}/invitations/candidates?${new URLSearchParams({ keyword: inviteKeyword })}`,
        signal,
        true
      ),
  })
  let candidateFeedback = t('No results found')
  if (candidates.isError) {
    candidateFeedback = getServerErrorMessage(candidates.error)
  } else if (
    inviteSearching &&
    (inviteKeyword !== debouncedKeyword || candidates.isPending)
  ) {
    candidateFeedback = t('Loading…')
  }
  const team = useQuery({
    queryKey: teamKey,
    queryFn: ({ signal }) =>
      readEnterpriseResource<Team>(`${base}/members`, signal),
  })
  const incoming = useIncomingInvitations(isOwner ? props.userId : undefined)
  const action = useMutation({
    retry: false,
    mutationFn: async (operation: TeamAction) => {
      const config = { skipErrorHandler: true }
      switch (operation.kind) {
        case 'invite':
          return requireServerSuccess(
            (
              await api.post(
                `${base}/invitations`,
                {
                  username: operation.username,
                  ...(operation.role === 'admin' && { role: operation.role }),
                },
                config
              )
            ).data
          )
        case 'remove':
          return requireServerSuccess(
            (await api.delete(`${base}/members/${operation.userId}`, config))
              .data
          )
        case 'revoke':
          return requireServerSuccess(
            (
              await api.post(
                `${base}/invitations/${operation.id}/revoke`,
                {},
                config
              )
            ).data
          )
        case 'role':
          return requireServerSuccess(
            (
              await api.put(
                `${base}/members/${operation.userId}`,
                { role: operation.role },
                config
              )
            ).data
          )
        case 'monthly-quota':
          return requireServerSuccess(
            (
              await api.put(
                `${base}/members/${operation.userId}/monthly-quota`,
                { monthly_quota: operation.quota },
                config
              )
            ).data
          )
        case 'accept':
        case 'decline': {
          const { data } = await api.post<{
            success: boolean
            data?: { account_id: number }
          }>(
            `/api/domestic/invitations/${operation.id}/respond`,
            { decision: operation.kind },
            config
          )
          return requireServerSuccess(data)
        }
      }
    },
    onSuccess: async (result, operation) => {
      setOpen(false)
      setUsername(null)
      setInviteInput('')
      setConfirmation(undefined)
      if (operation.kind === 'monthly-quota') {
        setQuotaMember(undefined)
        await cache.invalidateQueries({ queryKey: teamKey })
        return
      }
      if (operation.kind === 'invite') {
        setSearch('')
        props.onTabChange('pending')
      }
      await Promise.all([
        cache.invalidateQueries({ queryKey: teamKey }),
        cache.invalidateQueries({
          queryKey: incomingInvitationsKey(props.userId),
        }),
        cache.invalidateQueries({
          queryKey: ['domestic-workspace', props.userId],
        }),
        cache.invalidateQueries({
          queryKey: ['domestic-workspaces', props.userId],
        }),
        cache.invalidateQueries({
          queryKey: [
            'domestic-scoped-workspace',
            props.userId,
            props.account.id,
          ],
        }),
        cache.invalidateQueries({
          queryKey: ['domestic-project-members', props.userId],
        }),
      ])
      const joinedAccountId: unknown = result?.data?.account_id
      if (
        operation.kind === 'accept' &&
        typeof joinedAccountId === 'number' &&
        Number.isSafeInteger(joinedAccountId) &&
        joinedAccountId > 0
      ) {
        await navigate({
          to: '/portal/$',
          params: { _splat: 'account/projects' },
          search: { account_id: joinedAccountId },
        })
      }
    },
  })
  const members = team.data?.members ?? []
  const pending = (team.data?.invitations ?? []).filter(
    (row) => row.status === 'pending'
  )
  const received = incoming.data ?? []
  function closeInvite() {
    if (action.isPending) return
    setOpen(false)
    setUsername(null)
    setInviteInput('')
  }

  const showingIncoming = tab === 'received'
  const current = showingIncoming ? incoming : team
  const query = search.trim().toLowerCase()
  const filteredMembers = members.filter(
    (member) =>
      (roles.length === 0 || roles.includes(member.role)) &&
      (member.username.toLowerCase().includes(query) ||
        member.display_name?.toLowerCase().includes(query))
  )
  filteredMembers.sort(
    (a, b) =>
      (joinedDescending
        ? b.created_at - a.created_at
        : a.created_at - b.created_at) || a.user_id - b.user_id
  )
  const filteredPending = pending.filter((invitation) =>
    invitation.username.toLowerCase().includes(query)
  )
  const filteredReceived = received.filter((invitation) =>
    invitation.company_name.toLowerCase().includes(query)
  )
  const invitationsEmpty = query
    ? t('No matching results')
    : t('No invitations', { defaultValue: '暂无邀请' })
  const company = t('Company name', { defaultValue: '企业全称' })
  const searchLabels: Record<string, string> = {
    members: t('Search by display name or username'),
    pending: t('Search by username'),
    received: t('Search by company name'),
  }
  const roleNames = {
    owner: t('Owner'),
    admin: t('Administrator'),
    member: t('Member'),
  }
  const memberList = (
    <Panel className='max-sm:[&_td]:px-2! max-sm:[&_th]:px-2!'>
      <div className='dc-toolbar'>
        <Tabs
          active={tab}
          onChange={(next) => {
            if (next !== tab) {
              setSearch('')
              props.onTabChange(next)
            }
          }}
          items={[
            {
              id: 'members',
              label: t('All members ({{total}})', { total: members.length }),
            },
            {
              id: 'pending',
              label: t('Pending invitations ({{total}})', {
                total: pending.length,
              }),
            },
            ...(isOwner
              ? [
                  {
                    id: 'received',
                    label: (
                      <span className='inline-flex items-center gap-2'>
                        {t('Received invitations', {
                          defaultValue: '收到的邀请',
                        })}
                        {received.length > 0 && <PendingInvitationDot />}
                      </span>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>
      <div className='dc-toolbar'>
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={searchLabels[tab]}
        />
        {tab === 'members' && (
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  variant='outline'
                  className='gap-1.5 rounded-md border-slate-200 bg-white px-2.5 text-[13px] font-normal text-slate-700 hover:bg-slate-50'
                />
              }
            >
              <Funnel aria-hidden='true' />
              {t('Role')}
              <ChevronDown
                className='size-3 text-slate-400'
                aria-hidden='true'
              />
            </PopoverTrigger>
            <PopoverContent
              align='start'
              sideOffset={6}
              aria-label={t('Role')}
              className='w-44 gap-0 rounded-md border border-slate-200 bg-white p-1 text-[13px] text-slate-700 shadow-lg ring-0'
            >
              {(['owner', 'admin', 'member'] as const).map((item) => (
                <label
                  key={item}
                  className='flex cursor-pointer items-center gap-2.5 rounded-sm px-2 py-2 hover:bg-slate-50'
                >
                  <Checkbox
                    className='size-3.5 rounded-[3px] border-slate-300 data-checked:border-[#6e29f6] data-checked:bg-[#6e29f6] data-checked:text-white'
                    checked={roles.includes(item)}
                    onCheckedChange={(checked) =>
                      setRoles((current) =>
                        checked
                          ? [...current, item]
                          : current.filter((selected) => selected !== item)
                      )
                    }
                  />
                  <span>{roleNames[item]}</span>
                </label>
              ))}
            </PopoverContent>
          </Popover>
        )}
        <Button
          size='sm'
          variant='ghost'
          onClick={() => void current.refetch()}
        >
          {t('Refresh')}
        </Button>
      </div>
      {!canInvite && isOwner && (
        <div className='dc-callout'>
          {t('Verify an enterprise account to invite members.')}{' '}
          <a href='/portal/account/identity'>{t('Go to verification')}</a>
        </div>
      )}
      {current.isPending && <p role='status'>{t('Loading…')}</p>}
      {current.isError && (
        <p role='alert'>{getServerErrorMessage(current.error)}</p>
      )}
      {action.isError && !open && !confirmation && (
        <p role='alert'>{getServerErrorMessage(action.error)}</p>
      )}
      {team.isSuccess && tab === 'members' && (
        <DataTable
          headers={[
            t('Member'),
            t('Role'),
            t('Joined at'),
            ...(canInvite ? [t('Monthly quota')] : []),
            t('Actions'),
          ]}
          empty={t('No matching members')}
          paginationScope={JSON.stringify([query, roles, joinedDescending])}
          sort={{
            column: 2,
            direction: joinedDescending ? 'descending' : 'ascending',
            onToggle: () => setJoinedDescending((current) => !current),
          }}
          rows={filteredMembers.map((m) => ({
            id: String(m.user_id),
            cells: [
              m.display_name && m.display_name !== m.username ? (
                <div key='member' className='grid'>
                  <span>{m.display_name}</span>{' '}
                  <small className='text-muted-foreground'>{m.username}</small>
                </div>
              ) : (
                m.username
              ),
              canInvite &&
              isOwner &&
              m.user_id !== props.userId &&
              m.role !== 'owner' ? (
                <NativeSelect
                  key='role'
                  className='w-max [&>select]:w-auto max-sm:[&>select]:pr-5 max-sm:[&>select]:pl-1.5 max-sm:[&>svg]:right-1 max-sm:[&>svg]:size-3'
                  aria-label={t('Enterprise role for {{username}}', {
                    username: m.username,
                  })}
                  value={m.role}
                  size='sm'
                  disabled={action.isPending}
                  onChange={(e) => {
                    const role = e.target.value
                    if (role === 'admin' || role === 'member') {
                      action.reset()
                      action.mutate({ kind: 'role', userId: m.user_id, role })
                    }
                  }}
                >
                  <NativeSelectOption value='member'>
                    {roleNames.member}
                  </NativeSelectOption>
                  <NativeSelectOption value='admin'>
                    {roleNames.admin}
                  </NativeSelectOption>
                </NativeSelect>
              ) : (
                roleNames[m.role]
              ),
              new Date(m.created_at * 1000).toLocaleDateString(),
              ...(canInvite
                ? [
                    m.role === 'owner' ? (
                      '—'
                    ) : (
                      <span key='monthly-quota' className='whitespace-nowrap'>
                        {formatLogQuota(m.monthly_quota_used ?? 0)} /{' '}
                        {m.monthly_quota == null
                          ? t('Unlimited')
                          : formatLogQuota(m.monthly_quota)}
                      </span>
                    ),
                  ]
                : []),
              canInvite &&
              m.user_id !== props.userId &&
              m.role !== 'owner' &&
              (isOwner || m.role === 'member') ? (
                <div key='member-actions' className='flex flex-wrap gap-2'>
                  <Button
                    variant='outline'
                    size='sm'
                    aria-label={t('Edit monthly quota for {{username}}', {
                      username: m.username,
                    })}
                    onClick={() => {
                      action.reset()
                      setQuotaMember(m)
                      setQuotaAmount(
                        m.monthly_quota == null
                          ? ''
                          : String(
                              Number(
                                quotaUnitsToDollars(m.monthly_quota).toFixed(2)
                              )
                            )
                      )
                    }}
                  >
                    {t('Edit quota')}
                  </Button>
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={() => {
                      action.reset()
                      setConfirmation({
                        kind: 'remove',
                        userId: m.user_id,
                        name: m.username,
                      })
                    }}
                  >
                    {t('Remove')}
                  </Button>
                </div>
              ) : (
                '—'
              ),
            ],
          }))}
        />
      )}
      {team.isSuccess && tab === 'pending' && (
        <DataTable
          headers={[t('Username'), t('Role'), t('Created at'), t('Actions')]}
          empty={invitationsEmpty}
          paginationScope={query}
          rows={filteredPending.map((v) => ({
            id: String(v.id),
            cells: [
              v.username,
              roleNames[v.role || 'member'],
              new Date(v.created_at * 1000).toLocaleDateString(),
              isOwner || v.role !== 'admin' ? (
                <Button
                  key='revoke'
                  size='sm'
                  variant='outline'
                  disabled={action.isPending}
                  onClick={() => {
                    action.reset()
                    setConfirmation({
                      kind: 'revoke',
                      id: v.id,
                      name: v.username,
                    })
                  }}
                >
                  {t('Revoke')}
                </Button>
              ) : (
                '—'
              ),
            ],
          }))}
        />
      )}
      {incoming.isSuccess && showingIncoming && (
        <DataTable
          headers={[company, t('Role'), t('Created at'), t('Actions')]}
          empty={invitationsEmpty}
          paginationScope={query}
          rows={filteredReceived.map((v) => ({
            id: String(v.id),
            cells: [
              v.company_name,
              roleNames[v.role || 'member'],
              new Date(v.created_at * 1000).toLocaleDateString(),
              <div key='actions' className='flex gap-2'>
                <Button
                  size='sm'
                  disabled={action.isPending}
                  onClick={() => action.mutate({ kind: 'accept', id: v.id })}
                >
                  {t('Accept invitation', { defaultValue: '接受邀请' })}
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={action.isPending}
                  onClick={() => action.mutate({ kind: 'decline', id: v.id })}
                >
                  {t('Decline invitation', { defaultValue: '拒绝邀请' })}
                </Button>
              </div>,
            ],
          }))}
        />
      )}
      <ConsoleDialog
        open={quotaMember !== undefined}
        close={() => {
          if (!action.isPending) setQuotaMember(undefined)
        }}
        title={t('Edit monthly quota for {{username}}', {
          username: quotaMember?.username ?? '',
        })}
        description={t(
          'Leave blank for unlimited. The quota resets each month (Beijing time).'
        )}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (quotaMember && validQuota && !action.isPending) {
              action.mutate({
                kind: 'monthly-quota',
                userId: quotaMember.user_id,
                quota: monthlyQuota,
              })
            }
          }}
        >
          <label>
            {t('Monthly quota')}{' '}
            {quotaDisplay.kind !== 'tokens' && (
              <span>({quotaDisplay.symbol})</span>
            )}
            <Input
              inputMode={quotaDisplay.kind === 'tokens' ? 'numeric' : 'decimal'}
              value={quotaAmount}
              aria-invalid={!validQuota || undefined}
              onChange={(event) => setQuotaAmount(event.target.value)}
              placeholder={t('Unlimited')}
              disabled={action.isPending}
            />
          </label>
          {!validQuota && (
            <p role='alert'>
              {t('Enter zero or a positive amount with up to two decimals.')}
            </p>
          )}
          {action.isError && (
            <p role='alert'>{getServerErrorMessage(action.error)}</p>
          )}
          <FormActions
            close={() => setQuotaMember(undefined)}
            save={t('Save')}
            pending={action.isPending}
            saveDisabled={!validQuota}
          />
        </form>
      </ConsoleDialog>
      <ConsoleDialog
        open={open}
        close={closeInvite}
        title={t('Invite members')}
        description={t('Search by username and select an account.')}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (!action.isPending && username) {
              action.mutate({
                kind: 'invite',
                username,
                role: isOwner ? inviteRole : 'member',
              })
            }
          }}
        >
          <div ref={usernameAnchor} className='grid gap-1.5'>
            <label htmlFor={usernameFieldId}>{t('Username')}</label>
            <Combobox<string>
              value={username}
              inputValue={inviteInput}
              items={inviteSearching ? (candidates.data ?? []) : []}
              filter={null}
              disabled={action.isPending}
              onInputValueChange={(input, details) => {
                if (details.reason === 'input-change') {
                  setUsername(null)
                  setInviteInput(input)
                }
              }}
              onValueChange={(value) => {
                setUsername(value)
                setInviteInput(value ?? '')
              }}
            >
              <ComboboxInput
                id={usernameFieldId}
                className='h-9 w-full'
                showTrigger={false}
                autoComplete='off'
              />
              {inviteKeyword && username === null && (
                <ComboboxContent anchor={usernameAnchor}>
                  <ComboboxEmpty>{candidateFeedback}</ComboboxEmpty>
                  <ComboboxList>
                    {(candidate: string) => (
                      <ComboboxItem key={candidate} value={candidate}>
                        {candidate}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              )}
            </Combobox>
          </div>
          {isOwner && (
            <label>
              {t('Role')}
              <NativeSelect
                value={inviteRole}
                disabled={action.isPending}
                onChange={(event) =>
                  setInviteRole(
                    event.target.value === 'admin' ? 'admin' : 'member'
                  )
                }
              >
                <NativeSelectOption value='member'>
                  {roleNames.member}
                </NativeSelectOption>
                <NativeSelectOption value='admin'>
                  {roleNames.admin}
                </NativeSelectOption>
              </NativeSelect>
            </label>
          )}
          {action.isError && (
            <p role='alert'>{getServerErrorMessage(action.error)}</p>
          )}
          <FormActions
            close={closeInvite}
            pending={action.isPending}
            saveDisabled={!username}
            save={t('Confirm invitation')}
          />
        </form>
      </ConsoleDialog>
      <ConfirmDialog
        open={Boolean(confirmation)}
        onOpenChange={(v) => {
          if (!v && !action.isPending) setConfirmation(undefined)
        }}
        isLoading={action.isPending}
        destructive
        title={
          confirmation?.kind === 'revoke'
            ? t('Revoke invitation?', { defaultValue: '撤销邀请？' })
            : t('Remove member?', { defaultValue: '移除成员？' })
        }
        desc={confirmation?.name ?? ''}
        confirmText={
          confirmation?.kind === 'revoke' ? t('Revoke') : t('Remove')
        }
        handleConfirm={() => {
          if (confirmation && !action.isPending) action.mutate(confirmation)
        }}
      >
        {action.isError && (
          <p role='alert'>{getServerErrorMessage(action.error)}</p>
        )}
      </ConfirmDialog>
    </Panel>
  )
  return (
    <section className='dc'>
      <PageTitle title={t('Members')}>
        {canInvite && (
          <Button
            className='dc-primary'
            onClick={() => {
              action.reset()
              setUsername(null)
              setInviteInput('')
              setInviteRole('member')
              setOpen(true)
            }}
          >
            <Plus aria-hidden='true' />
            {t('Invite members')}
          </Button>
        )}
      </PageTitle>
      {props.accountPicker}
      {memberList}
    </section>
  )
}

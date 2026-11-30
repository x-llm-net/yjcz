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
import {
  Building2,
  Fingerprint,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  ConsoleDialog,
  DataTable,
  PageTitle,
  Panel,
  SearchBox,
  Tabs,
} from './console-ui'
import { useProjectScope, type WorkspaceChoice } from './use-project-scope'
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

export function DomesticWorkspaceEnterprise(props: {
  userId: number
  mode: 'identity' | 'members'
}) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const status = useQuery({
    queryKey: ['domestic-enterprise', props.userId],
    enabled: props.mode === 'identity',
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
    props.mode === 'identity' && status.data?.kind === 'enterprise'
      ? status.data.account_id
      : undefined
  useEffect(() => {
    if (!verifiedAccountId) return
    for (const queryKey of [
      ['domestic-workspace', props.userId],
      ['domestic-scoped-workspace', props.userId, verifiedAccountId],
      ['domestic-workspaces', props.userId],
      ['domestic-recharge-owner', props.userId],
    ]) {
      void cache.invalidateQueries({ queryKey })
    }
  }, [cache, props.userId, verifiedAccountId])
  if (props.mode === 'members') return <ManagedMembers userId={props.userId} />
  return (
    <section className='dc w-full max-w-5xl'>
      <PageTitle title={t('Identity verification')}>
        <Button
          variant='outline'
          size='sm'
          disabled={status.isFetching}
          onClick={() => void status.refetch()}
        >
          <RefreshCw aria-hidden='true' />
          {t('Refresh')}
        </Button>
      </PageTitle>
      {status.isPending && <p role='status'>{t('Loading…')}</p>}
      {status.isError && (
        <p role='alert'>{getServerErrorMessage(status.error)}</p>
      )}
      {status.isSuccess && (
        <Verification
          key={props.userId}
          userId={props.userId}
          info={status.data}
        />
      )}
    </section>
  )
}

function ManagedMembers({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const scope = useProjectScope(userId, false)
  const workspace = scope.workspace
  const role = workspace.data?.membership?.role
  const accountPicker = <WorkspaceAccountPicker scope={scope} managedOnly />
  if (workspace.isSuccess && (role === 'owner' || role === 'admin')) {
    return (
      <EnterpriseMembers
        key={`${workspace.data.account.id}-${role}`}
        userId={userId}
        account={workspace.data.account}
        role={role}
        accountPicker={accountPicker}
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

function Verification(props: { userId: number; info: Enterprise }) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const [company, setCompany] = useState('')
  const [credit, setCredit] = useState('')
  const current = props.info.application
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
  const canApply = !enterprise && (!current || current.status === 'rejected')
  const validApplication =
    !!company.trim() && /^[0-9A-HJ-NPQRTUWXY]{18}$/.test(credit)
  const statusLabelVariant = {
    pending: 'warning',
    approved: 'secondary',
    rejected: 'destructive',
  } as const
  return (
    <>
      <div className='grid gap-4 rounded-xl border border-teal-900/15 bg-teal-50 px-5 py-4 text-slate-900 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center'>
        <ShieldCheck className='size-7 text-teal-800' aria-hidden='true' />
        <dl className='grid grid-cols-2 gap-4 sm:max-w-sm'>
          <div className='min-w-0'>
            <dt className='text-xs opacity-80'>{t('Account type')}</dt>
            <dd className='mt-1 font-semibold'>
              {enterprise ? t('Enterprise') : t('Individual')}
            </dd>
          </div>
          <div className='min-w-0'>
            <dt className='text-xs opacity-80'>{t('Account ID')}</dt>
            <dd className='mt-1 font-mono font-semibold'>
              {props.info.account_id}
            </dd>
          </div>
        </dl>
      </div>
      <div className='grid items-start gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'>
        <Panel>
          <div className='flex items-center gap-3'>
            <span className='grid size-10 shrink-0 place-items-center rounded-lg bg-teal-50 text-teal-800'>
              <Fingerprint className='size-5' aria-hidden='true' />
            </span>
            <h2>{t('Personal verification')}</h2>
          </div>
          <p className='text-muted-foreground mt-4 leading-6'>
            {t('Alipay face verification is pending integration.', {
              defaultValue: '支付宝人脸核验暂未开通。',
            })}
          </p>
        </Panel>
        <Panel>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <div className='flex items-center gap-3'>
              <span className='grid size-10 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-700'>
                <Building2 className='size-5' aria-hidden='true' />
              </span>
              <h2>{t('Enterprise verification')}</h2>
            </div>
            {current && (
              <Badge variant={statusLabelVariant[current.status]} role='status'>
                {statusLabel[current.status]}
              </Badge>
            )}
            {!current && !enterprise && (
              <Badge variant='outline'>
                {t('No application submitted', { defaultValue: '未提交申请' })}
              </Badge>
            )}
          </div>
          {current && (
            <dl className='mt-4 grid gap-3 rounded-lg bg-slate-50 p-4'>
              <div className='grid gap-1 sm:grid-cols-[minmax(9rem,1fr)_minmax(0,1.4fr)]'>
                <dt className='text-muted-foreground'>
                  {t('Company name', { defaultValue: '企业全称' })}
                </dt>
                <dd className='font-medium wrap-anywhere'>
                  {current.company_name}
                </dd>
              </div>
              <div className='grid gap-1 sm:grid-cols-[minmax(9rem,1fr)_minmax(0,1.4fr)]'>
                <dt className='text-muted-foreground'>
                  {t('Unified social credit code', {
                    defaultValue: '统一社会信用代码',
                  })}
                </dt>
                <dd className='font-mono wrap-anywhere'>
                  {current.credit_code}
                </dd>
              </div>
              {current.status === 'rejected' && current.reject_reason && (
                <div className='grid gap-1 sm:grid-cols-[minmax(9rem,1fr)_minmax(0,1.4fr)]'>
                  <dt className='text-muted-foreground'>{t('Reason')}</dt>
                  <dd className='wrap-anywhere'>{current.reject_reason}</dd>
                </div>
              )}
            </dl>
          )}
          {canApply && (
            <form
              className='mt-4 grid max-w-md gap-4'
              onSubmit={(event) => {
                event.preventDefault()
                if (!apply.isPending && validApplication) {
                  apply.mutate()
                }
              }}
            >
              <p className='text-muted-foreground leading-6'>
                {t(
                  'Submit your registered company name and unified social credit code for review.',
                  {
                    defaultValue:
                      '请提交登记的企业全称和统一社会信用代码，供平台审核。',
                  }
                )}
              </p>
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
                <p role='alert'>{getServerErrorMessage(apply.error)}</p>
              )}
              <Button
                type='submit'
                className='dc-primary justify-self-start'
                disabled={apply.isPending || !validApplication}
              >
                {t('Submit')}
              </Button>
            </form>
          )}
        </Panel>
      </div>
    </>
  )
}

type TeamAction =
  | { kind: 'invite'; username: string; role: 'member' | 'admin' }
  | { kind: 'role'; userId: number; role: 'member' | 'admin' }
  | { kind: 'remove'; userId: number; name: string }
  | { kind: 'revoke'; id: number; name: string }
  | { kind: 'accept' | 'decline'; id: number }

function EnterpriseMembers(props: {
  userId: number
  accountPicker: ReactNode
  account: { id: number; kind: 'personal' | 'enterprise' }
  role: 'owner' | 'admin'
}) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const [tab, setTab] = useState('members')
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const [joinedDescending, setJoinedDescending] = useState(false)
  const [open, setOpen] = useState(false)
  const [username, setUsername] = useState('')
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
  const incomingKey = ['domestic-enterprise-incoming', props.userId]
  const team = useQuery({
    queryKey: teamKey,
    queryFn: ({ signal }) =>
      readEnterpriseResource<Team>(`${base}/members`, signal),
  })
  const incoming = useQuery({
    queryKey: incomingKey,
    enabled: isOwner,
    queryFn: ({ signal }) =>
      readEnterpriseResource<Invitation[]>('/api/domestic/invitations', signal),
  })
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
        case 'accept':
        case 'decline':
          return requireServerSuccess(
            (
              await api.post(
                `/api/domestic/invitations/${operation.id}/respond`,
                { decision: operation.kind },
                config
              )
            ).data
          )
      }
    },
    onSuccess: async (_result, operation) => {
      setOpen(false)
      setUsername('')
      setConfirmation(undefined)
      if (operation.kind === 'invite') {
        setSearch('')
        setTab('pending')
      }
      await Promise.all([
        cache.invalidateQueries({ queryKey: teamKey }),
        cache.invalidateQueries({ queryKey: incomingKey }),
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
    },
  })
  const members = team.data?.members ?? []
  const pending = (team.data?.invitations ?? []).filter(
    (row) => row.status === 'pending'
  )
  const received = incoming.data ?? []
  const showingIncoming = tab === 'received'
  const current = showingIncoming ? incoming : team
  const query = search.trim().toLowerCase()
  const filteredMembers = members.filter(
    (member) =>
      (!role || member.role === role) &&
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
              setTab(next)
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
                    label: t('Received invitations', {
                      defaultValue: '收到的邀请',
                    }),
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
          <label className='flex items-center gap-2'>
            {t('Role')}
            <NativeSelect
              className='w-max [&>select]:w-auto'
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              <NativeSelectOption value=''>{t('All')}</NativeSelectOption>
              <NativeSelectOption value='owner'>
                {t('Owner')}
              </NativeSelectOption>
              <NativeSelectOption value='admin'>
                {t('Administrator')}
              </NativeSelectOption>
              <NativeSelectOption value='member'>
                {t('Member')}
              </NativeSelectOption>
            </NativeSelect>
          </label>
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
          headers={[t('Member'), t('Role'), t('Joined at'), t('Actions')]}
          empty={t('No matching members')}
          paginationScope={JSON.stringify([query, role, joinedDescending])}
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
              canInvite &&
              m.user_id !== props.userId &&
              m.role !== 'owner' &&
              (isOwner || m.role === 'member') ? (
                <Button
                  key='remove'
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
        open={open}
        close={() => {
          if (!action.isPending) setOpen(false)
        }}
        title={t('Invite members')}
        description={t('Enter the exact username of a registered account.', {
          defaultValue: '请输入已注册账户的完整用户名。',
        })}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (!action.isPending && username.trim()) {
              action.mutate({
                kind: 'invite',
                username: username.trim(),
                role: isOwner ? inviteRole : 'member',
              })
            }
          }}
        >
          <label>
            {t('Username')}
            <Input
              required
              value={username}
              autoComplete='off'
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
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
          <div className='flex justify-end gap-2'>
            <Button
              variant='outline'
              type='button'
              disabled={action.isPending}
              onClick={() => setOpen(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='submit'
              disabled={action.isPending || !username.trim()}
            >
              {t('Confirm invitation')}
            </Button>
          </div>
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

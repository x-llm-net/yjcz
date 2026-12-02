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
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { getUserProfile } from '@/features/profile/api'
import { getPaymentMethodName } from '@/features/wallet/lib/billing'
import { submitPaymentForm } from '@/features/wallet/lib/payment'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { formatLogQuota } from '@/lib/format'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { money } from './console-data'
import { ConsoleDialog, Panel, PageTitle, Tabs } from './console-ui'
import { parseRechargeFen } from './recharge-amount'
import { useProjectScope, useProjectScopeLocation } from './use-project-scope'
import { OnlineRecharge } from './workspace-recharge-online'

import './console-pages.css'

type Account = { id: number; kind: 'personal' | 'enterprise'; name?: string }
type Recipient = {
  enabled?: boolean
  account_name: string
  bank_name: string
  account_number: string
}
type Order = {
  order_no: string
  amount_fen: number
  money?: number
  method: string
  provider: string
  status: string
  created_at: number
  can_pay?: boolean
  recipient?: Recipient
}
type RechargePage = {
  items: Order[]
  total: number
  online_enabled: boolean
  payment_origin_missing?: boolean
}
type Result<T> = { success: boolean; data: T }

export function DomesticRecharge({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const { workspace, choices } = useProjectScope(userId, false)
  if (workspace.isSuccess && workspace.data.membership.role === 'owner') {
    const account = workspace.data.account
    const choice = choices.data?.find((item) => item.id === account.id)
    return (
      <OwnerRecharge
        key={account.id}
        userId={userId}
        account={account}
        name={choice?.name || choice?.company_name || account.name}
      />
    )
  }

  const balanceQuota =
    workspace.isSuccess && workspace.data.membership.role === 'admin'
      ? workspace.data.balance_quota
      : undefined
  return (
    <section className='dc'>
      <PageTitle title={t('Account recharge')}>
        {balanceQuota !== undefined && (
          <Button variant='outline' onClick={() => void workspace.refetch()}>
            {t('Refresh')}
          </Button>
        )}
      </PageTitle>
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
        <Panel>
          {balanceQuota !== undefined && (
            <>
              <h2>{t('Available balance')}</h2>
              <strong>{formatLogQuota(balanceQuota)}</strong>
            </>
          )}
          <p>{t('Only the account owner can recharge this account.')}</p>
        </Panel>
      )}
    </section>
  )
}

function OwnerRecharge({
  userId,
  account,
  name,
}: {
  userId: number
  account: Account
  name?: string
}) {
  const { t, i18n } = useTranslation()
  const cache = useQueryClient()
  const { searchParams, replaceSearchParams } = useProjectScopeLocation()
  const [method, setMethod] = useState('online')
  const [page, setPage] = useState(1)
  const [amount, setAmount] = useState('')
  const [opened, setOpened] = useState('')
  const [returnAccount, returnOrder = ''] = (
    searchParams.get('recharge_order') ?? ''
  ).split(':')
  const returnedOrder =
    returnAccount === String(account.id) &&
    /^CZ(?:[0-9a-f]{30}|[0-9a-f]{32})$/i.test(returnOrder)
      ? returnOrder
      : ''
  const orderNo = opened || returnedOrder
  const isEnterprise = account.kind === 'enterprise'
  const accountName =
    name || (isEnterprise ? t('Enterprise account') : t('Personal account'))
  const walletKey = ['domestic-account-balance', userId, account.id]
  const recordsKey = ['domestic-recharge-history', userId, account.id]
  const base = `/api/domestic/workspaces/${account.id}`
  const orderKey = ['domestic-recharge-order', userId, account.id, orderNo]
  const dateFormat = new Intl.DateTimeFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' }
  )
  const balance = useQuery({
    queryKey: walletKey,
    queryFn: async () => requireServerSuccess(await getUserProfile()).data,
  })
  const history = useQuery({
    queryKey: [...recordsKey, page],
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (
          await api.get<Result<RechargePage>>(`${base}/recharge`, {
            signal,
            params: { p: page, page_size: 10 },
          })
        ).data
      ).data,
  })
  const recipient = useQuery({
    queryKey: ['domestic-bank-recipient', userId, account.id],
    enabled: isEnterprise && method === 'bank',
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (
          await api.get<Result<Recipient>>(`${base}/bank-topups/recipient`, {
            signal,
          })
        ).data
      ).data,
  })
  const grant = useQuery({
    queryKey: ['domestic-registration-credit', userId, account.id],
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (
          await api.get<
            Result<{
              title: string
              amount_fen: number
              created_at: number
            } | null>
          >(`${base}/campaign-grant`, { signal })
        ).data
      ).data,
  })
  const detail = useQuery({
    queryKey: orderKey,
    enabled: !!orderNo,
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (
          await api.get<Result<Order>>(
            `${base}/recharge/${encodeURIComponent(orderNo)}`,
            { signal }
          )
        ).data
      ).data,
    refetchInterval: (query) =>
      query.state.data?.status === 'pending' &&
      query.state.dataUpdateCount < 21 &&
      returnedOrder === orderNo
        ? 3000
        : false,
  })
  const pay = useMutation({
    mutationFn: async (input: { amountFen: number } | { orderNo: string }) => {
      const url =
        'orderNo' in input
          ? `${base}/recharge/${encodeURIComponent(input.orderNo)}/pay`
          : `${base}/recharge`
      const body =
        'amountFen' in input ? { amount_fen: input.amountFen } : undefined
      return requireServerSuccess(
        (
          await api.post<
            Result<{ url: string; params: Record<string, string> }>
          >(url, body)
        ).data
      ).data
    },
  })
  const transfer = useMutation({
    mutationFn: async (amountFen: number) =>
      requireServerSuccess(
        (
          await api.post<Result<{ order_no: string }>>(`${base}/bank-topups`, {
            amount_fen: amountFen,
          })
        ).data
      ).data,
    onSuccess: async (order) => {
      setAmount('')
      setOpened(order.order_no)
      setPage(1)
      await cache.invalidateQueries({ queryKey: recordsKey })
    },
  })
  const paidReturn =
    !!returnedOrder &&
    orderNo === returnedOrder &&
    detail.data?.status === 'success'
  useEffect(() => {
    if (!paidReturn) return
    void cache.invalidateQueries({
      queryKey: ['domestic-account-balance', userId, account.id],
    })
    void cache.invalidateQueries({
      queryKey: ['domestic-recharge-history', userId, account.id],
    })
  }, [account.id, cache, paidReturn, userId])

  function submitPayment(input: { amountFen: number } | { orderNo: string }) {
    if (pay.isPending) return
    pay.mutate(input, {
      onSuccess: (checkout) =>
        submitPaymentForm(checkout.url, checkout.params, true),
    })
  }
  function submitTransfer(event: FormEvent) {
    event.preventDefault()
    const amountFen = parseRechargeFen(amount)
    if (amountFen && recipient.data?.enabled && !transfer.isPending) {
      transfer.mutate(amountFen)
    }
  }
  function refresh() {
    void balance.refetch()
    void history.refetch()
    void grant.refetch()
    if (orderNo) void detail.refetch()
    if (method === 'bank') void recipient.refetch()
  }
  function closeDetails() {
    setOpened('')
    if (returnedOrder) replaceSearchParams({ recharge_order: '' })
  }
  function orderStatus(order: Order) {
    if (order.status === 'success' || order.status === 'completed') {
      return t('Credited')
    }
    if (order.status === 'pending') {
      return order.provider === 'bank'
        ? t('Pending reconciliation')
        : t('Awaiting payment')
    }
    if (order.status === 'expired') return t('Expired')
    return t('Failed')
  }
  function orderAmount(order: Order) {
    return money(order.amount_fen || Math.round((order.money ?? 0) * 100))
  }
  function orderMethod(order: Order) {
    return order.provider === 'bank'
      ? t('Corporate bank transfer')
      : getPaymentMethodName(order.method, t)
  }

  const order = detail.data
  return (
    <section className='dc'>
      <PageTitle title={t('Account recharge')}>
        <Button variant='outline' onClick={refresh}>
          {t('Refresh')}
        </Button>
      </PageTitle>
      <Panel className='flex flex-wrap items-center justify-between gap-3'>
        <div>
          <h2>{t('Available balance')}</h2>
          {balance.isSuccess && balance.data && (
            <strong className='text-3xl tabular-nums' aria-live='polite'>
              {formatLogQuota(balance.data.quota)}
            </strong>
          )}
          {balance.isPending && <p role='status'>{t('Loading…')}</p>}
          {balance.isError && (
            <p role='alert'>{getServerErrorMessage(balance.error)}</p>
          )}
        </div>
        <div className='text-sm sm:text-right'>
          <div className='font-medium'>{accountName}</div>
          {isEnterprise && (
            <div className='text-muted-foreground'>
              {t('All projects share this balance.')}
            </div>
          )}
        </div>
      </Panel>
      <Panel>
        {isEnterprise ? (
          <Tabs
            active={method}
            onChange={setMethod}
            items={[
              { id: 'online', label: t('Online recharge') },
              { id: 'bank', label: t('Corporate bank transfer') },
            ]}
          />
        ) : (
          <h2>{t('Online recharge')}</h2>
        )}
        {method === 'online' && history.isPending && (
          <p role='status'>{t('Loading…')}</p>
        )}
        {method === 'online' && history.isSuccess && (
          <OnlineRecharge
            enabled={history.data.online_enabled}
            originMissing={history.data.payment_origin_missing}
            pending={pay.isPending}
            onPay={(amountFen) => submitPayment({ amountFen })}
          />
        )}
        {method === 'online' && pay.isError && (
          <p role='alert' className='text-destructive mt-2'>
            {getServerErrorMessage(pay.error)}
          </p>
        )}
        {method === 'bank' && (
          <>
            {recipient.isPending && <p role='status'>{t('Loading…')}</p>}
            {recipient.isError && (
              <p role='alert'>{getServerErrorMessage(recipient.error)}</p>
            )}
            {recipient.isSuccess &&
              (recipient.data.enabled ? (
                <form className='grid gap-3 py-3' onSubmit={submitTransfer}>
                  <label className='grid max-w-64 gap-2'>
                    {t('Transfer amount')}
                    <Input
                      required
                      type='number'
                      inputMode='decimal'
                      min='0.01'
                      step='0.01'
                      value={amount}
                      onChange={(event) => setAmount(event.target.value)}
                      disabled={transfer.isPending}
                    />
                  </label>
                  <p className='text-muted-foreground'>
                    {t('View payment instructions after creating an order.')}
                  </p>
                  <div className='flex justify-end border-t pt-3'>
                    <Button
                      type='submit'
                      disabled={!parseRechargeFen(amount) || transfer.isPending}
                    >
                      {t('Create transfer order')}
                    </Button>
                  </div>
                </form>
              ) : (
                <p className='py-3'>
                  {t('Bank transfers are currently unavailable.')}
                </p>
              ))}
            {transfer.isError && (
              <p role='alert' className='text-destructive'>
                {getServerErrorMessage(transfer.error)}
              </p>
            )}
          </>
        )}
      </Panel>
      <Panel className='dc-recharge-history'>
        <h2>{t('Recharge history')}</h2>
        {history.isPending && <p role='status'>{t('Loading…')}</p>}
        {history.isError && (
          <p role='alert'>
            {getServerErrorMessage(history.error)}{' '}
            <Button variant='outline' onClick={() => void history.refetch()}>
              {t('Retry')}
            </Button>
          </p>
        )}
        {history.isSuccess && (
          <>
            <Table aria-label={t('Recharge history')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Time')}</TableHead>
                  <TableHead>{t('Payment Method')}</TableHead>
                  <TableHead>{t('Amount (CNY)')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.data.items.map((row) => (
                  <TableRow key={row.order_no}>
                    <TableCell>
                      {dateFormat.format(row.created_at * 1000)}
                    </TableCell>
                    <TableCell>{orderMethod(row)}</TableCell>
                    <TableCell className='tabular-nums'>
                      {orderAmount(row)}
                    </TableCell>
                    <TableCell>
                      <span
                        className={
                          row.status === 'success' || row.status === 'completed'
                            ? 'dc-recharge-status dc-recharge-credited'
                            : 'dc-recharge-status'
                        }
                      >
                        {orderStatus(row)}
                      </span>
                    </TableCell>
                    <TableCell className='text-right'>
                      <Button
                        variant='ghost'
                        size='sm'
                        onClick={() => setOpened(row.order_no)}
                      >
                        {t('Details')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!history.data.items.length && (
                  <TableRow>
                    <TableCell colSpan={5}>
                      {t('No recharge records')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            {history.data.total > 10 && (
              <div className='dc-pagination'>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t('Previous page')}
                </Button>
                <span>
                  {page} / {Math.ceil(history.data.total / 10)}
                </span>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={page * 10 >= history.data.total}
                  onClick={() => setPage(page + 1)}
                >
                  {t('Next page')}
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>
      {grant.isError && (
        <p role='alert'>{getServerErrorMessage(grant.error)}</p>
      )}
      {grant.data && (
        <Panel>
          <h2>{t('Registration credit')}</h2>
          <div className='flex flex-wrap items-center gap-x-5 gap-y-1'>
            <span>{grant.data.title}</span>
            <strong>{money(grant.data.amount_fen)}</strong>
            <span className='text-muted-foreground'>
              {dateFormat.format(grant.data.created_at * 1000)}
            </span>
          </div>
        </Panel>
      )}
      <ConsoleDialog
        title={t('Recharge order')}
        open={!!orderNo}
        close={closeDetails}
      >
        {orderNo && detail.isPending && <p role='status'>{t('Loading…')}</p>}
        {detail.isError && (
          <p role='alert'>
            {getServerErrorMessage(detail.error)}{' '}
            <Button variant='outline' onClick={() => void detail.refetch()}>
              {t('Retry')}
            </Button>
          </p>
        )}
        {order && (
          <>
            <dl className='dc-recharge-details'>
              <dt>{t('Account')}</dt>
              <dd>{accountName}</dd>
              <dt>{t('Amount (CNY)')}</dt>
              <dd>{orderAmount(order)}</dd>
              <dt>{t('Status')}</dt>
              <dd aria-live='polite'>{orderStatus(order)}</dd>
              <dt>
                {t(
                  order.provider === 'bank' ? 'Transfer memo' : 'Order number'
                )}
              </dt>
              <dd className='flex flex-nowrap items-center gap-1'>
                <span className='min-w-0'>{order.order_no}</span>
                <CopyButton
                  value={order.order_no}
                  aria-label={t('Copy to clipboard')}
                />
              </dd>
              {order.recipient && order.status === 'pending' && (
                <>
                  <dt>{t('Bank account name')}</dt>
                  <dd>{order.recipient.account_name}</dd>
                  <dt>{t('Bank name')}</dt>
                  <dd>{order.recipient.bank_name}</dd>
                  <dt>{t('Bank account number')}</dt>
                  <dd>
                    {order.recipient.account_number}
                    <CopyButton
                      value={order.recipient.account_number}
                      aria-label={t('Copy to clipboard')}
                    />
                  </dd>
                </>
              )}
            </dl>
            {order.provider === 'bank' && order.status === 'pending' && (
              <p className='text-muted-foreground'>
                {t('Include the transfer memo so we can match your payment.')}
              </p>
            )}
            {order.status === 'pending' && returnedOrder === order.order_no && (
              <p className='text-muted-foreground'>
                {t('Waiting for payment confirmation.')}
              </p>
            )}
            {pay.isError && (
              <p role='alert' className='text-destructive'>
                {getServerErrorMessage(pay.error)}
              </p>
            )}
          </>
        )}
        <DialogFooter>
          <Button variant='outline' onClick={closeDetails}>
            {t('Close')}
          </Button>
          {order?.can_pay && history.data?.online_enabled && (
            <Button
              disabled={pay.isPending}
              onClick={() => submitPayment({ orderNo: order.order_no })}
            >
              {t('Continue to payment')}
            </Button>
          )}
        </DialogFooter>
      </ConsoleDialog>
    </section>
  )
}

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
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Landmark } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { PageTitle, ConsoleDialog, FormActions, Tabs } from './console-ui'
import { parseRechargeFen } from './recharge-amount'

type Recipient = {
  account_name: string
  bank_name: string
  account_number: string
}
type Order = {
  id: number
  company_name: string
  order_no: string
  amount_fen: number
  status: 'pending' | 'completed'
  recipient: Recipient
  statement_reference?: string
}
type Page = { items: Order[]; total: number }
function cny(n: number) {
  return `¥${(n / 100).toFixed(2)}`
}
async function read<T>(
  url: string,
  signal: AbortSignal,
  params?: Record<string, string | number>
) {
  const { data } = await api.get<{ success: boolean; data: T }>(url, {
    signal,
    skipErrorHandler: true,
    params,
  })
  return requireServerSuccess(data).data
}

export function DomesticBankReconciliation() {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  if (user?.role !== ROLE.SUPER_ADMIN) {
    return <p role='alert'>{t('Super administrator access required')}</p>
  }
  return (
    <section className='dc'>
      <PageTitle title={t('Bank reconciliation')} />
      <BankOrders key={user.id} userId={user.id} />
    </section>
  )
}

export function BankOrders(props: { userId: number; accountId?: number }) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const operator = props.accountId === undefined
  const base = operator
    ? '/api/domestic/admin/bank-topups'
    : `/api/domestic/workspaces/${props.accountId}/bank-topups`
  const [page, setPage] = useState(1),
    [status, setStatus] = useState('pending')
  const [order, setOrder] = useState<Order>()
  const [amount, setAmount] = useState(''),
    [reference, setReference] = useState('')
  const ordersKey = ['domestic-bank-orders', props.userId, props.accountId]
  const recipient = useQuery({
    queryKey: ['domestic-bank-recipient', props.userId, base],
    enabled: !operator,
    retry: false,
    queryFn: ({ signal }) =>
      read<Recipient & { enabled: boolean }>(`${base}/recipient`, signal),
  })
  const orders = useQuery({
    queryKey: [...ordersKey, page, status],
    retry: false,
    queryFn: ({ signal }) =>
      read<Page>(base, signal, {
        p: page,
        page_size: 10,
        ...(operator ? { status } : {}),
      }),
  })
  const update = useMutation({
    retry: false,
    mutationFn: async (input: {
      url: string
      payload: { amount_fen: number; statement_reference?: string }
    }) => {
      const { data } = await api.post<{ success: boolean; data: Order }>(
        input.url,
        input.payload,
        { skipErrorHandler: true }
      )
      return requireServerSuccess(data).data
    },
    onSuccess: async (row) => {
      setOrder(operator ? undefined : row)
      setAmount('')
      setReference('')
      setPage(1)
      await cache.invalidateQueries({ queryKey: ordersKey })
    },
  })
  function launch(row: Order) {
    update.reset()
    setAmount('')
    setReference('')
    setOrder(row)
  }
  function closeOrder() {
    if (update.isPending) return
    setOrder(undefined)
    setAmount('')
    setReference('')
    update.reset()
  }
  const valid =
    parseRechargeFen(amount) > 0 &&
    (!operator ||
      (parseRechargeFen(amount) === order?.amount_fen && !!reference.trim()))
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || update.isPending) return
    if (operator && order) {
      update.mutate({
        url: `${base}/${order.id}/confirm`,
        payload: {
          statement_reference: reference.trim(),
          amount_fen: parseRechargeFen(amount),
        },
      })
    } else if (!operator && recipient.data?.enabled) {
      update.mutate({
        url: base,
        payload: { amount_fen: parseRechargeFen(amount) },
      })
    }
  }
  return (
    <div className={operator ? 'dc-tablebox' : 'dc-panel'}>
      {!operator && (
        <>
          <h2>{t('Corporate bank transfer')}</h2>
          {recipient.isPending && <p role='status'>{t('Loading…')}</p>}
          {recipient.isError && (
            <p role='alert'>
              {getServerErrorMessage(recipient.error)}{' '}
              <Button
                variant='outline'
                onClick={() => void recipient.refetch()}
              >
                {t('Retry')}
              </Button>
            </p>
          )}
          {recipient.isSuccess &&
            (recipient.data.enabled ? (
              <form
                className='my-3 flex flex-wrap items-end gap-2'
                onSubmit={submit}
              >
                <label>
                  {t('Amount (CNY)')}
                  <Input
                    required
                    type='number'
                    min='0.01'
                    step='0.01'
                    value={amount}
                    disabled={update.isPending}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </label>
                <Button type='submit' disabled={!valid || update.isPending}>
                  {t('Create transfer order')}
                </Button>
              </form>
            ) : (
              <p>{t('Bank transfers are currently unavailable.')}</p>
            ))}
        </>
      )}
      {operator && (
        <div className='px-4 pt-1 sm:px-5'>
          <Tabs
            items={[
              { id: 'pending', label: t('Pending') },
              { id: 'completed', label: t('Completed') },
            ]}
            active={status}
            onChange={(nextStatus) => {
              setPage(1)
              setStatus(nextStatus)
            }}
          />
        </div>
      )}
      {orders.isPending && (
        <p role='status' className={operator ? 'p-5' : undefined}>
          {t('Loading…')}
        </p>
      )}
      {orders.isError && (
        <p role='alert' className={operator ? 'p-5' : undefined}>
          {getServerErrorMessage(orders.error)}{' '}
          <Button variant='outline' onClick={() => void orders.refetch()}>
            {t('Retry')}
          </Button>
        </p>
      )}
      {orders.isSuccess && operator && orders.data.items.length === 0 && (
        <EmptyState
          className='min-h-40'
          icon={Landmark}
          title={t('No records')}
        />
      )}
      {orders.isSuccess && (!operator || orders.data.items.length > 0) && (
        <>
          <Table aria-label={t('Corporate bank transfer')}>
            <TableHeader>
              <TableRow>
                {[
                  t('Transfer memo'),
                  t('Company name'),
                  t('Amount (CNY)'),
                  t('Status'),
                  t('Actions'),
                ].map((v) => (
                  <TableHead key={v}>{v}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.data.items.map((o) => {
                const statusLabel =
                  o.status === 'pending' ? t('Pending') : t('Completed')
                return (
                  <TableRow key={o.id}>
                    <TableCell className={operator ? 'font-mono' : undefined}>
                      {o.order_no}
                    </TableCell>
                    <TableCell
                      className={
                        operator
                          ? 'max-w-64 break-words whitespace-normal'
                          : undefined
                      }
                    >
                      {o.company_name}
                    </TableCell>
                    <TableCell>{cny(o.amount_fen)}</TableCell>
                    <TableCell>
                      {operator ? (
                        <Badge
                          variant={
                            o.status === 'pending' ? 'warning' : 'secondary'
                          }
                        >
                          {statusLabel}
                        </Badge>
                      ) : (
                        statusLabel
                      )}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant='outline'
                        size='sm'
                        onClick={() => launch(o)}
                      >
                        {operator && o.status === 'pending'
                          ? t('Reconcile payment')
                          : t('Details')}
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
              {!orders.data.items.length && (
                <TableRow>
                  <TableCell colSpan={5}>{t('No results found')}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {orders.data.total > 10 && (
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
                {page} / {Math.ceil(orders.data.total / 10)}
              </span>
              <Button
                variant='outline'
                size='sm'
                disabled={page * 10 >= orders.data.total}
                onClick={() => setPage(page + 1)}
              >
                {t('Next page')}
              </Button>
            </div>
          )}
        </>
      )}
      {update.isError && !order && (
        <p role='alert'>{getServerErrorMessage(update.error)}</p>
      )}
      {order && (
        <ConsoleDialog
          open
          title={t('Corporate bank transfer')}
          description={order.company_name}
          close={closeOrder}
        >
          <dl className='grid grid-cols-[auto_minmax(0,1fr)] gap-2'>
            {[
              [t('Transfer memo'), order.order_no],
              [t('Amount (CNY)'), cny(order.amount_fen)],
              [t('Beneficiary name'), order.recipient.account_name],
              [t('Bank name'), order.recipient.bank_name],
              [t('Bank account number'), order.recipient.account_number],
              ...(order.statement_reference
                ? [[t('Bank statement reference'), order.statement_reference]]
                : []),
            ].map(([label, value]) => (
              <div key={label} className='contents'>
                <dt>{label}</dt>
                <dd className='break-all'>{value}</dd>
              </div>
            ))}
          </dl>
          {operator && order.status === 'pending' ? (
            <form onSubmit={submit} className='grid gap-3'>
              <label className='grid gap-1'>
                {t('Amount received (CNY)')}
                <Input
                  type='number'
                  required
                  min='0.01'
                  step='0.01'
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label className='grid gap-1'>
                {t('Bank statement reference')}
                <Input
                  required
                  maxLength={128}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
              {update.isError && (
                <p role='alert'>{getServerErrorMessage(update.error)}</p>
              )}
              <FormActions
                close={closeOrder}
                save={t('Confirm receipt')}
                saveDisabled={!valid}
                pending={update.isPending}
              />
            </form>
          ) : (
            <Button variant='outline' onClick={closeOrder}>
              {t('Close')}
            </Button>
          )}
        </ConsoleDialog>
      )}
    </div>
  )
}

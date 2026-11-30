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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Table,
  TableHead,
  TableHeader,
  TableBody,
  TableCell,
  TableRow,
} from '@/components/ui/table'
import { getUserProfile } from '@/features/profile/api'
import { getUserBillingHistory } from '@/features/wallet/api'
import {
  getPaymentMethodName,
  getStatusConfig,
} from '@/features/wallet/lib/billing'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { formatLogQuota } from '@/lib/format'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { money } from './console-data'
import { Panel, PageTitle } from './console-ui'
import { BankOrders } from './workspace-recharge-bank'
import { OnlineRecharge } from './workspace-recharge-online'

import './console-pages.css'

export { DomesticBankReconciliation } from './workspace-recharge-bank'

export function DomesticRecharge({ userId }: { userId: number }) {
  const { t, i18n } = useTranslation()
  const cache = useQueryClient()
  const dateFormat = new Intl.DateTimeFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' }
  )
  const [page, setPage] = useState(1)
  const profile = useQuery({
    queryKey: ['domestic-account-balance', userId],
    queryFn: async () => requireServerSuccess(await getUserProfile()).data,
  })
  const account = useQuery({
    queryKey: ['domestic-recharge-owner', userId],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        data: {
          account: { id: number; kind: string; owner_user_id: number }
          membership: { role: string }
        }
      }>('/api/domestic/workspace', { signal, skipErrorHandler: true })
      return requireServerSuccess(data).data
    },
  })
  const history = useQuery({
    queryKey: ['domestic-recharge-history', userId, page],
    queryFn: async () => {
      const pageData = requireServerSuccess(
        await getUserBillingHistory(page, 10)
      ).data
      if (!pageData) throw new Error('Invalid response')
      return pageData
    },
  })
  const ownAccountId =
    account.data?.membership.role === 'owner' &&
    account.data.account.owner_user_id === userId
      ? account.data.account.id
      : undefined
  const registrationCredit = useQuery({
    queryKey: ['domestic-registration-credit', userId, ownAccountId],
    enabled: ownAccountId !== undefined,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        data: { title: string; amount_fen: number; created_at: number } | null
      }>(`/api/domestic/workspaces/${ownAccountId}/campaign-grant`, {
        signal,
        skipErrorHandler: true,
      })
      return requireServerSuccess(data).data ?? null
    },
  })
  const isEnterpriseOwner =
    ownAccountId !== undefined && account.data?.account.kind === 'enterprise'

  function refresh() {
    void profile.refetch()
    void history.refetch()
    if (ownAccountId !== undefined) void registrationCredit.refetch()
    if (isEnterpriseOwner) {
      void cache.invalidateQueries({
        queryKey: ['domestic-bank-orders', userId, ownAccountId],
      })
    }
  }
  return (
    <section className='dc'>
      <PageTitle title={t('Recharge')}>
        <Button variant='outline' onClick={refresh}>
          {t('Refresh')}
        </Button>
      </PageTitle>
      <Panel>
        <h2>{t('Available balance')}</h2>
        {profile.isSuccess && profile.data && (
          <strong>{formatLogQuota(profile.data.quota)}</strong>
        )}
        {profile.isPending && <p role='status'>{t('Loading…')}</p>}
        {profile.isError && (
          <p role='alert'>{getServerErrorMessage(profile.error)}</p>
        )}
      </Panel>
      <OnlineRecharge refresh={refresh} />
      {account.isError && (
        <p role='alert'>
          {getServerErrorMessage(account.error)}{' '}
          <Button variant='outline' onClick={() => void account.refetch()}>
            {t('Retry')}
          </Button>
        </p>
      )}
      {isEnterpriseOwner && (
        <BankOrders userId={userId} accountId={ownAccountId} />
      )}
      {ownAccountId !== undefined && registrationCredit.isError && (
        <Panel>
          <h2>{t('Registration credit')}</h2>
          <p role='alert'>
            {getServerErrorMessage(registrationCredit.error)}{' '}
            <Button
              variant='outline'
              onClick={() => void registrationCredit.refetch()}
            >
              {t('Retry')}
            </Button>
          </p>
        </Panel>
      )}
      {ownAccountId !== undefined && registrationCredit.data && (
        <Panel>
          <h2>{t('Registration credit')}</h2>
          <Table aria-label={t('Registration credit')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Activity name')}</TableHead>
                <TableHead>{t('Amount (CNY)')}</TableHead>
                <TableHead>{t('Time')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell>{registrationCredit.data.title}</TableCell>
                <TableCell>
                  {money(registrationCredit.data.amount_fen)}
                </TableCell>
                <TableCell>
                  {dateFormat.format(registrationCredit.data.created_at * 1000)}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Panel>
      )}
      <Panel>
        <h2>{t('Online recharge history')}</h2>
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
            <Table aria-label={t('Online recharge history')}>
              <TableHeader>
                <TableRow>
                  {[
                    t('Trade No.'),
                    t('Payment Method'),
                    t('Amount'),
                    t('Status'),
                    t('Created at'),
                  ].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{row.trade_no}</TableCell>
                    <TableCell>
                      {getPaymentMethodName(row.payment_method, t)}
                    </TableCell>
                    <TableCell>{row.money}</TableCell>
                    <TableCell>
                      {t(getStatusConfig(row.status).label)}
                    </TableCell>
                    <TableCell>
                      {row.create_time > 0
                        ? dateFormat.format(row.create_time * 1000)
                        : '—'}
                    </TableCell>
                  </TableRow>
                ))}
                {!history.data.items.length && (
                  <TableRow>
                    <TableCell colSpan={5}>{t('No results found')}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            {history.data.total > 10 && (
              <div className='dc-pagination'>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t('Previous page')}
                </Button>
                <span>
                  {page} / {Math.ceil(history.data.total / 10)}
                </span>
                <Button
                  size='sm'
                  variant='outline'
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
    </section>
  )
}

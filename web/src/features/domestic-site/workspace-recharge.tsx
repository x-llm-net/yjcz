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
import { useProjectScope } from './use-project-scope'
import { BankOrders } from './workspace-recharge-bank'
import { OnlineRecharge } from './workspace-recharge-online'

import './console-pages.css'

export { DomesticBankReconciliation } from './workspace-recharge-bank'

export function DomesticRecharge({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const { workspace } = useProjectScope(userId, false)
  if (workspace.isSuccess && workspace.data.membership.role === 'owner') {
    const account = workspace.data.account
    return <OwnerRecharge key={account.id} userId={userId} account={account} />
  }

  const balanceQuota =
    workspace.isSuccess && workspace.data.membership.role === 'admin'
      ? workspace.data.balance_quota
      : undefined
  return (
    <section className='dc'>
      <PageTitle title={t('Recharge')}>
        {balanceQuota !== undefined && (
          <Button variant='outline' onClick={() => void workspace.refetch()}>
            {t('Refresh')}
          </Button>
        )}
      </PageTitle>
      {workspace.isPending && <p role='status'>{t('Loading…')}</p>}
      {workspace.isError && (
        <Panel>
          <p role='alert'>{getServerErrorMessage(workspace.error)}</p>
          <Button variant='outline' onClick={() => void workspace.refetch()}>
            {t('Retry')}
          </Button>
        </Panel>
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
}: {
  userId: number
  account: { id: number; kind: 'personal' | 'enterprise' }
}) {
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
  const registrationCredit = useQuery({
    queryKey: ['domestic-registration-credit', userId, account.id],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        data: { title: string; amount_fen: number; created_at: number } | null
      }>(`/api/domestic/workspaces/${account.id}/campaign-grant`, {
        signal,
        skipErrorHandler: true,
      })
      return requireServerSuccess(data).data ?? null
    },
  })
  const isEnterprise = account.kind === 'enterprise'

  function refresh() {
    void profile.refetch()
    void history.refetch()
    void registrationCredit.refetch()
    if (isEnterprise) {
      void cache.invalidateQueries({
        queryKey: ['domestic-bank-orders', userId, account.id],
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
      {isEnterprise && <BankOrders userId={userId} accountId={account.id} />}
      {registrationCredit.isError && (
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
      {registrationCredit.data && (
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

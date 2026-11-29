import { useQuery } from '@tanstack/react-query'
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
import { api } from '@/lib/api'
import { formatLogQuota } from '@/lib/format'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { Panel, PageTitle } from './console-ui'
import { BankOrders } from './workspace-recharge-bank'
import { OnlineRecharge } from './workspace-recharge-online'

import './console-pages.css'

export { DomesticBankReconciliation } from './workspace-recharge-bank'

export function DomesticRecharge({ userId }: { userId: number }) {
  const { t } = useTranslation()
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
  function refresh() {
    void profile.refetch()
    void history.refetch()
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
      {account.isSuccess &&
        account.data.account.kind === 'enterprise' &&
        account.data.account.owner_user_id === userId &&
        account.data.membership.role === 'owner' && (
          <BankOrders userId={userId} accountId={account.data.account.id} />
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
                  </TableRow>
                ))}
                {!history.data.items.length && (
                  <TableRow>
                    <TableCell colSpan={4}>{t('No results found')}</TableCell>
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

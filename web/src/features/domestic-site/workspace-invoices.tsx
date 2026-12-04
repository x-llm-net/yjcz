import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { money, timeLabel } from './console-data'
import { PageTitle, Panel } from './console-ui'
import { useProjectScope } from './use-project-scope'
import { InvoiceDialog } from './workspace-invoice-dialog'

export type Invoice = {
  id: number
  account_id: number
  billing_month: string
  title: string
  tax_id: string
  email: string
  status: 'pending' | 'issued' | 'rejected'
  amount_fen: number
  invoice_number?: string
  reason?: string
  created_at: number
  reviewed_at?: number
}

const pageSize = 10

export function DomesticInvoicePage(props: {
  userId: number
  review: boolean
}) {
  const { t } = useTranslation()
  const role = useAuthStore((state) => state.auth.user?.role)
  if (props.review) {
    return role === ROLE.SUPER_ADMIN ? (
      <InvoiceList userId={props.userId} />
    ) : (
      <p role='alert'>{t('Super administrator access required')}</p>
    )
  }
  return <AccountInvoices userId={props.userId} />
}

function AccountInvoices(props: { userId: number }) {
  const { t } = useTranslation()
  const { workspace } = useProjectScope(props.userId, true)
  if (workspace.isPending) return <p role='status'>{t('Loading…')}</p>
  if (workspace.isError) {
    return <p role='alert'>{getServerErrorMessage(workspace.error)}</p>
  }
  const { account, membership } = workspace.data
  if (
    account.kind !== 'enterprise' ||
    !['owner', 'admin'].includes(membership?.role)
  ) {
    return (
      <section className='dc'>
        <PageTitle title={t('Invoices')} />
        <Panel>
          <p>
            {t(
              'Invoices are available to enterprise account owners and administrators.'
            )}
          </p>
        </Panel>
      </section>
    )
  }
  return (
    <InvoiceList
      key={account.id}
      userId={props.userId}
      accountId={account.id}
    />
  )
}

function InvoiceList(props: { userId: number; accountId?: number }) {
  const { t } = useTranslation()
  const operator = props.accountId === undefined
  const base = operator
    ? '/api/domestic/admin/invoices'
    : `/api/domestic/workspaces/${props.accountId}/invoices`
  const queryKey = ['domestic-invoices', props.userId, props.accountId]
  const [page, setPage] = useState(1)
  const [dialog, setDialog] = useState<Invoice | 'apply'>()
  const list = useQuery({
    queryKey: [...queryKey, page],
    retry: false,
    meta: { errorToast: false },
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        data: { items: Invoice[]; total: number }
      }>(base, {
        signal,
        params: { p: page, page_size: pageSize },
        skipErrorHandler: true,
      })
      return requireServerSuccess(data).data
    },
  })
  const status = {
    pending: t('Pending review'),
    issued: t('Invoice issued'),
    rejected: t('Rejected'),
  }
  const rows = list.data?.items ?? []
  return (
    <section className='dc'>
      <PageTitle
        title={operator ? t('Invoice review') : t('Invoices')}
        description={
          operator
            ? t(
                'Verify paid consumption before recording an invoice issued by finance.'
              )
            : t(
                'Apply for an invoice for a completed billing month. Finance verifies paid consumption and sends the invoice by email.'
              )
        }
      >
        {!operator && (
          <Button className='dc-primary' onClick={() => setDialog('apply')}>
            {t('Apply for an invoice')}
          </Button>
        )}
      </PageTitle>
      <Panel>
        {list.isPending && <p role='status'>{t('Loading…')}</p>}
        {list.isError && (
          <p role='alert'>
            {getServerErrorMessage(list.error)}{' '}
            <Button
              variant='outline'
              size='sm'
              onClick={() => void list.refetch()}
            >
              {t('Retry')}
            </Button>
          </p>
        )}
        {list.isSuccess && (
          <>
            <Table aria-label={t('Invoice requests')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Billing month')}</TableHead>
                  <TableHead>{t('Invoice title')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead>{t('Amount (CNY)')}</TableHead>
                  <TableHead>{t('Created at')}</TableHead>
                  <TableHead>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{row.billing_month}</TableCell>
                    <TableCell className='max-w-60 break-all whitespace-normal'>
                      {row.title}
                    </TableCell>
                    <TableCell>{status[row.status]}</TableCell>
                    <TableCell>
                      {row.status === 'issued' ? money(row.amount_fen) : '—'}
                    </TableCell>
                    <TableCell>{timeLabel(row.created_at * 1000)}</TableCell>
                    <TableCell>
                      <Button
                        variant='outline'
                        size='sm'
                        onClick={() => setDialog(row)}
                      >
                        {operator && row.status === 'pending'
                          ? t('Invoice review')
                          : t('Details')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!rows.length && (
                  <TableRow>
                    <TableCell colSpan={6} className='dc-empty'>
                      {t('No records')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            {(page > 1 || list.data.total > pageSize) && (
              <nav
                className='mt-4 flex items-center justify-end gap-2'
                aria-label={t('Page')}
              >
                <Button
                  variant='outline'
                  size='sm'
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t('Previous page')}
                </Button>
                <span>
                  {page} / {Math.max(1, Math.ceil(list.data.total / pageSize))}
                </span>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={page * pageSize >= list.data.total}
                  onClick={() => setPage(page + 1)}
                >
                  {t('Next page')}
                </Button>
              </nav>
            )}
          </>
        )}
      </Panel>
      {dialog && (
        <InvoiceDialog
          base={base}
          queryKey={queryKey}
          invoice={dialog === 'apply' ? undefined : dialog}
          review={operator}
          close={() => setDialog(undefined)}
          onSave={() => {
            if (dialog === 'apply') setPage(1)
          }}
        />
      )}
    </section>
  )
}

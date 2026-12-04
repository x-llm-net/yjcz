import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { money, monthLabel, timeLabel } from './console-data'
import { ConsoleDialog, FormActions } from './console-ui'
import { parseRechargeFen } from './recharge-amount'
import type { Invoice } from './workspace-invoices'

export function InvoiceDialog(props: {
  base: string
  queryKey: readonly unknown[]
  invoice?: Invoice
  review: boolean
  close: () => void
  onSave: () => void
}) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const row = props.invoice
  const canReview = props.review && row?.status === 'pending'
  let title = t('Apply for an invoice')
  if (canReview) title = t('Invoice review')
  else if (row) title = t('Invoice details')
  const monthStart = Date.parse(`${monthLabel(Date.now())}-01T00:00:00+08:00`)
  const latestMonth = monthLabel(monthStart - 1)
  const [decision, setDecision] = useState('issued')
  const [amount, setAmount] = useState('')
  const amountFen = parseRechargeFen(amount)
  const save = useMutation({
    retry: false,
    meta: { errorToast: false },
    mutationFn: async (
      payload: Record<string, FormDataEntryValue | number>
    ) => {
      const url = row ? `${props.base}/${row.id}/review` : props.base
      const { data } = await api.post<{ success: boolean; data: Invoice }>(
        url,
        payload,
        { skipErrorHandler: true }
      )
      return requireServerSuccess(data).data
    },
    onSuccess: () => {
      props.onSave()
      props.close()
      void cache.invalidateQueries({ queryKey: props.queryKey })
    },
  })
  const close = () => {
    if (!save.isPending) props.close()
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (save.isPending || (row && !canReview)) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    if (canReview && decision === 'issued') {
      if (!amountFen) return
      save.mutate({
        status: decision,
        amount_fen: amountFen,
        invoice_number: fields.invoice_number,
      })
    } else {
      save.mutate(fields)
    }
  }
  return (
    <ConsoleDialog
      title={title}
      description={
        canReview
          ? t(
              'Verify paid consumption before recording an invoice issued by finance.'
            )
          : undefined
      }
      open
      close={close}
    >
      {row && (
        <dl className='[&>dt]:text-muted-foreground grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm [&>dd]:break-all'>
          {[
            ...(props.review ? [[t('Account'), `#${row.account_id}`]] : []),
            [t('Billing month'), row.billing_month],
            [t('Invoice title'), row.title],
            [t('Tax ID'), row.tax_id],
            [t('Email address'), row.email],
            ...(row.invoice_number
              ? [[t('Invoice number'), row.invoice_number]]
              : []),
            ...(row.status === 'issued'
              ? [[t('Amount (CNY)'), money(row.amount_fen)]]
              : []),
            ...(row.reason ? [[t('Reason'), row.reason]] : []),
            ...(row.reviewed_at
              ? [[t('Reviewed at'), timeLabel(row.reviewed_at * 1000)]]
              : []),
          ].map(([label, value]) => (
            <div className='contents' key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {(!row || canReview) && (
        <form onSubmit={submit} className='grid gap-3'>
          {!row ? (
            <>
              <label className='grid gap-1'>
                {t('Billing month')}
                <Input
                  name='billing_month'
                  type='month'
                  defaultValue={latestMonth}
                  min='0001-01'
                  max={latestMonth}
                  required
                />
              </label>
              <label className='grid gap-1'>
                {t('Invoice title')}
                <Input name='title' required maxLength={128} />
              </label>
              <label className='grid gap-1'>
                {t('Tax ID')}
                <Input
                  name='tax_id'
                  required
                  minLength={8}
                  maxLength={32}
                  pattern='[A-Za-z0-9]{8,32}'
                />
              </label>
              <label className='grid gap-1'>
                {t('Email address')}
                <Input name='email' type='email' required maxLength={254} />
              </label>
            </>
          ) : (
            <>
              <label className='grid gap-1'>
                {t('Result')}
                <NativeSelect
                  name='status'
                  value={decision}
                  onChange={(event) => setDecision(event.target.value)}
                >
                  <NativeSelectOption value='issued'>
                    {t('Invoice issued')}
                  </NativeSelectOption>
                  <NativeSelectOption value='rejected'>
                    {t('Rejected')}
                  </NativeSelectOption>
                </NativeSelect>
              </label>
              {decision === 'issued' ? (
                <>
                  <label className='grid gap-1'>
                    {t('Amount (CNY)')}
                    <Input
                      inputMode='decimal'
                      value={amount}
                      onChange={(event) => setAmount(event.target.value)}
                      required
                    />
                  </label>
                  <label className='grid gap-1'>
                    {t('Invoice number')}
                    <Input name='invoice_number' required maxLength={64} />
                  </label>
                </>
              ) : (
                <label className='grid gap-1'>
                  {t('Reason')}
                  <Input name='reason' required maxLength={240} />
                </label>
              )}
            </>
          )}
          {save.isError && (
            <p role='alert'>{getServerErrorMessage(save.error)}</p>
          )}
          <FormActions
            close={close}
            save={row ? t('Save') : t('Submit')}
            pending={save.isPending}
            saveDisabled={Boolean(
              canReview && decision === 'issued' && !amountFen
            )}
          />
        </form>
      )}
    </ConsoleDialog>
  )
}

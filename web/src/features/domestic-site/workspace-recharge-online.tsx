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
import { Link } from '@tanstack/react-router'
import { useState, useId, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { IconAlipay } from '@/assets/brand-icons/icon-alipay'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { money } from './console-data'
import { parseRechargeFen } from './recharge-amount'

const quickAmounts = [10, 50, 100, 500]

export function OnlineRecharge(props: {
  enabled: boolean
  originMissing?: boolean
  pending: boolean
  onPay: (amountFen: number) => void
}) {
  const { t } = useTranslation()
  const isRoot = useAuthStore(
    (state) => state.auth.user?.role === ROLE.SUPER_ADMIN
  )
  const [amount, setAmount] = useState('50')
  const amountId = useId()
  const amountFen = parseRechargeFen(amount)
  function submit(event: FormEvent) {
    event.preventDefault()
    if (props.enabled && amountFen && !props.pending) props.onPay(amountFen)
  }

  return (
    <form onSubmit={submit}>
      {!props.enabled && (
        <div className='mt-3 flex flex-wrap items-center gap-2'>
          <p className='text-muted-foreground'>
            {isRoot && props.originMissing
              ? t(
                  'Merchant settings are saved. Online payment requires a public site address for payment notifications.'
                )
              : t(
                  'Online payment is not enabled. Please contact the administrator.'
                )}
          </p>
          {isRoot && !props.originMissing && (
            <Button
              variant='outline'
              type='button'
              render={
                <Link
                  to='/portal/$'
                  params={{ _splat: 'account/payment-settings' }}
                />
              }
            >
              {t('Payment settings')}
            </Button>
          )}
        </div>
      )}
      <div className='flex flex-wrap gap-x-10 gap-y-4 py-4'>
        <div className='grid min-w-0 gap-2'>
          <label htmlFor={amountId} className='font-medium'>
            {t('Amount (CNY)')}
          </label>
          <div
            className='flex flex-wrap gap-2'
            role='group'
            aria-label={t('Quick options')}
          >
            {quickAmounts.map((value) => (
              <Button
                key={value}
                type='button'
                variant={amountFen === value * 100 ? 'secondary' : 'outline'}
                aria-pressed={amountFen === value * 100}
                onClick={() => setAmount(String(value))}
                disabled={props.pending}
              >
                ¥{value}
              </Button>
            ))}
          </div>
          <Input
            id={amountId}
            className='max-w-64'
            required
            type='number'
            inputMode='decimal'
            min='0.01'
            step='0.01'
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            disabled={props.pending}
          />
        </div>
        <div className='grid content-start gap-2'>
          <span className='font-medium'>{t('Payment Method')}</span>
          <span className='inline-flex h-9 items-center gap-2 rounded-md border px-3'>
            <IconAlipay className='size-4 text-[#087fdd]' aria-hidden='true' />
            {t('Alipay')}
          </span>
        </div>
      </div>
      <div className='flex flex-wrap items-center justify-end gap-3 border-t pt-3'>
        <span className='text-muted-foreground'>
          {t('Amount to pay')}{' '}
          <strong className='text-foreground ml-1 text-lg tabular-nums'>
            {amountFen ? money(amountFen) : '—'}
          </strong>
        </span>
        <Button
          type='submit'
          disabled={!props.enabled || !amountFen || props.pending}
        >
          {props.pending ? t('Processing') : t('Proceed to payment')}
        </Button>
      </div>
    </form>
  )
}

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
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CreemConfirmDialog } from '@/features/wallet/components/dialogs/creem-confirm-dialog'
import { PaymentConfirmDialog } from '@/features/wallet/components/dialogs/payment-confirm-dialog'
import { PAYMENT_TYPES } from '@/features/wallet/constants'
import {
  useCreemPayment,
  usePayment,
  useTopupInfo,
  useWaffoPayment,
  useWaffoPancakePayment,
} from '@/features/wallet/hooks'
import { requestPaymentAmount } from '@/features/wallet/hooks/use-payment'
import {
  dispatchSelectedPayment,
  getMinTopupAmount,
} from '@/features/wallet/lib'
import type { CreemProduct, PaymentMethod } from '@/features/wallet/types'
import { useSystemConfig } from '@/hooks/use-system-config'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { Panel } from './console-ui'

type Choice = { method: PaymentMethod; index: number | null; minimum: number }
export function OnlineRecharge(props: { refresh: () => void }) {
  const { t, i18n } = useTranslation()
  const info = useTopupInfo()
  const cfg = info.topupInfo
  const { currency } = useSystemConfig()
  const regular = usePayment(),
    waffo = useWaffoPayment(),
    pancake = useWaffoPancakePayment(),
    creem = useCreemPayment()
  const [entry, setEntry] = useState<string>()
  const [product, setProduct] = useState<CreemProduct>()
  const [confirm, setConfirm] = useState<{
    choice: Choice
    amount: number
    price: number
  }>()
  const quote = useMutation({
    retry: false,
    mutationFn: async ({
      choice,
      amount,
    }: {
      choice: Choice
      amount: number
    }) => {
      const price = await requestPaymentAmount(amount, choice.method.type)
      if (!Number.isFinite(price) || price <= 0) {
        throw new Error('Invalid payment quote')
      }
      return { choice, amount, price }
    },
    onSuccess: setConfirm,
  })
  const choices: Choice[] = []
  if (cfg && cfg.payment_compliance_confirmed !== false) {
    for (const method of cfg.pay_methods ?? []) {
      const isStripe = method.type === PAYMENT_TYPES.STRIPE
      const isPancake = method.type === PAYMENT_TYPES.WAFFO_PANCAKE
      let enabled = cfg.enable_online_topup
      let minimum = cfg.min_topup
      if (isStripe) {
        enabled = cfg.enable_stripe_topup
        minimum = cfg.stripe_min_topup
      } else if (isPancake) {
        enabled = cfg.enable_waffo_pancake_topup ?? false
        minimum = cfg.waffo_pancake_min_topup ?? 1
      }
      if (!enabled || method.type === PAYMENT_TYPES.WAFFO) continue
      choices.push({
        method,
        index: null,
        minimum: Math.max(1, method.min_topup ?? 0, minimum),
      })
    }
    if (cfg.enable_waffo_topup) {
      for (const [index, method] of (cfg.waffo_pay_methods ?? []).entries()) {
        choices.push({
          method: { name: method.name, type: PAYMENT_TYPES.WAFFO },
          index,
          minimum: cfg.waffo_min_topup || 1,
        })
      }
    }
  }
  const products =
    cfg?.enable_creem_topup && cfg.payment_compliance_confirmed !== false
      ? (cfg.creem_products ?? [])
      : []
  const value = Number(entry ?? String(getMinTopupAmount(cfg)))
  const presetAmounts = [...new Set(cfg?.amount_options)].filter(
    (amount) =>
      Number.isSafeInteger(amount) &&
      amount > 0 &&
      choices.some((choice) => amount >= choice.minimum)
  )
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const busy =
    regular.processing ||
    waffo.processing ||
    pancake.processing ||
    creem.processing ||
    quote.isPending
  return (
    <Panel>
      <h2>{t('Online payment')}</h2>
      {info.loading && <p role='status'>{t('Loading…')}</p>}
      {!info.loading && !cfg && (
        <Button variant='outline' onClick={() => void info.refetch()}>
          {t('Retry')}
        </Button>
      )}
      {!info.loading && cfg && (
        <>
          {choices.length > 0 && (
            <div className='grid gap-3'>
              {presetAmounts.length > 0 && (
                <div
                  role='group'
                  aria-label={t('Quick options')}
                  className='flex flex-wrap gap-2'
                >
                  {presetAmounts.map((amount) => (
                    <Button
                      key={amount}
                      type='button'
                      variant={value === amount ? 'secondary' : 'outline'}
                      size='sm'
                      aria-pressed={value === amount}
                      disabled={busy}
                      onClick={() => setEntry(String(amount))}
                    >
                      {formatNumber(amount, locale)}
                    </Button>
                  ))}
                </div>
              )}
              <label>
                {t('Topup Amount')}
                <Input
                  type='number'
                  min='1'
                  step='1'
                  value={entry ?? String(getMinTopupAmount(cfg))}
                  disabled={busy}
                  onChange={(e) => setEntry(e.target.value)}
                />
              </label>
              <div className='flex flex-wrap gap-2'>
                {choices.map((c) => (
                  <Button
                    type='button'
                    key={`${c.method.type}-${c.index ?? ''}`}
                    variant='outline'
                    disabled={
                      busy || !Number.isSafeInteger(value) || value < c.minimum
                    }
                    title={`${t('Minimum:')} ${c.minimum}`}
                    onClick={() => quote.mutate({ choice: c, amount: value })}
                  >
                    {c.method.name}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {products.map((p) => (
            <Button
              key={p.productId}
              variant='outline'
              disabled={busy}
              onClick={() => setProduct(p)}
            >
              {p.name} · {p.currency} {p.price}
            </Button>
          ))}
          {!choices.length && !products.length && (
            <p>
              {t(
                'Online payment is not enabled. Please contact the administrator.'
              )}
            </p>
          )}
          {quote.isError && (
            <p role='alert'>{t('Could not retrieve the payment quote.')}</p>
          )}
        </>
      )}
      {confirm && (
        <PaymentConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setConfirm(undefined)
          }}
          topupAmount={confirm.amount}
          paymentAmount={confirm.price}
          paymentMethod={confirm.choice.method}
          discountRate={cfg?.discount?.[confirm.amount] ?? 1}
          usdExchangeRate={
            currency?.quotaDisplayType === 'USD'
              ? 1
              : currency?.usdExchangeRate || 1
          }
          calculating={false}
          processing={busy}
          onConfirm={async () => {
            if (busy) return
            const done = await dispatchSelectedPayment(
              confirm.choice.method,
              confirm.amount,
              confirm.choice.index,
              {
                regular: regular.processPayment,
                waffo: waffo.processWaffoPayment,
                waffoPancake: pancake.processWaffoPancakePayment,
              }
            )
            if (done) {
              setConfirm(undefined)
              props.refresh()
            }
          }}
        />
      )}
      {product && (
        <CreemConfirmDialog
          open
          product={product}
          processing={creem.processing}
          onOpenChange={(open) => {
            if (!open && !busy) setProduct(undefined)
          }}
          onConfirm={async () => {
            if (!busy && (await creem.processCreemPayment(product.productId))) {
              setProduct(undefined)
              props.refresh()
            }
          }}
        />
      )}
    </Panel>
  )
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { RiskAcknowledgementDialog } from '@/components/risk-acknowledgement-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import {
  confirmPaymentCompliance,
  getSystemOptions,
  updateSystemOption,
} from '@/features/system-settings/api'
import { parseCurrencyDisplayType } from '@/lib/currency'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { PageTitle, Panel } from './console-ui'

type PaymentFields = {
  PayAddress: string
  EpayId: string
  CustomCallbackAddress: string
  EpayKey: string
  EpaySignType: 'MD5' | 'RSA'
  EpayMerchantPrivateKey: string
  EpayPlatformPublicKey: string
}

function paymentURL(input: string, originOnly: boolean) {
  try {
    const url = new URL(input.trim())
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return null
    }
    if (originOnly && url.pathname !== '/') return null
    return url.href.replace(/\/+$/, '')
  } catch {
    return null
  }
}

export default function DomesticPaymentSettings({
  userId,
}: {
  userId: number
}) {
  const { t } = useTranslation()
  const queryKey = ['domestic-payment-settings', userId]
  const config = useQuery({
    queryKey,
    queryFn: async () =>
      Object.fromEntries(
        requireServerSuccess(await getSystemOptions()).data.map(
          ({ key, value }) => [key, value]
        )
      ),
  })
  return (
    <section className='dc'>
      <PageTitle title={t('Payment settings')} />
      {config.isPending && <p role='status'>{t('Loading…')}</p>}
      {config.isError && (
        <p role='alert'>
          {getServerErrorMessage(config.error)}{' '}
          <Button variant='outline' onClick={() => void config.refetch()}>
            {t('Retry')}
          </Button>
        </p>
      )}
      {config.data && <PaymentForm options={config.data} userId={userId} />}
    </section>
  )
}

function PaymentForm({
  options,
  userId,
}: {
  options: Record<string, string>
  userId: number
}) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const fieldId = useId()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const form = useForm<PaymentFields>({
    defaultValues: {
      PayAddress: options.PayAddress ?? '',
      EpayId: options.EpayId ?? '',
      CustomCallbackAddress: options.CustomCallbackAddress ?? '',
      EpayKey: '',
      EpaySignType:
        options['payment_setting.epay_sign_type'] === 'RSA' ? 'RSA' : 'MD5',
      EpayMerchantPrivateKey: '',
      EpayPlatformPublicKey:
        options['payment_setting.epay_platform_public_key'] ?? '',
    },
  })
  const signType = form.watch('EpaySignType')
  const callbackAddress = form.watch('CustomCallbackAddress')
  const callbackBase = paymentURL(
    callbackAddress.trim() || options.ServerAddress || '',
    true
  )
  const confirmed =
    options['payment_setting.compliance_confirmed'] === 'true' &&
    options['payment_setting.compliance_terms_version'] === 'v1'

  async function refreshPayment() {
    await Promise.all([
      cache.invalidateQueries({
        queryKey: ['domestic-payment-settings', userId],
      }),
      cache.invalidateQueries({ queryKey: ['domestic-recharge-history'] }),
      cache.invalidateQueries({ queryKey: ['system-options'] }),
      cache.invalidateQueries({ queryKey: ['status'], refetchType: 'all' }),
    ])
  }

  const save = useMutation({
    mutationFn: async (values: PaymentFields) => {
      // Existing option validation requires both RSA keys before changing the mode.
      const keys =
        values.EpaySignType === 'RSA'
          ? [
              [
                'payment_setting.epay_merchant_private_key',
                values.EpayMerchantPrivateKey,
              ],
              [
                'payment_setting.epay_platform_public_key',
                values.EpayPlatformPublicKey,
              ],
            ]
          : [['EpayKey', values.EpayKey]]
      const fields = [
        ...keys.filter(([, value]) => value.trim()),
        ['payment_setting.epay_sign_type', values.EpaySignType],
        ['PayAddress', values.PayAddress],
        ['EpayId', values.EpayId],
        ['CustomCallbackAddress', values.CustomCallbackAddress],
      ]
      for (const [key, raw] of fields) {
        const value = raw.trim()
        if (value !== (options[key] ?? '')) {
          requireServerSuccess(await updateSystemOption({ key, value }))
        }
      }
      const methods = JSON.parse(options.PayMethods || '[]') as {
        type: string
        name: string
      }[]
      if (!methods.some((method) => method.type === 'alipay')) {
        requireServerSuccess(
          await updateSystemOption({
            key: 'PayMethods',
            value: JSON.stringify([
              ...methods,
              { type: 'alipay', name: '支付宝', icon: 'SiAlipay' },
            ]),
          })
        )
      }
      return values
    },
    onSuccess: (values) => {
      form.reset({ ...values, EpayKey: '', EpayMerchantPrivateKey: '' })
      toast.success(t('Saved successfully'))
    },
    onSettled: refreshPayment,
  })
  const compliance = useMutation({
    mutationFn: async () =>
      requireServerSuccess(await confirmPaymentCompliance()),
    onSuccess: async () => {
      setConfirmOpen(false)
      await refreshPayment()
    },
  })

  const statements = [
    t(
      'You have legally obtained authorization for the connected model APIs, accounts, keys, and quotas.'
    ),
    t(
      'You commit to using upstream APIs, accounts, keys, quotas, and service capabilities only within the scope of lawful authorization obtained from upstream service providers, model service providers, or relevant rights holders, and will not conduct unauthorized resale, trafficking, distribution, or other non-compliant commercialization.'
    ),
    t(
      'If you provide generative AI services to the public in mainland China, you will fulfill legal obligations including filing, security assessment, content safety, complaint handling, generated content labeling, log retention, and personal information protection.'
    ),
    t(
      'You commit not to use this system to implement, assist with, or indirectly implement acts that violate applicable laws and regulations, regulatory requirements, platform rules, public interests, or the lawful rights and interests of third parties.'
    ),
    t(
      'You understand and independently bear legal responsibility arising from deployment, operation, and charging behavior.'
    ),
    t(
      'You understand this compliance reminder is only for risk notice and does not constitute legal advice, a compliance review conclusion, or a guarantee of the legality of your use of this system; you should consult professional legal or compliance advisors based on your actual business scenario.'
    ),
  ]

  function submit(values: PaymentFields) {
    if (save.isPending) return
    const endpoints = [
      ['PayAddress', false],
      ['CustomCallbackAddress', true],
    ] as const
    const normalized = { ...values }
    for (const [key, originOnly] of endpoints) {
      if (key === 'CustomCallbackAddress' && !values[key].trim()) {
        normalized[key] = ''
        continue
      }
      const address = paymentURL(values[key], originOnly)
      if (address === null) {
        form.setError(key, { message: t('Invalid URL') }, { shouldFocus: true })
        return
      }
      normalized[key] = address
    }
    if (!values.EpayId.trim()) {
      form.setError(
        'EpayId',
        { message: t('Merchant ID is required') },
        { shouldFocus: true }
      )
      return
    }
    if (!options.EpayId) {
      const secret =
        values.EpaySignType === 'RSA' ? 'EpayMerchantPrivateKey' : 'EpayKey'
      if (!values[secret].trim()) {
        form.setError(
          secret,
          { message: t('This field is required') },
          { shouldFocus: true }
        )
        return
      }
    }
    save.mutate(normalized)
  }

  function field(key: keyof PaymentFields, label: string, control: ReactNode) {
    const error = form.formState.errors[key]
    return (
      <div className='grid gap-2'>
        <label className='font-medium' htmlFor={fieldId + key}>
          {label}
        </label>
        {control}
        {error && (
          <p className='text-destructive' role='alert'>
            {error.message}
          </p>
        )}
      </div>
    )
  }

  return (
    <>
      <Panel className='flex flex-wrap items-center justify-between gap-3'>
        <h2>
          {confirmed
            ? t('Compliance confirmed')
            : t('Compliance confirmation required')}
        </h2>
        {!confirmed && (
          <Button variant='outline' onClick={() => setConfirmOpen(true)}>
            {t('Confirm compliance')}
          </Button>
        )}
        {compliance.isError && (
          <p className='text-destructive' role='alert'>
            {getServerErrorMessage(compliance.error)}
          </p>
        )}
      </Panel>
      <RiskAcknowledgementDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Confirm compliance terms')}
        description={t(
          'This confirmation unlocks payment, redemption code, subscription plan, and invitation reward features. Please read the statements carefully.'
        )}
        items={statements}
        checklist={[
          t(
            'I have read and understood the above compliance reminder, acknowledge the related legal risks, and confirm that I bear legal responsibility arising from deployment, operation, and charging behavior.'
          ),
        ]}
        confirmText={t('Confirm and enable')}
        isLoading={compliance.isPending}
        onConfirm={() => compliance.mutate()}
      />
      <CurrencySettings options={options} refresh={refreshPayment} />
      <Panel className='space-y-4'>
        <h2>
          {t('Epay Gateway')} · {t('Alipay')}
        </h2>
        <form
          className='grid gap-4'
          onSubmit={form.handleSubmit(submit)}
          autoComplete='off'
        >
          <fieldset
            className='grid min-w-0 gap-4 sm:grid-cols-2'
            disabled={save.isPending}
          >
            {field(
              'PayAddress',
              t('Epay endpoint'),
              <Input
                id={`${fieldId}PayAddress`}
                required
                placeholder='https://pay.example.com'
                {...form.register('PayAddress')}
              />
            )}
            {field(
              'EpayId',
              t('Epay merchant ID'),
              <Input
                id={`${fieldId}EpayId`}
                required
                {...form.register('EpayId')}
              />
            )}
            {field(
              'CustomCallbackAddress',
              t('Callback address'),
              <Input
                id={`${fieldId}CustomCallbackAddress`}
                placeholder={t(
                  'Optional callback override. Leave blank to use server address'
                )}
                {...form.register('CustomCallbackAddress')}
              />
            )}
            {field(
              'EpaySignType',
              t('Signature type'),
              <NativeSelect
                id={`${fieldId}EpaySignType`}
                {...form.register('EpaySignType')}
              >
                <NativeSelectOption value='MD5'>MD5</NativeSelectOption>
                <NativeSelectOption value='RSA'>RSA</NativeSelectOption>
              </NativeSelect>
            )}
            {signType === 'MD5' ? (
              field(
                'EpayKey',
                t('Epay secret key'),
                <Input
                  id={`${fieldId}EpayKey`}
                  type='password'
                  autoComplete='new-password'
                  placeholder={t('Leave blank to keep the existing key')}
                  {...form.register('EpayKey')}
                />
              )
            ) : (
              <>
                {field(
                  'EpayMerchantPrivateKey',
                  t('Epay merchant private key'),
                  <Textarea
                    id={`${fieldId}EpayMerchantPrivateKey`}
                    placeholder={t('Leave blank to keep the existing key')}
                    spellCheck={false}
                    {...form.register('EpayMerchantPrivateKey')}
                  />
                )}
                {field(
                  'EpayPlatformPublicKey',
                  t('Epay platform public key'),
                  <Textarea
                    id={`${fieldId}EpayPlatformPublicKey`}
                    required
                    spellCheck={false}
                    {...form.register('EpayPlatformPublicKey')}
                  />
                )}
              </>
            )}
          </fieldset>
          {callbackBase && (
            <p className='text-muted-foreground flex flex-wrap gap-x-2'>
              <span>{t('Callback URL')}</span>
              <code className='break-all'>
                {callbackBase}/api/user/epay/notify
              </code>
            </p>
          )}
          {save.isError && (
            <p className='text-destructive' role='alert'>
              {getServerErrorMessage(save.error)}
            </p>
          )}
          <div className='flex justify-end border-t pt-3'>
            <Button type='submit' disabled={save.isPending}>
              {save.isPending ? t('Saving...') : t('Save changes')}
            </Button>
          </div>
        </form>
      </Panel>
    </>
  )
}

function CurrencySettings({
  options,
  refresh,
}: {
  options: Record<string, string>
  refresh: () => Promise<void>
}) {
  const { t } = useTranslation()
  const id = useId()
  const modeKey = 'general_setting.quota_display_type'
  const savedMode = parseCurrencyDisplayType(options[modeKey])
  const savedRate = options.USDExchangeRate ?? ''
  const form = useForm({
    defaultValues: { mode: savedMode, rate: savedRate },
  })
  const save = useMutation({
    mutationFn: async (values: { mode: typeof savedMode; rate: string }) => {
      if (Number(values.rate) !== Number(savedRate)) {
        requireServerSuccess(
          await updateSystemOption({
            key: 'USDExchangeRate',
            value: values.rate,
          })
        )
      }
      if (values.mode !== savedMode) {
        requireServerSuccess(
          await updateSystemOption({ key: modeKey, value: values.mode })
        )
      }
      return values
    },
    onSuccess: (values) => {
      form.reset(values)
      toast.success(t('Saved successfully'))
    },
    onSettled: refresh,
    meta: { errorToast: false },
  })
  const rateError = form.formState.errors.rate?.message

  return (
    <Panel className='space-y-4'>
      <h2 id={id}>{t('Currency & Display')}</h2>
      <form
        aria-labelledby={id}
        className='grid gap-4'
        noValidate
        onSubmit={form.handleSubmit((values) => {
          if (!save.isPending) save.mutate(values)
        })}
      >
        <fieldset
          className='grid min-w-0 items-start gap-4 sm:grid-cols-2'
          disabled={save.isPending}
        >
          <div className='grid gap-2'>
            <label className='font-medium' htmlFor={`${id}-mode`}>
              {t('Balance currency')}
            </label>
            <NativeSelect
              className='w-full'
              id={`${id}-mode`}
              {...form.register('mode')}
            >
              <NativeSelectOption value='CNY'>
                {t('CNY')} (CNY)
              </NativeSelectOption>
              <NativeSelectOption value='USD'>{t('USD')}</NativeSelectOption>
              {savedMode === 'CUSTOM' && (
                <NativeSelectOption value='CUSTOM'>
                  {t('Custom Currency')}
                </NativeSelectOption>
              )}
              {savedMode === 'TOKENS' && (
                <NativeSelectOption value='TOKENS'>
                  {t('Tokens Only')}
                </NativeSelectOption>
              )}
            </NativeSelect>
          </div>
          <div className='grid gap-2'>
            <label className='font-medium' htmlFor={`${id}-rate`}>
              {t('CNY per USD')}
            </label>
            <Input
              id={`${id}-rate`}
              type='number'
              inputMode='decimal'
              step='any'
              aria-invalid={Boolean(rateError)}
              aria-describedby={rateError ? `${id}-error` : `${id}-hint`}
              {...form.register('rate', {
                validate: (value) => {
                  const rate = Number(value)
                  return (
                    (Number.isFinite(rate) && rate >= 0.0001) ||
                    t('Exchange rate must be greater than 0')
                  )
                },
              })}
            />
            {rateError && (
              <p id={`${id}-error`} className='text-destructive' role='alert'>
                {rateError}
              </p>
            )}
            <p id={`${id}-hint`} className='text-muted-foreground text-sm'>
              {t(
                'Enter the yuan equivalent of 1 USD for recharge credits and CNY balance display.'
              )}
            </p>
          </div>
        </fieldset>
        {save.isError && (
          <p className='text-destructive' role='alert'>
            {getServerErrorMessage(save.error)}
          </p>
        )}
        <div className='flex justify-end border-t pt-3'>
          <Button
            type='submit'
            disabled={!form.formState.isDirty || save.isPending}
          >
            {save.isPending ? t('Saving...') : t('Save')}
          </Button>
        </div>
      </form>
    </Panel>
  )
}

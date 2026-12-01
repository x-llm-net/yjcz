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
import { skipToken, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { DynamicPricingBreakdown } from '@/features/pricing/components/dynamic-pricing-breakdown'
import { ModelPriceCell } from '@/features/pricing/components/model-price-cell'
import { isDynamicPricingModel } from '@/features/pricing/lib/dynamic-price'
import {
  buildPreviewRows,
  createInitialLaneState,
} from '@/features/system-settings/models/model-pricing-core'
import {
  ModelPricingEditorPanel,
  type ModelPricingEditorPanelHandle,
  type ModelRatioData,
} from '@/features/system-settings/models/model-pricing-sheet'
import { handleServerError } from '@/lib/handle-server-error'
import { usePricingPreferencesStore } from '@/stores/pricing-preferences-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  previewModelPricingConversion,
  useCanEditModelPricing,
  useModelPricing,
  useSaveModelPricing,
  type ModelPricingEntry,
} from './api'
import {
  getSitePricingCurrency,
  isValidPricingCurrency,
  USD_PRICING_CURRENCY,
} from './currency'
import { modelPricingDisplay, pricingFromDraft, pricingRow } from './pricing'

export function ModelPricingPanel(props: {
  modelName: string
  compact?: boolean
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { t } = useTranslation()
  const currencyConfig = useSystemConfigStore((state) => state.config.currency)
  const currencyPreference = usePricingPreferencesStore(
    (state) => state.currency
  )
  const canEdit = useCanEditModelPricing()
  const query = useModelPricing([props.modelName], Boolean(props.modelName))
  const save = useSaveModelPricing()
  const [entry, setEntry] = useState<ModelPricingEntry | null>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [manualPricingVersion, setManualPricingVersion] = useState<string>()
  const editor = useRef<ModelPricingEditorPanelHandle>(null)
  const legacyEntry =
    props.compact &&
    entry &&
    entry.effective['billing_setting.billing_mode'] !== 'tiered_expr' &&
    (entry.effective.ModelPrice !== undefined ||
      entry.effective.ModelRatio !== undefined ||
      entry.configured.ModelPrice !== undefined ||
      entry.configured.ModelRatio !== undefined)
      ? entry
      : null
  const conversion = useQuery({
    queryKey: [
      'model-pricing-edit-draft',
      legacyEntry?.model_name,
      legacyEntry?.version,
    ],
    queryFn:
      canEdit && legacyEntry
        ? async () => {
            const draft = await previewModelPricingConversion({
              model_name: legacyEntry.model_name,
              pricing: legacyEntry.configured,
            })
            if (!draft?.expression?.trim() && !draft?.unsupported_reason) {
              throw new Error(t('Failed to prepare pricing conversion'))
            }
            return draft
          }
        : skipToken,
    // Keep the draft tied to the loaded price version while the form is open.
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    meta: { errorToast: false },
  })
  const convertedExpression = legacyEntry
    ? conversion.data?.expression
    : undefined
  const editData = useMemo((): ModelRatioData | null => {
    if (!entry) return null
    const values = { ...entry.configured }
    if (entry.effective['billing_setting.billing_mode'] === 'tiered_expr') {
      values['billing_setting.billing_mode'] = 'tiered_expr'
      values['billing_setting.billing_expr'] =
        entry.effective['billing_setting.billing_expr']
    } else if (props.compact) {
      values['billing_setting.billing_mode'] = 'tiered_expr'
      values['billing_setting.billing_expr'] = convertedExpression
    }
    return pricingRow(entry.model_name, values)
  }, [entry, props.compact, convertedExpression])

  useEffect(() => {
    const loaded = query.data?.entries.find(
      (item) => item.model_name === props.modelName
    )
    if (loaded && (!entry || entry.model_name !== props.modelName)) {
      setEntry(loaded)
    }
  }, [query.data, entry, props.modelName])

  const persist = async (reset = false) => {
    if (!entry) return
    try {
      const draft = reset ? null : await editor.current?.commitDraft()
      if (!reset && !draft) return
      await save.mutateAsync([
        {
          model_name: entry.model_name,
          expected_version: entry.version,
          pricing: draft ? pricingFromDraft(draft) : {},
          reset,
        },
      ])
      const refreshed = await query.refetch()
      setEntry(
        refreshed.data?.entries.find(
          (item) => item.model_name === props.modelName
        ) ?? null
      )
      setResetOpen(false)
      toast.success(t('Model pricing saved'))
    } catch (error) {
      handleServerError(error)
    }
  }

  if (!canEdit) {
    return (
      <div className='text-muted-foreground p-6 text-sm'>
        {t('Model pricing is managed by a super administrator.')}
      </div>
    )
  }
  if (query.isError) {
    return (
      <ErrorState
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    )
  }
  if (!editData || !entry) return <LoadingState />
  const effectivePricing = modelPricingDisplay(entry)
  if (legacyEntry && conversion.isError) {
    return (
      <ErrorState
        title={t('Failed to load model pricing')}
        description={conversion.error.message}
        className='min-h-0 px-4 py-6'
        onRetry={() => void conversion.refetch()}
      />
    )
  }
  if (legacyEntry && conversion.isPending) return <LoadingState />
  if (
    legacyEntry &&
    conversion.data?.unsupported_reason &&
    manualPricingVersion !== entry.version
  ) {
    return (
      <div className='space-y-4 px-4 pb-3'>
        <ModelPriceCell
          model={effectivePricing}
          options={{ tokenUnit: 'M' }}
          showExpression={false}
        />
        <p role='status' className='text-muted-foreground text-sm'>
          {t(conversion.data.unsupported_reason)}
        </p>
        <Button onClick={() => setManualPricingVersion(entry.version)}>
          {t('Enter prices manually')}
        </Button>
      </div>
    )
  }
  const siteCurrency = getSitePricingCurrency(currencyConfig)
  const currency =
    currencyPreference === 'site' && isValidPricingCurrency(siteCurrency)
      ? siteCurrency
      : USD_PRICING_CURRENCY
  const current = pricingRow(entry.model_name, entry.effective)
  const currentLanes = createInitialLaneState(current)
  const details = buildPreviewRows(
    current,
    current.billingMode ?? 'per-token',
    '',
    '',
    currentLanes.promptPrice,
    currentLanes.prices,
    currentLanes.enabled,
    t,
    currency,
    entry.cache_write_mode,
    entry.billing_details
  ).filter(
    (row) =>
      row.key !== 'inputPrice' &&
      row.key !== 'completion' &&
      row.key !== 'price' &&
      row.value !== t('Empty')
  )

  return (
    <div className='flex min-h-0 min-w-0 flex-1 flex-col gap-3'>
      <ModelPricingEditorPanel
        embedded
        compact={props.compact}
        ref={editor}
        editData={editData}
        usageSchema={entry.usage_schema}
        pluginVariants={entry.plugin_variants}
        onDirtyChange={props.onDirtyChange}
        onSave={() => persist()}
        isSaving={save.isPending}
        className='rounded-none border-0'
        scrollHeader={
          !props.compact || save.isError || convertedExpression ? (
            <>
              {!props.compact && (
                <>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='min-w-0 flex-1 break-words'>
                      <p className='text-muted-foreground text-xs'>
                        {Object.keys(entry.configured).length
                          ? t('Stored configuration with effective defaults')
                          : t('Using built-in or default pricing')}
                      </p>
                    </div>
                    <Button
                      variant='outline'
                      size='sm'
                      onClick={() => setResetOpen(true)}
                      disabled={save.isPending}
                    >
                      {t('Restore default pricing')}
                    </Button>
                  </div>
                  <section
                    aria-label={t('Current Billing')}
                    className='space-y-3 border-b pb-3'
                  >
                    <h3 className='text-muted-foreground text-xs'>
                      {!effectivePricing.billing_usage_schema &&
                      entry.plugin_variants?.length ? (
                        <>{t('Default price')} · </>
                      ) : null}
                      {t('Current Billing')}
                    </h3>
                    <div className='max-w-xs'>
                      <ModelPriceCell
                        model={effectivePricing}
                        options={{ tokenUnit: 'M' }}
                        showExpression={false}
                      />
                    </div>
                    {isDynamicPricingModel(effectivePricing) ? (
                      <DynamicPricingBreakdown
                        modelName={effectivePricing.model_name}
                        compact
                        billingExpr={effectivePricing.billing_expr}
                        usageSchema={effectivePricing.billing_usage_schema}
                      />
                    ) : (
                      effectivePricing.quota_type === 0 &&
                      Number.isFinite(effectivePricing.model_ratio) && (
                        <dl className='grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3'>
                          {details.map((row) => (
                            <div key={row.key}>
                              <dt className='text-muted-foreground'>
                                {row.label}
                              </dt>
                              <dd className='mt-1 font-mono tabular-nums'>
                                {row.value}
                                {row.unit !== 'none' && ' / 1M'}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )
                    )}
                  </section>
                </>
              )}
              {convertedExpression && (
                <p className='text-muted-foreground text-xs leading-relaxed'>
                  {t(
                    'Saving applies the new pricing format. Individual charges may round differently.'
                  )}
                </p>
              )}
              {save.isError && (
                <div>
                  <p role='alert' className='text-destructive mb-2 text-sm'>
                    {save.error?.message}
                  </p>
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={async () => {
                      const refreshed = await query.refetch()
                      const loaded = refreshed.data?.entries.find(
                        (item) => item.model_name === props.modelName
                      )
                      if (loaded) {
                        setEntry(loaded)
                        save.reset()
                      }
                    }}
                  >
                    {t('Reload pricing')}
                  </Button>
                </div>
              )}
            </>
          ) : undefined
        }
      />
      {!props.compact && (
        <ConfirmDialog
          open={resetOpen}
          onOpenChange={setResetOpen}
          title={t('Restore default pricing')}
          desc={t(
            'Remove this model’s custom pricing and use the built-in defaults. A model without a default may become unpriced.'
          )}
          confirmText={t('Restore defaults')}
          isLoading={save.isPending}
          handleConfirm={() => void persist(true)}
        />
      )}
    </div>
  )
}

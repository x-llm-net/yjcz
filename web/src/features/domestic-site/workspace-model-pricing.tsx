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

import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { getChannels } from '@/features/channels/api'
import { channelsQueryKeys } from '@/features/channels/lib/channel-actions'
import { parseModelsString } from '@/features/channels/lib/model-mapping-validation'
import { getModelPricing } from '@/features/model-pricing/api'
import { ModelPricingPanel } from '@/features/model-pricing/model-pricing-panel'
import { modelPricingDisplay } from '@/features/model-pricing/pricing'
import { ModelPriceCell } from '@/features/pricing/components/model-price-cell'
import { UpstreamRatioSync } from '@/features/system-settings/models/upstream-ratio-sync'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { DataTable, PageTitle, SearchBox } from './console-ui'

const CHANNEL_PAGE_SIZE = 100
// Keep the model-name query string short even when channels list long aliases.
const PRICE_BATCH_SIZE = 20

export default function DomesticModelPricing(props: {
  userId: number
  modelName?: string
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [keyword, setKeyword] = useState('')
  const [syncOpen, setSyncOpen] = useState(false)
  const models = useQuery({
    queryKey: channelsQueryKeys.list({ portalPriceModels: props.userId }),
    queryFn: async () => {
      const first = requireServerSuccess(
        await getChannels({ p: 1, page_size: CHANNEL_PAGE_SIZE })
      ).data
      if (!first) return []
      const pages = Math.ceil(first.total / CHANNEL_PAGE_SIZE)
      const remaining = await Promise.all(
        Array.from({ length: Math.max(0, pages - 1) }, async (_, index) => {
          const result = await getChannels({
            p: index + 2,
            page_size: CHANNEL_PAGE_SIZE,
          })
          return requireServerSuccess(result).data?.items ?? []
        })
      )
      const channels = [...first.items, ...remaining.flat()]
      return [
        ...new Set(
          channels.flatMap((channel) => parseModelsString(channel.models))
        ),
      ].sort()
    },
  })
  const names = models.data ?? []
  const prices = useQuery({
    queryKey: ['model-pricing-config', { portalUser: props.userId, names }],
    enabled: names.length > 0,
    queryFn: async () => {
      const snapshots = await Promise.all(
        Array.from(
          { length: Math.ceil(names.length / PRICE_BATCH_SIZE) },
          (_, index) => {
            const start = index * PRICE_BATCH_SIZE
            return getModelPricing(names.slice(start, start + PRICE_BATCH_SIZE))
          }
        )
      )
      return new Map(
        snapshots.flatMap((snapshot) =>
          snapshot.entries.map((entry) => [entry.model_name, entry] as const)
        )
      )
    },
  })
  const failure = models.error ?? prices.error
  const ready = models.isSuccess && (names.length === 0 || prices.isSuccess)
  const term = keyword.trim().toLowerCase()

  function selectModel(model?: string) {
    void navigate({
      to: '/portal/$',
      params: { _splat: 'account/model-pricing' },
      search: model ? { model } : {},
      replace: !model,
    })
  }

  let content = <LoadingState />
  if (failure) {
    content = (
      <ErrorState
        description={getServerErrorMessage(failure)}
        onRetry={() => {
          if (models.isError) void models.refetch()
          if (prices.isError) void prices.refetch()
        }}
      />
    )
  } else if (ready) {
    content = (
      <DataTable
        headers={[t('Model name'), t('Price'), t('Actions')]}
        empty={t('No models found')}
        paginationScope={term}
        toolbar={
          <SearchBox
            value={keyword}
            onChange={setKeyword}
            placeholder={t('Search models')}
          />
        }
        rows={names
          .filter((name) => name.toLowerCase().includes(term))
          .map((name) => {
            const entry = prices.data?.get(name)
            return {
              id: name,
              cells: [
                <span
                  key='name'
                  className='font-medium break-all whitespace-normal'
                >
                  {name}
                </span>,
                entry ? (
                  <ModelPriceCell
                    key='price'
                    model={modelPricingDisplay(entry)}
                    options={{ tokenUnit: 'M' }}
                    showExpression={false}
                  />
                ) : (
                  t('Unset price')
                ),
                <Button
                  key='edit'
                  variant='outline'
                  size='sm'
                  onClick={() => selectModel(name)}
                >
                  {t('Edit')}
                </Button>,
              ],
            }
          })}
      />
    )
  }

  return (
    <div className='dc [&_td:last-child]:w-px [&_td:last-child]:text-end [&_th:last-child]:text-end'>
      <PageTitle title={t('Model Pricing')}>
        <Button variant='outline' onClick={() => setSyncOpen(true)}>
          <RefreshCw aria-hidden='true' />
          {t('Upstream price sync')}
        </Button>
      </PageTitle>
      {content}
      {props.modelName && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) selectModel()
          }}
          title={props.modelName}
          contentClassName='domestic-pricing-dialog sm:max-w-2xl'
          titleClassName='break-all'
          bodyClassName='flex max-h-[min(72dvh,520px)] flex-col'
        >
          <ModelPricingPanel
            key={props.modelName}
            modelName={props.modelName}
            compact
          />
        </Dialog>
      )}
      {syncOpen && (
        <Dialog
          open
          onOpenChange={setSyncOpen}
          title={t('Sync model pricing')}
          description={t('Compare prices and choose a source for each model.')}
          contentClassName='domestic-pricing-dialog sm:max-w-6xl'
          contentHeight='min(72dvh, 720px)'
          bodyClassName='h-full'
        >
          <UpstreamRatioSync />
        </Dialog>
      )}
    </div>
  )
}

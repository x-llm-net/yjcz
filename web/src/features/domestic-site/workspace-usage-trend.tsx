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
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts'

import { Button } from '@/components/ui/button'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { toIntlLocale } from '@/i18n/languages'
import { formatLogQuota } from '@/lib/format'

import { Panel } from './console-ui'

export type DailyUsage = {
  date: string
  charged_quota: number
  refunded_quota: number
  net_quota: number
}

export function WorkspaceUsageTrend(props: {
  rows: DailyUsage[]
  onViewDate: (date: string) => void
  title?: string
  compact?: boolean
}) {
  const { t, i18n } = useTranslation()
  const [selectedDate, setSelectedDate] = useState('')
  const selected =
    props.rows.find((row) => row.date === selectedDate) ??
    props.rows.reduce<DailyUsage | undefined>(
      (latest, row) => (row.charged_quota || row.refunded_quota ? row : latest),
      undefined
    ) ??
    props.rows.at(-1)
  if (!selected) return null

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const dayFormat = new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
  })
  const formatDate = (date: string) =>
    dayFormat.format(Date.parse(`${date}T00:00:00+08:00`))
  const netLabel = t('Net charges')

  return (
    <Panel
      className={
        props.compact
          ? 'dc-usage-trend dc-usage-trend-compact'
          : 'dc-usage-trend'
      }
    >
      <div className='dc-usage-trend-header mb-3 flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-sm font-semibold'>
          {props.title ?? t('Daily cost trend')}
        </h2>
        <span className='text-muted-foreground flex items-center gap-1.5 text-xs'>
          <span
            aria-hidden='true'
            className='size-2 rounded-sm bg-(--dc-accent)'
          />
          {netLabel}
        </span>
      </div>
      <ChartContainer
        className='dc-usage-trend-chart h-36 w-full'
        config={{ net_quota: { label: netLabel, color: 'var(--dc-accent)' } }}
      >
        <BarChart data={props.rows} margin={{ right: 8 }} accessibilityLayer>
          <CartesianGrid vertical={false} strokeDasharray='3 4' />
          <XAxis
            dataKey='date'
            tickFormatter={formatDate}
            tickLine={false}
            minTickGap={18}
          />
          <YAxis
            allowDecimals={false}
            domain={['auto', 'auto']}
            tickLine={false}
            tickFormatter={formatLogQuota}
            width='auto'
          />
          <ReferenceLine y={0} ifOverflow='extendDomain' />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(date) => formatDate(String(date))}
                formatter={(quota) => (
                  <span>
                    {netLabel} {formatLogQuota(Number(quota))}
                  </span>
                )}
              />
            }
          />
          <Bar
            dataKey='net_quota'
            name={netLabel}
            fill='var(--color-net_quota)'
            maxBarSize={28}
            isAnimationActive={false}
            className='cursor-pointer'
            onClick={(_, index) => {
              const date = props.rows[index]?.date
              if (!date) return
              if (props.compact) props.onViewDate(date)
              else setSelectedDate(date)
            }}
          />
        </BarChart>
      </ChartContainer>
      <div className='dc-usage-trend-footer mt-3 flex flex-wrap items-center gap-x-5 gap-y-2'>
        <label className='flex items-center gap-2 text-sm'>
          {t('Date')}
          <NativeSelect
            className='[&>select]:pr-8!'
            value={selected.date}
            onChange={(event) => setSelectedDate(event.target.value)}
          >
            {props.rows.map((row) => (
              <NativeSelectOption key={row.date} value={row.date}>
                {row.date}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <dl className='flex flex-wrap gap-x-4 gap-y-1 text-sm'>
          <div className='flex items-baseline gap-1.5'>
            <dt className='text-muted-foreground'>{t('Charges')}</dt>
            <dd className='font-medium'>
              {formatLogQuota(selected.charged_quota)}
            </dd>
          </div>
          <div className='flex items-baseline gap-1.5'>
            <dt className='text-muted-foreground'>{t('Refunds')}</dt>
            <dd className='font-medium'>
              {formatLogQuota(selected.refunded_quota)}
            </dd>
          </div>
          <div className='flex items-baseline gap-1.5'>
            <dt className='text-muted-foreground'>{netLabel}</dt>
            <dd className='font-medium'>
              {formatLogQuota(selected.net_quota)}
            </dd>
          </div>
        </dl>
        {props.rows.length > 1 && (
          <Button
            size='sm'
            variant='outline'
            onClick={() => props.onViewDate(selected.date)}
          >
            {t('View details')}
          </Button>
        )}
      </div>
    </Panel>
  )
}

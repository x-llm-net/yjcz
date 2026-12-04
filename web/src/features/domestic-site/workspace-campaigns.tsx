import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { defaultStringifySearch } from '@tanstack/react-router'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { money } from './console-data'
import { ConsoleDialog, FormActions, PageTitle } from './console-ui'
import {
  modelPromotionSchema,
  promotionAudienceLabel,
  type ModelPromotionAudience,
  type PromotionFields,
} from './lib/model-promotion-schema'
import { usePublicModels } from './public-models'

import './console-pages.css'

type Campaign = {
  id: number
  title: string
  code: string
  amount_fen: number
  starts_at: number
  ends_at: number
  enabled: boolean
  issued_count: number
  issued_amount_fen: number
}

type Grant = {
  id: number
  account_id: number
  user_id: number
  code: string
  amount_fen: number
  created_at: number
}

type Page<T> = { items: T[]; page: number; page_size: number; total: number }
type Result<T> = { success: boolean; data?: T; message?: string }
type CampaignInput = Pick<
  Campaign,
  'title' | 'code' | 'amount_fen' | 'starts_at' | 'ends_at'
>
type Fields = {
  title: string
  code: string
  credit: string
  start: string
  end: string
}
const campaignsUrl = '/api/domestic/admin/campaigns'
const promotionsUrl = `${campaignsUrl}/model-promotions`

type ModelPromotion = Pick<
  Campaign,
  'id' | 'title' | 'starts_at' | 'ends_at' | 'enabled'
> & {
  description: string
  model_names: string[]
  basis_points: number
  audience: ModelPromotionAudience
}
type ModelPromotionInput = Omit<ModelPromotion, 'id' | 'enabled'>

function beijingDateTime(seconds: number) {
  return new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 16)
}

function useCampaignClock(
  items: Pick<Campaign, 'starts_at' | 'ends_at'>[] | undefined,
  updatedAt: number
) {
  const [lastTick, setLastTick] = useState(() => Date.now())
  const now = Math.max(lastTick, updatedAt) / 1000
  useEffect(() => {
    const boundaries = items?.flatMap((campaign) => [
      campaign.starts_at,
      campaign.ends_at,
    ])
    const next = Math.min(
      ...(boundaries ?? []).filter((boundary) => boundary > now)
    )
    if (!Number.isFinite(next)) return
    const updateTime = () => setLastTick(Date.now())
    const delay = Math.min(Math.max(0, next * 1000 - Date.now()), 2 ** 31 - 1)
    const timer = window.setTimeout(updateTime, delay)
    document.addEventListener('visibilitychange', updateTime)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', updateTime)
    }
  }, [items, now])
  return now
}

function useCampaignPage<T>(
  userId: number,
  url: string,
  page: number,
  size: number,
  campaignId?: number
) {
  return useQuery({
    queryKey: ['domestic-campaign-admin', userId, url, page, size, campaignId],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      const { data } = await api.get<Result<Page<T>>>(url, {
        params: { page, page_size: size, campaign_id: campaignId },
        skipErrorHandler: true,
        signal,
      })
      const result = requireServerSuccess(data).data
      if (!result || !Array.isArray(result.items) || !(result.page_size > 0)) {
        throw new Error('Invalid response')
      }
      return result
    },
  })
}

type PageControls = { page: number; size: number }
function CampaignTable<T extends { id: number }>(props: {
  label: string
  columns: string[]
  rows: Page<T>
  cells: (item: T) => ReactNode[]
  empty: string
  setPage: (next: PageControls) => void
}) {
  const { t } = useTranslation()
  const { items, total, page, page_size: size } = props.rows
  const last = Math.max(1, Math.ceil(total / size))
  return (
    <div className='dc-tablebox'>
      <Table aria-label={props.label}>
        <TableHeader>
          <TableRow>
            {props.columns.map((column) => (
              <TableHead key={column}>{column}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((row) => (
            <TableRow key={row.id}>
              {props.cells(row).map((value, i) => (
                <TableCell key={props.columns[i]}>{value}</TableCell>
              ))}
            </TableRow>
          ))}
          {!items.length && (
            <TableRow>
              <TableCell className='dc-empty' colSpan={props.columns.length}>
                {props.empty}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      <nav className='dc-pagination' aria-label={props.label}>
        <label>
          {t('Per page')}{' '}
          <select
            value={size}
            onChange={(event) =>
              props.setPage({ page: 1, size: Number(event.target.value) })
            }
          >
            {[10, 20, 50].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <span>{t('{{count}} records', { count: total })}</span>
        <div className='dc-page-actions'>
          <button
            type='button'
            aria-label={t('Previous page')}
            disabled={page <= 1}
            onClick={() => props.setPage({ page: page - 1, size })}
          >
            <ChevronLeft size={15} />
          </button>
          <b>
            {page} / {last}
          </b>
          <button
            type='button'
            aria-label={t('Next page')}
            disabled={page >= last}
            onClick={() => props.setPage({ page: page + 1, size })}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </nav>
    </div>
  )
}

export function DomesticCampaigns() {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  if (user?.role !== ROLE.SUPER_ADMIN) {
    return <p role='alert'>{t('Super administrator access required')}</p>
  }
  return (
    <Tabs key={user.id} defaultValue='signup'>
      <TabsList aria-label={t('Campaign management')} className='mb-3'>
        <TabsTrigger value='signup'>{t('Registration activities')}</TabsTrigger>
        <TabsTrigger value='model-discount'>
          {t('Model discount activities')}
        </TabsTrigger>
      </TabsList>
      <TabsContent value='signup'>
        <CampaignWorkspace userId={user.id} />
      </TabsContent>
      <TabsContent value='model-discount'>
        <ModelPromotionWorkspace userId={user.id} />
      </TabsContent>
    </Tabs>
  )
}

function CampaignWorkspace({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [campaignPage, setCampaignPage] = useState({ page: 1, size: 20 })
  const [grantPage, setGrantPage] = useState({ page: 1, size: 20 })
  const [selected, setSelected] = useState<Pick<Campaign, 'id' | 'code'>>()
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<Fields>()
  const campaigns = useCampaignPage<Campaign>(
    userId,
    campaignsUrl,
    campaignPage.page,
    campaignPage.size
  )
  const now = useCampaignClock(campaigns.data?.items, campaigns.dataUpdatedAt)
  const grants = useCampaignPage<Grant>(
    userId,
    `${campaignsUrl}/grants`,
    grantPage.page,
    grantPage.size,
    selected?.id
  )
  const refreshCampaigns = () =>
    client.invalidateQueries({
      queryKey: ['domestic-campaign-admin', userId, campaignsUrl],
    })
  const create = useMutation({
    retry: false,
    mutationFn: async (fields: CampaignInput) => {
      const { data } = await api.post<Result<Campaign>>(campaignsUrl, fields, {
        skipErrorHandler: true,
      })
      requireServerSuccess(data)
    },
    onSuccess: async () => {
      setOpen(false)
      setNotice(t('Activity created.'))
      setCampaignPage((old) => ({ ...old, page: 1 }))
      await refreshCampaigns()
    },
  })
  const toggle = useMutation({
    retry: false,
    mutationFn: async (campaign: Campaign) => {
      const { data } = await api.patch<Result<unknown>>(
        `${campaignsUrl}/${campaign.id}`,
        { enabled: !campaign.enabled },
        { skipErrorHandler: true }
      )
      requireServerSuccess(data)
    },
    onSuccess: refreshCampaigns,
  })
  const submit = handleSubmit((fields) => {
    const title = fields.title.trim()
    if (!title) {
      setError('title', { message: t('Enter an activity name.') })
      return
    }
    const code = fields.code.trim()
    if (!/^[A-Za-z0-9]{4}$/.test(code)) {
      setError('code', {
        message: t('Use a unique four-character alphanumeric code.'),
      })
      return
    }
    const credit = fields.credit.trim()
    const [yuan, fraction = ''] = credit.split('.')
    const amount = Number(yuan + fraction.padEnd(2, '0'))
    if (
      !/^\d+(\.\d{1,2})?$/.test(credit) ||
      !Number.isSafeInteger(amount) ||
      amount <= 0
    ) {
      setError('credit', {
        message: t('Enter a positive amount with up to two decimals.'),
      })
      return
    }
    const starts = Date.parse(`${fields.start}+08:00`) / 1000
    const ends = Date.parse(`${fields.end}+08:00`) / 1000
    if (
      !Number.isInteger(starts) ||
      !Number.isInteger(ends) ||
      starts <= 0 ||
      ends <= starts
    ) {
      setError('end', { message: t('End time must be after start time.') })
      return
    }
    if (ends <= Date.now() / 1000) {
      setError('end', { message: t('Invalid campaign settings') })
      return
    }
    create.mutate({
      title,
      code: code.toUpperCase(),
      amount_fen: amount,
      starts_at: starts,
      ends_at: ends,
    })
  })
  function filterGrants(campaign?: Pick<Campaign, 'id' | 'code'>) {
    setSelected(campaign)
    setGrantPage((old) => ({ ...old, page: 1 }))
  }
  return (
    <main className='dc'>
      <PageTitle
        title={t('Registration activities')}
        description={t(
          'Configure public signup codes and track issued credit.'
        )}
      >
        <Button
          className='dc-primary'
          onClick={() => {
            create.reset()
            setNotice('')
            const start = Date.now() / 1000
            reset({
              title: '',
              code: '',
              credit: '',
              start: beijingDateTime(start),
              end: beijingDateTime(start + 7 * 86400),
            })
            setOpen(true)
          }}
        >
          <Plus />
          {t('Create activity')}
        </Button>
      </PageTitle>
      {notice && <p role='status'>{notice}</p>}
      {toggle.error && (
        <p role='alert'>{getServerErrorMessage(toggle.error)}</p>
      )}
      {campaigns.isPending && <p role='status'>{t('Loading…')}</p>}
      {campaigns.isError && (
        <p role='alert'>
          {getServerErrorMessage(campaigns.error)}{' '}
          <Button
            variant='outline'
            size='sm'
            onClick={() => void campaigns.refetch()}
          >
            {t('Retry')}
          </Button>
        </p>
      )}
      {campaigns.data && (
        <CampaignTable
          label={t('Registration activities')}
          rows={campaigns.data}
          setPage={setCampaignPage}
          empty={t('No activities')}
          columns={[
            t('Activity'),
            t('Code'),
            t('Award per account'),
            t('Period (Beijing time)'),
            t('Status'),
            t('Awards issued'),
            t('Total awarded'),
            t('Actions'),
          ]}
          cells={(c) => {
            const ended = now >= c.ends_at
            const signupUrl = new URL('/sign-up', window.location.origin)
            signupUrl.search = defaultStringifySearch({ campaign: c.code })
            let status = t('Active')
            if (ended) status = t('Ended')
            else if (!c.enabled) status = t('Paused')
            else if (now < c.starts_at) status = t('Upcoming')
            return [
              c.title,
              <div key='code' className='flex items-center gap-2'>
                <code>{c.code}</code>
                <CopyButton
                  value={signupUrl.toString()}
                  variant='outline'
                  size='sm'
                  aria-label={t('Copy registration link')}
                >
                  {t('Copy registration link')}
                </CopyButton>
              </div>,
              money(c.amount_fen),
              <span key='period' className='dc-period'>
                {beijingDateTime(c.starts_at).replace('T', ' ')}
                <br />
                {beijingDateTime(c.ends_at).replace('T', ' ')}
              </span>,
              status,
              c.issued_count,
              money(c.issued_amount_fen),
              <div key='actions' className='dc-actions'>
                {!ended && (
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={toggle.isPending}
                    onClick={() => {
                      setNotice('')
                      toggle.mutate(c)
                    }}
                  >
                    {c.enabled ? t('Pause') : t('Resume')}
                  </Button>
                )}
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => filterGrants(c)}
                >
                  {t('Award ledger')}
                </Button>
              </div>,
            ]
          }}
        />
      )}
      <div className='dc-toolbar'>
        <h2>
          {t('Award ledger')}
          {selected && (
            <>
              {' '}
              · <code>{selected.code}</code>
            </>
          )}
        </h2>
        {selected && (
          <Button size='sm' variant='outline' onClick={() => filterGrants()}>
            {t('All activities', { defaultValue: '全部活动' })}
          </Button>
        )}
      </div>
      {grants.isPending && <p role='status'>{t('Loading…')}</p>}
      {grants.isError && (
        <p role='alert'>
          {getServerErrorMessage(grants.error)}{' '}
          <Button
            variant='outline'
            size='sm'
            onClick={() => void grants.refetch()}
          >
            {t('Retry')}
          </Button>
        </p>
      )}
      {grants.data && (
        <CampaignTable
          label={t('Award ledger')}
          rows={grants.data}
          setPage={setGrantPage}
          empty={t('No awards issued yet')}
          columns={[
            t('Granted at (Beijing time)', {
              defaultValue: '发放时间（北京时间）',
            }),
            t('Code'),
            t('Account ID'),
            t('User ID'),
            t('Amount'),
          ]}
          cells={(g) => [
            beijingDateTime(g.created_at).replace('T', ' '),
            <code key='code'>{g.code}</code>,
            g.account_id,
            g.user_id,
            money(g.amount_fen),
          ]}
        />
      )}
      <ConsoleDialog
        title={t('Create activity')}
        open={open}
        close={() => {
          if (!create.isPending) setOpen(false)
        }}
      >
        <form onSubmit={submit}>
          <label>
            {t('Activity name')}
            <Input required maxLength={100} {...register('title')} />
            {errors.title && <em role='alert'>{errors.title.message}</em>}
          </label>
          <label>
            {t('Public invitation code')}
            <Input
              required
              maxLength={4}
              autoCapitalize='characters'
              autoComplete='off'
              {...register('code')}
            />
            {errors.code && <em role='alert'>{errors.code.message}</em>}
          </label>
          <label>
            {t('Award per account (CNY)')}
            <Input required inputMode='decimal' {...register('credit')} />
            {errors.credit && <em role='alert'>{errors.credit.message}</em>}
          </label>
          <label>
            {t('Starts at (Beijing time)')}
            <Input required type='datetime-local' {...register('start')} />
          </label>
          <label>
            {t('Ends at (Beijing time)')}
            <Input required type='datetime-local' {...register('end')} />
            {errors.end && <em role='alert'>{errors.end.message}</em>}
          </label>
          {create.error && (
            <p role='alert'>{getServerErrorMessage(create.error)}</p>
          )}
          <FormActions
            close={() => setOpen(false)}
            pending={create.isPending}
            save={t('Create')}
          />
        </form>
      </ConsoleDialog>
    </main>
  )
}

function ModelPromotionWorkspace({ userId }: { userId: number }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [page, setPage] = useState({ page: 1, size: 20 })
  const [edit, setEdit] = useState<ModelPromotion | 'new'>()
  const campaigns = useCampaignPage<ModelPromotion>(
    userId,
    promotionsUrl,
    page.page,
    page.size
  )
  const now = useCampaignClock(campaigns.data?.items, campaigns.dataUpdatedAt)
  const percent = new Intl.NumberFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    {
      style: 'percent',
      maximumFractionDigits: 2,
    }
  )

  async function refresh() {
    await Promise.all([
      client.invalidateQueries({
        queryKey: ['domestic-campaign-admin', userId, promotionsUrl],
      }),
      client.invalidateQueries({ queryKey: ['domestic-public-catalog'] }),
      client.invalidateQueries({
        queryKey: ['domestic-account-model-discount'],
      }),
    ])
  }

  const save = useMutation({
    mutationFn: async (fields: ModelPromotionInput) => {
      const requestOptions = { skipErrorHandler: true }
      const response =
        edit && edit !== 'new'
          ? await api.put<Result<null>>(
              `${promotionsUrl}/${edit.id}`,
              fields,
              requestOptions
            )
          : await api.post<Result<null>>(promotionsUrl, fields, requestOptions)
      requireServerSuccess(response.data)
    },
    onSuccess: async () => {
      if (edit === 'new') setPage((current) => ({ ...current, page: 1 }))
      setEdit(undefined)
      await refresh()
    },
  })
  const toggle = useMutation({
    mutationFn: async (campaign: ModelPromotion) => {
      const { data } = await api.patch<Result<null>>(
        `${promotionsUrl}/${campaign.id}`,
        { enabled: !campaign.enabled },
        { skipErrorHandler: true }
      )
      requireServerSuccess(data)
    },
    onSuccess: refresh,
  })

  return (
    <main className='dc'>
      <PageTitle title={t('Model discount activities')}>
        <Button
          className='dc-primary'
          onClick={() => {
            save.reset()
            setEdit('new')
          }}
        >
          <Plus aria-hidden='true' />
          {t('Create activity')}
        </Button>
      </PageTitle>
      {campaigns.isPending && <p role='status'>{t('Loading…')}</p>}
      {campaigns.isError && (
        <p role='alert'>
          {getServerErrorMessage(campaigns.error)}{' '}
          <Button
            size='sm'
            variant='outline'
            onClick={() => void campaigns.refetch()}
          >
            {t('Retry')}
          </Button>
        </p>
      )}
      {toggle.error && (
        <p role='alert'>{getServerErrorMessage(toggle.error)}</p>
      )}
      {campaigns.data && (
        <CampaignTable
          label={t('Model discount activities')}
          columns={[
            t('Activity'),
            t('Models'),
            t('Eligible accounts'),
            t('Percent of list price'),
            t('Period (Beijing time)'),
            t('Status'),
            t('Actions'),
          ]}
          rows={campaigns.data}
          empty={t('No activities')}
          setPage={setPage}
          cells={(campaign) => {
            const ended = campaign.ends_at <= now
            let status = t('Active')
            if (ended) status = t('Ended')
            else if (!campaign.enabled) status = t('Paused')
            else if (campaign.starts_at > now) status = t('Upcoming')
            return [
              campaign.title,
              <span
                key='models'
                className='block max-w-52 [overflow-wrap:anywhere] whitespace-normal'
              >
                {campaign.model_names.join(', ')}
              </span>,
              promotionAudienceLabel(campaign.audience, t),
              percent.format(campaign.basis_points / 10000),
              <span key='period' className='dc-period'>
                {beijingDateTime(campaign.starts_at).replace('T', ' ')}
                <br />
                {beijingDateTime(campaign.ends_at).replace('T', ' ')}
              </span>,
              status,
              <div key='actions' className='dc-actions'>
                {!ended && (
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(campaign)}
                  >
                    {campaign.enabled ? t('Pause') : t('Enable')}
                  </Button>
                )}
                {!ended && (
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => {
                      save.reset()
                      setEdit(campaign)
                    }}
                  >
                    {t('Edit')}
                  </Button>
                )}
              </div>,
            ]
          }}
        />
      )}
      {edit && (
        <ModelPromotionEditor
          campaign={edit === 'new' ? undefined : edit}
          pending={save.isPending}
          error={save.error}
          submit={(input) => save.mutate(input)}
          close={() => {
            if (!save.isPending) setEdit(undefined)
          }}
        />
      )}
    </main>
  )
}

function ModelPromotionEditor(props: {
  campaign?: ModelPromotion
  error: unknown
  pending: boolean
  submit: (fields: ModelPromotionInput) => void
  close: () => void
}) {
  const { t } = useTranslation()
  const campaign = props.campaign
  const now = Date.now() / 1000
  const models = usePublicModels()
  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<PromotionFields>({
    resolver: zodResolver(modelPromotionSchema(t)),
    defaultValues: {
      title: campaign?.title ?? '',
      description: campaign?.description ?? '',
      audience: campaign?.audience ?? 'all',
      model_names: campaign?.model_names ?? [],
      percent: campaign ? String(campaign.basis_points / 100) : '',
      start: beijingDateTime(campaign?.starts_at ?? now),
      end: campaign ? beijingDateTime(campaign.ends_at) : '',
    },
  })
  const modelOptions = models.preview
    ? []
    : models.models.map((model) => ({ value: model.id, label: model.id }))
  const submit = handleSubmit((fields) => {
    const start = Date.parse(`${fields.start}+08:00`) / 1000
    const end = Date.parse(`${fields.end}+08:00`) / 1000
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start ||
      end <= Date.now() / 1000
    ) {
      setError('end', { message: t('Invalid campaign settings') })
      return
    }
    props.submit({
      title: fields.title,
      description: fields.description,
      audience: fields.audience,
      model_names: fields.model_names,
      basis_points: Math.round(Number(fields.percent) * 100),
      starts_at: start,
      ends_at: end,
    })
  })

  return (
    <ConsoleDialog
      open
      title={campaign ? t('Edit activity') : t('Create activity')}
      close={props.close}
    >
      <form onSubmit={submit}>
        <FieldGroup className='gap-3'>
          <Field>
            <FieldLabel htmlFor='promotion-title'>
              {t('Activity name')}
            </FieldLabel>
            <Input
              id='promotion-title'
              required
              maxLength={100}
              aria-invalid={!!errors.title}
              {...register('title')}
            />
            {errors.title && <FieldError>{errors.title.message}</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor='promotion-description'>
              {t('Public activity description')}
            </FieldLabel>
            <Textarea
              id='promotion-description'
              maxLength={500}
              aria-invalid={!!errors.description}
              {...register('description')}
            />
            {errors.description && (
              <FieldError>{errors.description.message}</FieldError>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor='promotion-models'>{t('Models')}</FieldLabel>
            <Controller
              name='model_names'
              control={control}
              render={({ field }) => (
                <MultiSelect
                  id='promotion-models'
                  options={modelOptions}
                  selected={field.value}
                  onChange={field.onChange}
                  placeholder={t('Select models')}
                  disabled={props.pending || models.loading}
                />
              )}
            />
            {errors.model_names && (
              <FieldError>{errors.model_names.message}</FieldError>
            )}
            {models.error && (
              <p role='alert'>
                {getServerErrorMessage(models.error)}{' '}
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => void models.retry()}
                >
                  {t('Retry')}
                </Button>
              </p>
            )}
          </Field>
          <div className='grid gap-3 sm:grid-cols-2'>
            <Field>
              <FieldLabel htmlFor='promotion-audience'>
                {t('Eligible accounts')}
              </FieldLabel>
              <NativeSelect
                id='promotion-audience'
                className='w-full'
                {...register('audience')}
              >
                <NativeSelectOption value='all'>
                  {t('All accounts')}
                </NativeSelectOption>
                <NativeSelectOption value='personal'>
                  {t('Personal account')}
                </NativeSelectOption>
                <NativeSelectOption value='enterprise'>
                  {t('Enterprise account')}
                </NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor='promotion-percent'>
                {t('Percent of list price')} (%)
              </FieldLabel>
              <Input
                id='promotion-percent'
                required
                min='0.01'
                max='99.99'
                step='0.01'
                type='number'
                inputMode='decimal'
                aria-invalid={!!errors.percent}
                {...register('percent')}
              />
              {errors.percent && (
                <FieldError>{errors.percent.message}</FieldError>
              )}
            </Field>
          </div>
          <div className='grid gap-3 sm:grid-cols-2'>
            <Field>
              <FieldLabel htmlFor='promotion-start'>
                {t('Starts at (Beijing time)')}
              </FieldLabel>
              <Input
                id='promotion-start'
                required
                type='datetime-local'
                aria-invalid={!!errors.start}
                {...register('start')}
              />
              {errors.start && <FieldError>{errors.start.message}</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor='promotion-end'>
                {t('Ends at (Beijing time)')}
              </FieldLabel>
              <Input
                id='promotion-end'
                required
                type='datetime-local'
                aria-invalid={!!errors.end}
                {...register('end')}
              />
              {errors.end && <FieldError>{errors.end.message}</FieldError>}
            </Field>
          </div>
        </FieldGroup>
        {props.error != null && (
          <p role='alert'>{getServerErrorMessage(props.error)}</p>
        )}
        <FormActions
          close={props.close}
          pending={props.pending}
          save={campaign ? t('Save changes') : t('Create paused activity')}
        />
      </form>
    </ConsoleDialog>
  )
}

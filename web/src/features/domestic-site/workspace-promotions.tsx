import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useDebounce } from '@/hooks/use-debounce'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { money } from './console-data'
import {
  ConsoleDialog,
  DataTable,
  FormActions,
  PageTitle,
  Panel,
  Tabs,
} from './console-ui'

type Tier = { through_month: number; basis_points: number }
type PromotionLink = {
  id: number
  code: string
  channel: string
  partner_username: string
  tiers: Tier[] | null
  enabled: boolean
  visits: number
  signups: number
  paying: number
  net_cash_fen: number
  commission_fen: number
}
type Order = {
  order_id: number
  source: 'online' | 'bank'
  number: string
  link_id: number
  paid_at: number
  amount_fen: number
  refunded_fen: number
  commission_fen: number
}
type Withdrawal = {
  id: number
  partner_username: string
  status: 'pending' | 'processing' | 'paid' | 'rejected'
  amount_fen: number
  created_at: number
  note?: string
}
type Report = {
  links: PromotionLink[]
  orders: Order[]
  withdrawals: Withdrawal[]
  available_fen: number
}
type Review = { id: number; status: Exclude<Withdrawal['status'], 'pending'> }
type Editor =
  | { kind: 'link'; link?: PromotionLink }
  | { kind: 'review'; review: Review }
  | { kind: 'refund'; order: Order }

const base = '/api/domestic/promotion'
const adminBase = '/api/domestic/admin/promotion'
const statusKeys = {
  pending: 'Pending review',
  processing: 'Processing',
  paid: 'Paid',
  rejected: 'Rejected',
} as const
const tierSlots = ['first', 'second', 'third'] as const
const reviewKeys = {
  processing: 'Start processing',
  paid: 'Record payout',
  rejected: 'Reject',
} as const

export default function DomesticPromotions({
  userId,
  admin,
}: {
  userId: number
  admin: boolean
}) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [tab, setTab] = useState('links')
  const [orderNumber, setOrderNumber] = useState('')
  const [editor, setEditor] = useState<Editor>()
  const [confirm, setConfirm] = useState(false)
  const key = ['domestic-promotions', userId, admin]
  const orderFilter = admin && tab === 'orders' ? orderNumber : ''
  const query = useQuery({
    queryKey: [...key, orderFilter],
    placeholderData: (previous) => previous,
    queryFn: async () =>
      requireServerSuccess<{ data: Report }>(
        (
          await api.get(admin ? adminBase : base, {
            params: orderFilter ? { order_number: orderFilter } : undefined,
          })
        ).data
      ).data,
  })
  const mutate = useMutation({
    mutationFn: async ({
      path,
      data,
      method,
    }: {
      path: string
      data: object
      method: 'put' | 'patch' | 'post'
    }) => {
      requireServerSuccess((await api[method](path, data)).data)
    },
    onSuccess: async () => {
      setEditor(undefined)
      setConfirm(false)
      toast.success(t('Saved successfully'))
      await client.invalidateQueries({ queryKey: key })
    },
  })

  const report = query.data
  const available = report?.available_fen ?? 0
  const hasActiveWithdrawal = report?.withdrawals.some(
    (item) => item.status === 'pending' || item.status === 'processing'
  )
  const date = new Intl.DateTimeFormat(toIntlLocale(i18n.language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  const tabs = [
    { id: 'links', label: t('Promotion links') },
    { id: 'orders', label: t('Recharges') },
    { id: 'withdrawals', label: t('Withdrawals') },
  ]

  return (
    <section className='dc'>
      <PageTitle title={admin ? t('Promotion management') : t('My promotions')}>
        {admin && (
          <Button
            className='dc-primary'
            onClick={() => setEditor({ kind: 'link' })}
          >
            {t('Create promotion link')}
          </Button>
        )}
      </PageTitle>
      {query.isPending && <p role='status'>{t('Loading…')}</p>}
      {query.isError && (
        <p role='alert'>
          {t('Failed to load data')}{' '}
          <Button variant='outline' onClick={() => void query.refetch()}>
            {t('Retry')}
          </Button>
        </p>
      )}
      {report && (
        <>
          {!admin && report.links.length > 0 && (
            <Panel className='mb-5 flex flex-wrap items-center justify-between gap-3 p-5'>
              <div>
                <p>{t('Available commission')}</p>
                <p className='mt-1 text-2xl font-semibold tabular-nums'>
                  {money(available)}
                </p>
                <p className='text-muted-foreground mt-1 text-sm'>
                  {t(
                    'Withdrawal requests are processed manually within 1–10 business days.'
                  )}
                </p>
              </div>
              <Button
                className='dc-primary'
                disabled={available <= 0 || hasActiveWithdrawal}
                onClick={() => setConfirm(true)}
              >
                {t('Request withdrawal')}
              </Button>
              {hasActiveWithdrawal && (
                <p className='text-muted-foreground w-full text-sm'>
                  {t('You have a withdrawal in progress.')}
                </p>
              )}
            </Panel>
          )}
          <Tabs items={tabs} active={tab} onChange={setTab} />
          {tab === 'links' && (
            <DataTable
              headers={[
                t('Promotion code'),
                t('Channel'),
                ...(admin ? [t('Partner account')] : []),
                t('Visits'),
                t('Sign-ups'),
                t('Paying accounts'),
                t('Net recharge'),
                t('Commission'),
                t('Actions'),
              ]}
              empty={
                admin
                  ? t('No promotion links yet.')
                  : t('You do not have any promotion links yet.')
              }
              rows={report.links.map((link) => ({
                id: String(link.id),
                cells: [
                  <div key='code' className='whitespace-nowrap'>
                    <strong>{link.code}</strong>
                    <div className='text-muted-foreground text-xs'>
                      {link.enabled ? t('Enabled') : t('Disabled')}
                      {link.tiers?.map(
                        (tier) =>
                          ` · ${t('Through month {{month}}', { month: tier.through_month })} ${tier.basis_points / 100}%`
                      )}
                    </div>
                  </div>,
                  link.channel,
                  ...(admin
                    ? [link.partner_username || t('Tracking only')]
                    : []),
                  link.visits,
                  link.signups,
                  link.paying,
                  money(link.net_cash_fen),
                  money(link.commission_fen),
                  <div
                    key='actions'
                    className='flex items-center gap-1 whitespace-nowrap'
                  >
                    {link.enabled && (
                      <CopyButton
                        value={
                          new URL(
                            `${base}/visit/${link.code}`,
                            window.location.origin
                          ).href
                        }
                        tooltip={t('Copy referral link')}
                      />
                    )}
                    {admin && (
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => setEditor({ kind: 'link', link })}
                      >
                        {t('Edit')}
                      </Button>
                    )}
                    {!admin && !link.enabled && '—'}
                  </div>,
                ],
              }))}
            />
          )}
          {tab === 'orders' && (
            <DataTable
              headers={[
                t('Time'),
                t('Promotion code'),
                ...(admin ? [t('Order number')] : []),
                t('Net recharge'),
                t('Refunded'),
                t('Commission'),
                ...(admin ? [t('Actions')] : []),
              ]}
              empty={t('No recharge records')}
              paginationScope={orderFilter}
              toolbar={
                admin ? (
                  <form
                    className='flex flex-wrap items-center gap-2'
                    onSubmit={(event) => {
                      event.preventDefault()
                      setOrderNumber(
                        String(
                          new FormData(event.currentTarget).get(
                            'order_number'
                          ) ?? ''
                        ).trim()
                      )
                    }}
                  >
                    <Input
                      aria-label={t('Order number')}
                      placeholder={t('Order number')}
                      name='order_number'
                      defaultValue={orderNumber}
                      maxLength={255}
                      className='w-64 max-w-full'
                    />
                    <Button type='submit' variant='outline'>
                      {t('Search')}
                    </Button>
                  </form>
                ) : undefined
              }
              rows={report.orders.map((order) => ({
                id: `${order.source}:${order.order_id}`,
                cells: [
                  date.format(order.paid_at * 1000),
                  report.links.find((link) => link.id === order.link_id)?.code,
                  ...(admin ? [order.number] : []),
                  money(order.amount_fen - order.refunded_fen),
                  money(order.refunded_fen),
                  money(order.commission_fen),
                  ...(admin
                    ? [
                        <Button
                          key='refund'
                          size='sm'
                          variant='outline'
                          disabled={order.refunded_fen >= order.amount_fen}
                          onClick={() => setEditor({ kind: 'refund', order })}
                        >
                          {t('Record refund')}
                        </Button>,
                      ]
                    : []),
                ],
              }))}
            />
          )}
          {tab === 'withdrawals' && (
            <DataTable
              headers={[
                t('Time'),
                ...(admin ? [t('Partner account')] : []),
                t('Amount'),
                t('Status'),
                t('Notes'),
                ...(admin ? [t('Actions')] : []),
              ]}
              empty={t('No withdrawal requests yet.')}
              rows={report.withdrawals.map((item) => ({
                id: String(item.id),
                cells: [
                  date.format(item.created_at * 1000),
                  ...(admin ? [item.partner_username] : []),
                  money(item.amount_fen),
                  t(statusKeys[item.status]),
                  item.note || '—',
                  ...(admin
                    ? [
                        <div
                          key='review'
                          className='flex items-center gap-1 whitespace-nowrap'
                        >
                          {item.status === 'pending' && (
                            <Button
                              size='sm'
                              variant='secondary'
                              className='bg-violet-50 text-violet-800 hover:bg-violet-100 hover:text-violet-900'
                              onClick={() =>
                                setEditor({
                                  kind: 'review',
                                  review: { id: item.id, status: 'processing' },
                                })
                              }
                            >
                              {t('Start processing')}
                            </Button>
                          )}
                          {item.status === 'processing' && (
                            <Button
                              size='sm'
                              variant='secondary'
                              className='bg-violet-50 text-violet-800 hover:bg-violet-100 hover:text-violet-900'
                              onClick={() =>
                                setEditor({
                                  kind: 'review',
                                  review: { id: item.id, status: 'paid' },
                                })
                              }
                            >
                              {t('Record payout')}
                            </Button>
                          )}
                          {['pending', 'processing'].includes(item.status) && (
                            <Button
                              size='sm'
                              variant='ghost'
                              className='text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
                              onClick={() =>
                                setEditor({
                                  kind: 'review',
                                  review: { id: item.id, status: 'rejected' },
                                })
                              }
                            >
                              {t('Reject')}
                            </Button>
                          )}
                          {(item.status === 'paid' ||
                            item.status === 'rejected') &&
                            '—'}
                        </div>,
                      ]
                    : []),
                ],
              }))}
            />
          )}
        </>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('Request withdrawal')}
        desc={t(
          'Request {{amount}} using the payout details agreed with our team. Processing takes 1–10 business days.',
          { amount: money(available) }
        )}
        confirmText={t('Request withdrawal')}
        isLoading={mutate.isPending}
        disabled={available <= 0 || hasActiveWithdrawal}
        handleConfirm={() =>
          mutate.mutate({
            path: `${base}/withdrawals`,
            method: 'post',
            data: { amount_fen: available },
          })
        }
      />
      {editor?.kind === 'link' && (
        <PromotionLinkEditor
          userId={userId}
          link={editor.link}
          close={() => setEditor(undefined)}
          pending={mutate.isPending}
          save={(data) =>
            mutate.mutate({ path: `${adminBase}/links`, method: 'put', data })
          }
        />
      )}
      {editor?.kind === 'review' && (
        <ConsoleDialog
          open
          close={() => setEditor(undefined)}
          title={t(reviewKeys[editor.review.status])}
          description={
            editor.review.status === 'processing'
              ? t(
                  'Verify the payout details with the partner before making the transfer.'
                )
              : undefined
          }
        >
          <form
            className='grid gap-4'
            onSubmit={(event) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              mutate.mutate({
                path: `${adminBase}/withdrawals/${editor.review.id}`,
                method: 'patch',
                data: { status: editor.review.status, note: form.get('note') },
              })
            }}
          >
            <div className='grid gap-2'>
              <Label htmlFor='promotion-review-note'>
                {editor.review.status === 'paid'
                  ? t('Transfer reference')
                  : t('Notes')}
              </Label>
              <Input
                id='promotion-review-note'
                name='note'
                maxLength={128}
                required
              />
            </div>
            <FormActions
              close={() => setEditor(undefined)}
              save={t('Confirm')}
              pending={mutate.isPending}
            />
          </form>
        </ConsoleDialog>
      )}
      {editor?.kind === 'refund' && (
        <ConsoleDialog
          open
          close={() => setEditor(undefined)}
          title={t('Record refund')}
          description={t('Enter the total amount refunded for this order.')}
        >
          <form
            className='grid gap-4'
            onSubmit={(event) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              mutate.mutate({
                path: `${adminBase}/refunds`,
                method: 'put',
                data: {
                  source: editor.order.source,
                  order_id: editor.order.order_id,
                  refunded_fen: Math.round(Number(form.get('amount')) * 100),
                  reference: form.get('reference'),
                },
              })
            }}
          >
            <div className='grid gap-2'>
              <Label htmlFor='promotion-refund-amount'>
                {t('Refunded amount (CNY)')}
              </Label>
              <Input
                id='promotion-refund-amount'
                name='amount'
                type='number'
                step='0.01'
                required
                min={(editor.order.refunded_fen + 1) / 100}
                max={editor.order.amount_fen / 100}
              />
            </div>
            <div className='grid gap-2'>
              <Label htmlFor='promotion-refund-reference'>
                {t('Refund reference')}
              </Label>
              <Input
                id='promotion-refund-reference'
                name='reference'
                maxLength={128}
                required
              />
            </div>
            <FormActions
              close={() => setEditor(undefined)}
              save={t('Confirm')}
              pending={mutate.isPending}
            />
          </form>
        </ConsoleDialog>
      )}
    </section>
  )
}

function PromotionLinkEditor({
  userId,
  link,
  close,
  pending,
  save,
}: {
  userId: number
  link?: PromotionLink
  close: () => void
  pending: boolean
  save: (data: object) => void
}) {
  const { t } = useTranslation()
  const [partner, setPartner] = useState<string | null>(
    link?.partner_username || null
  )
  const [partnerInput, setPartnerInput] = useState(link?.partner_username ?? '')
  const partnerAnchor = useComboboxAnchor()
  const keyword = partnerInput.trim()
  const debouncedKeyword = useDebounce(keyword, 350)
  const searching = !link && partner === null && keyword !== ''
  const searchReady = searching && keyword === debouncedKeyword
  const partners = useQuery({
    queryKey: ['domestic-promotion-partners', userId, keyword],
    enabled: searchReady,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    meta: { errorToast: false },
    queryFn: async ({ signal }) =>
      requireServerSuccess<{ data: string[] }>(
        (
          await api.get(`${adminBase}/partners`, {
            params: { keyword },
            signal,
            skipErrorHandler: true,
          })
        ).data
      ).data,
  })
  let partnerFeedback = t('No results found')
  if (!searchReady || partners.isPending) {
    partnerFeedback = t('Loading…')
  } else if (partners.isError) {
    partnerFeedback = getServerErrorMessage(partners.error)
  }
  const [enabled, setEnabled] = useState(link?.enabled ?? true)
  const [tiers, setTiers] = useState<Tier[]>(() =>
    link?.tiers?.length
      ? link.tiers
      : [{ through_month: 3, basis_points: 1000 }]
  )
  const validTiers = tiers.every(
    (tier, index) => tier.through_month > (tiers[index - 1]?.through_month ?? 0)
  )
  const canSave = !searching && (!partner || validTiers)
  return (
    <ConsoleDialog
      open
      close={close}
      title={link ? t('Edit promotion link') : t('Create promotion link')}
    >
      <form
        className='grid gap-4'
        onSubmit={(event) => {
          event.preventDefault()
          if (pending || !canSave) return
          const form = new FormData(event.currentTarget)
          save({
            id: link?.id ?? 0,
            code: form.get('code'),
            channel: form.get('channel'),
            partner_username: partner ?? '',
            enabled,
            tiers: partner ? tiers : [],
          })
        }}
      >
        <div className='grid gap-2'>
          <Label htmlFor='promotion-link-code'>{t('Promotion code')}</Label>
          <Input
            id='promotion-link-code'
            name='code'
            defaultValue={link?.code}
            readOnly={Boolean(link)}
            pattern='[A-Za-z0-9]{4,20}'
            required
            maxLength={20}
          />
        </div>
        <div className='grid gap-2'>
          <Label htmlFor='promotion-link-channel'>{t('Channel')}</Label>
          <Input
            id='promotion-link-channel'
            name='channel'
            defaultValue={link?.channel}
            required
            maxLength={80}
          />
        </div>
        <div ref={partnerAnchor} className='grid gap-2'>
          <Label htmlFor='promotion-link-partner'>
            {t('Partner username')}
          </Label>
          {link ? (
            <Input
              id='promotion-link-partner'
              value={partnerInput}
              readOnly
              aria-describedby='promotion-partner-help'
            />
          ) : (
            <Combobox<string>
              value={partner}
              inputValue={partnerInput}
              items={searchReady ? (partners.data ?? []) : []}
              filter={null}
              disabled={pending}
              onInputValueChange={(input, details) => {
                if (details.reason === 'input-change') {
                  setPartner(null)
                  setPartnerInput(input)
                }
              }}
              onValueChange={(username) => {
                setPartner(username)
                setPartnerInput(username ?? '')
              }}
            >
              <ComboboxInput
                id='promotion-link-partner'
                className='h-9 w-full'
                placeholder={t('Search by username')}
                showTrigger={false}
                autoComplete='off'
                maxLength={40}
                aria-describedby='promotion-partner-help'
              />
              {searching && (
                <ComboboxContent anchor={partnerAnchor}>
                  <ComboboxEmpty>{partnerFeedback}</ComboboxEmpty>
                  <ComboboxList>
                    {(username: string) => (
                      <ComboboxItem key={username} value={username}>
                        {username}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              )}
            </Combobox>
          )}
          <p
            id='promotion-partner-help'
            className='text-muted-foreground text-xs'
          >
            {t('Leave blank to track a channel without commission.')}
          </p>
        </div>
        {partner && (
          <fieldset className='grid gap-2'>
            <legend className='mb-2 text-sm font-medium'>
              {t('Commission tiers')}
            </legend>
            {tiers.map((tier, index) => (
              <div key={tierSlots[index]} className='grid grid-cols-2 gap-2'>
                <label className='grid gap-1 text-sm'>
                  {t('End month')}
                  <Input
                    type='number'
                    min={(tiers[index - 1]?.through_month ?? 0) + 1}
                    max={36}
                    step={1}
                    required
                    value={tier.through_month || ''}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      setTiers((rows) =>
                        rows.map((row, current) =>
                          current === index
                            ? { ...row, through_month: next }
                            : row
                        )
                      )
                    }}
                  />
                </label>
                <label className='grid gap-1 text-sm'>
                  {t('Commission rate (%)')}
                  <Input
                    type='number'
                    min={0.01}
                    max={100}
                    step={0.01}
                    required
                    value={tier.basis_points / 100 || ''}
                    onChange={(event) => {
                      const next = Math.round(Number(event.target.value) * 100)
                      setTiers((rows) =>
                        rows.map((row, current) =>
                          current === index
                            ? { ...row, basis_points: next }
                            : row
                        )
                      )
                    }}
                  />
                </label>
              </div>
            ))}
            <div className='flex gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={
                  tiers.length >= 3 || (tiers.at(-1)?.through_month ?? 0) >= 36
                }
                onClick={() =>
                  setTiers((rows) => [
                    ...rows,
                    {
                      through_month: Math.min(
                        36,
                        Math.max(12, (rows.at(-1)?.through_month ?? 0) + 1)
                      ),
                      basis_points: 500,
                    },
                  ])
                }
              >
                {t('Add tier')}
              </Button>
              {tiers.length > 1 && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => setTiers((rows) => rows.slice(0, -1))}
                >
                  {t('Remove last tier')}
                </Button>
              )}
            </div>
          </fieldset>
        )}
        <div className='flex items-center gap-2'>
          <Switch
            id='promotion-link-enabled'
            checked={enabled}
            onCheckedChange={setEnabled}
          />
          <Label htmlFor='promotion-link-enabled'>{t('Enabled')}</Label>
        </div>
        <FormActions
          close={close}
          save={t('Save')}
          pending={pending}
          saveDisabled={!canSave}
        />
      </form>
    </ConsoleDialog>
  )
}

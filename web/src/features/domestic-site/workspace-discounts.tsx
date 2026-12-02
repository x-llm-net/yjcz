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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { DialogFooter } from '@/components/ui/dialog'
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
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { ConsoleDialog, PageTitle, Panel } from './console-ui'
import { usePublicModels } from './public-models'

import './console-pages.css'

type Account = {
  account_id: number
  username: string
  company_name: string
  kind: string
}
type Discount = Account & { model_name: string; basis_points: number }
type Page<T> = { items: T[]; total: number; page: number; page_size: number }
type RuleInput = Pick<Discount, 'account_id' | 'model_name' | 'basis_points'>
const base = '/api/domestic/admin/discounts'
const pageSize = 20

function accountLabel(account: Account) {
  return [account.company_name, account.username, `#${account.account_id}`]
    .filter(Boolean)
    .join(' · ')
}

function useDiscountPage<T>(
  userId: number,
  path: string,
  page: number,
  keyword?: string
) {
  return useQuery({
    queryKey: ['domestic-discounts', userId, path, page, keyword],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ success: boolean; data: Page<T> }>(
        path,
        {
          params: {
            p: page,
            page_size: pageSize,
            keyword: keyword || undefined,
          },
          signal,
          skipErrorHandler: true,
        }
      )
      const result = requireServerSuccess(data).data
      if (!result || !Array.isArray(result.items)) {
        throw new Error('Invalid response')
      }
      return result
    },
  })
}

function Pages(props: {
  page: number
  total: number
  change: (page: number) => void
}) {
  const { t } = useTranslation()
  const last = Math.max(1, Math.ceil(props.total / pageSize))
  if (last === 1) return null
  return (
    <div className='dc-pagination'>
      <Button
        size='sm'
        variant='outline'
        disabled={props.page <= 1}
        onClick={() => props.change(props.page - 1)}
      >
        {t('Previous page')}
      </Button>
      <span>
        {props.page} / {last}
      </span>
      <Button
        size='sm'
        variant='outline'
        disabled={props.page >= last}
        onClick={() => props.change(props.page + 1)}
      >
        {t('Next page')}
      </Button>
    </div>
  )
}

export function DomesticDiscounts() {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  if (user?.role !== ROLE.SUPER_ADMIN) {
    return <p role='alert'>{t('Super administrator access required')}</p>
  }
  return <Discounts key={user.id} userId={user.id} />
}

function Discounts({ userId }: { userId: number }) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const [page, setPage] = useState(1)
  const [edit, setEdit] = useState<Discount | 'new'>()
  const rows = useDiscountPage<Discount>(userId, base, page)
  const save = useMutation({
    retry: false,
    mutationFn: async (input: RuleInput) => {
      const { data } = await api.put(base, input, { skipErrorHandler: true })
      requireServerSuccess(data)
    },
    onSuccess: async (_, input) => {
      if (
        input.basis_points === 10000 &&
        rows.data?.items.length === 1 &&
        page > 1
      ) {
        setPage(page - 1)
      }
      setEdit(undefined)
      await cache.invalidateQueries({
        queryKey: ['domestic-discounts', userId, base],
      })
    },
  })
  function openEditor(rule: Discount | 'new') {
    save.reset()
    setEdit(rule)
  }
  return (
    <section className='dc'>
      <PageTitle title={t('Model discounts')}>
        <Button className='dc-primary' onClick={() => openEditor('new')}>
          {t('Add')}
        </Button>
      </PageTitle>
      <Panel>
        {rows.isPending && <p role='status'>{t('Loading…')}</p>}
        {rows.isError && (
          <p role='alert'>
            {getServerErrorMessage(rows.error)}{' '}
            <Button
              variant='outline'
              size='sm'
              onClick={() => void rows.refetch()}
            >
              {t('Retry')}
            </Button>
          </p>
        )}
        {rows.isSuccess && (
          <>
            <Table aria-label={t('Model discounts')}>
              <TableHeader>
                <TableRow>
                  {[
                    t('Account name'),
                    t('Model'),
                    t('Percent of list price'),
                    t('Actions'),
                  ].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.data.items.map((rule) => (
                  <TableRow
                    key={JSON.stringify([rule.account_id, rule.model_name])}
                  >
                    <TableCell>{accountLabel(rule)}</TableCell>
                    <TableCell>{rule.model_name}</TableCell>
                    <TableCell>{rule.basis_points / 100}%</TableCell>
                    <TableCell>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => openEditor(rule)}
                      >
                        {t('Edit')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {rows.data.items.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className='dc-empty'>
                      {t('No results found')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <Pages page={page} total={rows.data.total} change={setPage} />
          </>
        )}
      </Panel>
      {edit && (
        <DiscountEditor
          userId={userId}
          rule={edit === 'new' ? undefined : edit}
          pending={save.isPending}
          error={save.error}
          submit={save.mutate}
          close={() => {
            if (!save.isPending) setEdit(undefined)
          }}
        />
      )}
    </section>
  )
}

function DiscountEditor(props: {
  userId: number
  rule?: Discount
  pending: boolean
  error: unknown
  submit: (rule: RuleInput) => void
  close: () => void
}) {
  const { t } = useTranslation()
  const [account, setAccount] = useState<Account | undefined>(props.rule)
  const [model, setModel] = useState(props.rule?.model_name ?? '')
  const [percent, setPercent] = useState(
    props.rule ? String(props.rule.basis_points / 100) : ''
  )
  const publicModels = usePublicModels()
  const models = publicModels.preview ? [] : publicModels.models
  const canSave =
    !!account &&
    !!model &&
    /^\d{1,3}(\.\d{1,2})?$/.test(percent) &&
    Number(percent) > 0 &&
    Number(percent) <= 100 &&
    !props.pending
  function submit(event: FormEvent) {
    event.preventDefault()
    if (account && canSave) {
      props.submit({
        account_id: account.account_id,
        model_name: model,
        basis_points: Math.round(Number(percent) * 100),
      })
    }
  }
  return (
    <ConsoleDialog open close={props.close} title={t('Model discounts')}>
      {props.rule ? (
        <p>
          {accountLabel(props.rule)} · {props.rule.model_name}
        </p>
      ) : (
        <>
          <AccountPicker
            userId={props.userId}
            account={account}
            choose={setAccount}
            disabled={props.pending}
          />
          <label htmlFor='discount-model'>{t('Model')}</label>
          <Combobox
            id='discount-model'
            options={models.map((m) => ({ value: m.id, label: m.id }))}
            value={model}
            onValueChange={(value) => setModel(value ?? '')}
            disabled={props.pending || publicModels.loading}
            openOnFocus
            popupClassName='domestic-discount-model-options'
            placeholder={t('Search models')}
            emptyText={t('No models found.')}
          />
          {publicModels.error && (
            <p role='alert'>
              {getServerErrorMessage(publicModels.error)}{' '}
              <Button
                size='sm'
                variant='outline'
                onClick={() => void publicModels.retry()}
              >
                {t('Retry')}
              </Button>
            </p>
          )}
        </>
      )}
      <form onSubmit={submit} className='grid gap-3'>
        <label htmlFor='discount-percent'>
          {t('Percent of list price')} (%)
        </label>
        <Input
          id='discount-percent'
          type='number'
          inputMode='decimal'
          required
          min='0.01'
          max='100'
          step='0.01'
          value={percent}
          disabled={props.pending}
          onChange={(event) => setPercent(event.target.value)}
        />
        <p className='dc-subtle'>
          {t(
            '80% charges eight tenths of the list price. Set 100% to restore the list price.'
          )}
        </p>
        {props.error != null && (
          <p role='alert'>{getServerErrorMessage(props.error)}</p>
        )}
        <DialogFooter>
          {props.rule && (
            <Button
              type='button'
              variant='outline'
              disabled={props.pending}
              onClick={() => setPercent('100')}
            >
              {t('Restore default pricing')}
            </Button>
          )}
          <Button
            type='button'
            variant='outline'
            disabled={props.pending}
            onClick={props.close}
          >
            {t('Cancel')}
          </Button>
          <Button type='submit' className='dc-primary' disabled={!canSave}>
            {t('Save changes')}
          </Button>
        </DialogFooter>
      </form>
    </ConsoleDialog>
  )
}

function AccountPicker(props: {
  userId: number
  account?: Account
  choose: (a?: Account) => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const accounts = useDiscountPage<Account>(
    props.userId,
    `${base}/accounts`,
    page,
    keyword
  )
  return (
    <>
      <form
        className='flex items-end gap-2'
        onSubmit={(event) => {
          event.preventDefault()
          setKeyword(text.trim())
          setPage(1)
          props.choose(undefined)
        }}
      >
        <label className='grid min-w-0 flex-1 gap-1'>
          {t('Search customer accounts')}
          <Input
            value={text}
            disabled={props.disabled}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <Button type='submit' variant='outline' disabled={props.disabled}>
          {t('Search')}
        </Button>
      </form>
      {accounts.isPending && <p role='status'>{t('Loading…')}</p>}
      {accounts.isError && (
        <p role='alert'>
          {getServerErrorMessage(accounts.error)}{' '}
          <Button
            size='sm'
            variant='outline'
            onClick={() => void accounts.refetch()}
          >
            {t('Retry')}
          </Button>
        </p>
      )}
      {accounts.isSuccess && (
        <>
          <label className='grid gap-1'>
            {t('Account name')}
            <NativeSelect
              value={props.account?.account_id ?? ''}
              disabled={props.disabled}
              onChange={(e) =>
                props.choose(
                  accounts.data.items.find(
                    (a) => a.account_id === Number(e.target.value)
                  )
                )
              }
            >
              <NativeSelectOption value='' disabled>
                {accounts.data.items.length
                  ? t('Select')
                  : t('No results found')}
              </NativeSelectOption>
              {accounts.data.items.map((a) => (
                <NativeSelectOption key={a.account_id} value={a.account_id}>
                  {accountLabel(a)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <Pages
            page={page}
            total={accounts.data.total}
            change={(p) => {
              setPage(p)
              props.choose(undefined)
            }}
          />
        </>
      )}
    </>
  )
}

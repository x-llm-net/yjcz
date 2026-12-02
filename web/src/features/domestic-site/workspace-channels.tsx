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

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  getChannel,
  getChannels,
  searchChannels,
  updateChannel,
} from '@/features/channels/api'
import { ChannelTestDialogContent } from '@/features/channels/components/dialogs/channel-test-dialog'
import {
  CHANNEL_STATUS,
  CHANNEL_STATUS_CONFIG,
} from '@/features/channels/constants'
import {
  channelsQueryKeys,
  handleTestChannel,
  handleToggleChannelStatus,
} from '@/features/channels/lib/channel-actions'
import { getChannelTypeLabel } from '@/features/channels/lib/channel-utils'
import { parseModelsString } from '@/features/channels/lib/model-mapping-validation'
import type { Channel } from '@/features/channels/types'
import { useDebounce } from '@/hooks/use-debounce'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { DomesticChannelEditor } from './channel-editor'
import { ChannelFailoverDialog } from './channel-failover-dialog'
import {
  domesticChannelFilterOptions,
  domesticChannelPresets,
  getDomesticChannelPreset,
  type DomesticChannelPreset,
} from './channel-presets'
import { PageTitle, SearchBox } from './console-ui'

const PAGE_SIZE = 20

type Editor = { preset: DomesticChannelPreset; channel?: Channel }

export default function DomesticChannels(props: { userId: number }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [searchField, setSearchField] = useState('name')
  const [type, setType] = useState('')
  const [status, setStatus] = useState('')
  const [pagination, setPagination] = useState({ key: '', page: 1 })
  const [editor, setEditor] = useState<Editor>()
  const [failoverOpen, setFailoverOpen] = useState(false)
  const [channelToTest, setChannelToTest] = useState<Channel>()
  const [passedTests, setPassedTests] = useState<Set<number>>(() => new Set())
  const [testFailure, setTestFailure] = useState<{
    channelName: string
    model?: string
    message: string
    needsPrice: boolean
  }>()
  const term = useDebounce(keyword.trim(), 250)
  const pageKey = `${searchField}|${term}|${type}|${status}`
  const page = pagination.key === pageKey ? pagination.page : 1
  const filters = {
    p: page,
    page_size: PAGE_SIZE,
    status,
    type: type ? Number(type) : undefined,
  }
  const channels = useQuery({
    queryKey: channelsQueryKeys.list({
      ...filters,
      portalUser: props.userId,
      searchField,
      term,
    }),
    queryFn: async () => {
      const response = term
        ? await searchChannels({
            ...filters,
            ...(searchField === 'models' ? { model: term } : { keyword: term }),
          })
        : await getChannels(filters)
      return requireServerSuccess(response).data
    },
    placeholderData: keepPreviousData,
  })

  function setTestResult(id: number, passed: boolean) {
    setPassedTests((previous) => {
      const next = new Set(previous)
      if (passed) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const setChannelPriority = useMutation({
    mutationFn: async ({
      channel,
      priority,
    }: {
      channel: Channel
      priority: number
    }) => requireServerSuccess(await updateChannel(channel.id, { priority })),
    onSuccess: async (_response, { channel }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: channelsQueryKeys.lists() }),
        client.invalidateQueries({
          queryKey: channelsQueryKeys.detail(channel.id),
        }),
      ])
      toast.success(t('Saved successfully'))
    },
    onError: (error) => toast.error(getServerErrorMessage(error)),
    meta: { errorToast: false },
  })

  const operation = useMutation({
    mutationFn: async (
      request:
        | { action: 'test' | 'status'; channel: Channel }
        | { action: 'test-created'; id: number }
    ) => {
      const channel =
        request.action === 'test-created'
          ? requireServerSuccess(await getChannel(request.id)).data
          : request.channel
      if (!channel) throw new Error(t('Failed to load channel details'))
      if (request.action !== 'status') {
        setTestFailure(undefined)
        const preset = getDomesticChannelPreset(channel)
        if (preset === 'gateway' || preset === 'custom') {
          setChannelToTest(channel)
          return
        }
        const firstModel = parseModelsString(channel.models)[0]
        const testModel = preset
          ? firstModel
          : channel.test_model?.trim() || firstModel
        await handleTestChannel(
          channel.id,
          {
            channelName: channel.name,
            testModel,
            silent: true,
          },
          (passed, _time, error, errorCode) => {
            setTestResult(channel.id, passed)
            if (passed) {
              void client.invalidateQueries({
                queryKey: channelsQueryKeys.lists(),
              })
            } else {
              const needsPrice = errorCode === 'model_price_error'
              setTestFailure({
                channelName: channel.name,
                model: testModel,
                message: needsPrice
                  ? t('This model needs a price before it can be tested.')
                  : error || t('Test failed'),
                needsPrice,
              })
            }
          }
        )
        return
      }
      await handleToggleChannelStatus(channel.id, channel.status, client, () =>
        setTestResult(channel.id, false)
      )
    },
    onError: (error, request) => {
      if (request.action === 'test-created') {
        setTestFailure({
          channelName: String(request.id),
          message: getServerErrorMessage(error),
          needsPrice: false,
        })
      }
    },
  })

  const items = channels.data?.items ?? []
  const total = channels.data?.total ?? 0
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const readOnly = channels.isPlaceholderData

  function onSaved(channelId?: number) {
    if (editor?.channel) setTestResult(editor.channel.id, false)
    setTestFailure(undefined)
    setEditor(undefined)
    if (channelId) {
      void client.invalidateQueries({
        queryKey: channelsQueryKeys.detail(channelId),
      })
    }
    void client.invalidateQueries({ queryKey: channelsQueryKeys.lists() })
    if (channelId && !editor?.channel) {
      operation.mutate({ action: 'test-created', id: channelId })
    }
  }

  return (
    <div className='grid gap-4'>
      <PageTitle
        title={t('Channel Management')}
        description={t('Test the connection before enabling.')}
      >
        <div className='flex flex-wrap justify-end gap-2'>
          <Button variant='outline' onClick={() => setFailoverOpen(true)}>
            {t('Channel failover')}
          </Button>
          <Button
            variant='outline'
            render={
              <Link
                to='/portal/$'
                params={{ _splat: 'account/model-pricing' }}
                search={{}}
              />
            }
          >
            {t('Model Pricing')}
          </Button>
          <Button
            className='dc-primary'
            disabled={operation.isPending}
            onClick={() => setEditor({ preset: 'tokenhub' })}
          >
            <Plus aria-hidden='true' />
            {t('Create Channel')}
          </Button>
        </div>
      </PageTitle>
      {testFailure && (
        <Alert variant='destructive'>
          <AlertTitle>
            {t('{{target}} test failed', {
              target: testFailure.model
                ? t('Channel {{name}} model {{model}}', {
                    name: testFailure.channelName,
                    model: testFailure.model,
                  })
                : t('Channel {{name}}', { name: testFailure.channelName }),
            })}
          </AlertTitle>
          <AlertDescription className='flex flex-wrap gap-x-3'>
            {testFailure.message}
            {testFailure.needsPrice && (
              <Link
                to='/portal/$'
                params={{ _splat: 'account/model-pricing' }}
                search={testFailure.model ? { model: testFailure.model } : {}}
                className='font-medium underline'
              >
                {t('Model Pricing')}
              </Link>
            )}
          </AlertDescription>
        </Alert>
      )}
      <div className='flex flex-wrap items-center gap-2'>
        <SearchBox
          value={keyword}
          onChange={setKeyword}
          placeholder={
            searchField === 'models' ? t('Search models') : t('Search channels')
          }
        />
        <NativeSelect
          aria-label={t('Search by')}
          value={searchField}
          onChange={(event) => setSearchField(event.target.value)}
        >
          <NativeSelectOption value='name'>
            {t('Channel Name')}
          </NativeSelectOption>
          <NativeSelectOption value='models'>{t('Models')}</NativeSelectOption>
        </NativeSelect>
        <NativeSelect
          aria-label={t('Provider')}
          value={type}
          onChange={(event) => setType(event.target.value)}
        >
          <NativeSelectOption value=''>{t('All providers')}</NativeSelectOption>
          {domesticChannelFilterOptions.map((option) => (
            <NativeSelectOption key={option.value} value={option.value}>
              {t(option.label)}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value={1}>
            {t('OpenAI Compatible')}
          </NativeSelectOption>
        </NativeSelect>
        <NativeSelect
          aria-label={t('Status')}
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <NativeSelectOption value=''>{t('All Status')}</NativeSelectOption>
          <NativeSelectOption value='enabled'>
            {t('Enabled')}
          </NativeSelectOption>
          <NativeSelectOption value='disabled'>
            {t('Disabled')}
          </NativeSelectOption>
        </NativeSelect>
      </div>

      {channels.isError && (
        <div role='alert' className='flex flex-wrap items-center gap-2'>
          <p className='text-destructive'>
            {getServerErrorMessage(channels.error)}
          </p>
          <Button
            variant='outline'
            size='sm'
            onClick={() => void channels.refetch()}
          >
            {t('Retry')}
          </Button>
        </div>
      )}
      <div className='dc-tablebox' aria-busy={channels.isFetching}>
        <Table>
          <TableHeader className='bg-muted/50'>
            <TableRow>
              <TableHead>{t('Channel Name')}</TableHead>
              <TableHead>{t('Provider')}</TableHead>
              <TableHead>{t('Models')}</TableHead>
              <TableHead>{t('Channel preference')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead>{t('Actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((channel) => {
              const preset = getDomesticChannelPreset(channel)
              const canEdit = preset && !channel.channel_info?.is_multi_key
              const enabled = channel.status === CHANNEL_STATUS.ENABLED
              const statusLabel =
                CHANNEL_STATUS_CONFIG[
                  channel.status as keyof typeof CHANNEL_STATUS_CONFIG
                ]?.label ?? 'Unknown'
              const testingPassed = passedTests.has(channel.id)
              return (
                <TableRow key={channel.id}>
                  <TableCell className='font-medium'>{channel.name}</TableCell>
                  <TableCell>
                    {preset
                      ? t(domesticChannelPresets[preset].label)
                      : t(getChannelTypeLabel(channel.type))}
                  </TableCell>
                  <TableCell className='max-w-80 [overflow-wrap:anywhere] whitespace-normal'>
                    {parseModelsString(channel.models).join(', ') || '—'}
                  </TableCell>
                  <TableCell>
                    <NativeSelect
                      size='sm'
                      aria-label={t('Channel preference for {{name}}', {
                        name: channel.name,
                      })}
                      title={t('Applies to all models on this channel.')}
                      value={
                        (channel.priority ?? 0) < 0 ? 'backup' : 'preferred'
                      }
                      disabled={readOnly || setChannelPriority.isPending}
                      onChange={(event) =>
                        setChannelPriority.mutate({
                          channel,
                          priority: event.target.value === 'backup' ? -1 : 0,
                        })
                      }
                    >
                      <NativeSelectOption value='preferred'>
                        {t('Preferred channel')}
                      </NativeSelectOption>
                      <NativeSelectOption value='backup'>
                        {t('Backup channel')}
                      </NativeSelectOption>
                    </NativeSelect>
                  </TableCell>
                  <TableCell>
                    <span
                      className={
                        enabled ? 'text-success' : 'text-muted-foreground'
                      }
                    >
                      <span
                        aria-hidden='true'
                        className='me-1.5 inline-block size-1.5 rounded-full bg-current align-middle'
                      />
                      {t(statusLabel)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Button
                      variant='ghost'
                      size='sm'
                      disabled={operation.isPending || readOnly}
                      onClick={() =>
                        operation.mutate({ action: 'test', channel })
                      }
                    >
                      {testingPassed ? t('Connection successful') : t('Test')}
                    </Button>
                    {canEdit ? (
                      <Button
                        variant='ghost'
                        size='sm'
                        disabled={operation.isPending || readOnly}
                        onClick={() => setEditor({ preset, channel })}
                      >
                        {t('Edit')}
                      </Button>
                    ) : (
                      <Button
                        variant='ghost'
                        size='sm'
                        render={
                          <a
                            href={`/channels?filter=${encodeURIComponent(String(channel.id))}`}
                          />
                        }
                      >
                        {t('Edit')}
                      </Button>
                    )}
                    <Button
                      variant='ghost'
                      size='sm'
                      disabled={
                        operation.isPending ||
                        readOnly ||
                        (!!canEdit && !enabled && !testingPassed)
                      }
                      title={
                        canEdit && !enabled && !testingPassed
                          ? t('Test the connection before enabling.')
                          : undefined
                      }
                      onClick={() =>
                        operation.mutate({ action: 'status', channel })
                      }
                    >
                      {enabled ? t('Disable') : t('Enable')}
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
            {!items.length && !channels.isError && (
              <TableRow>
                <TableCell colSpan={6} className='dc-empty'>
                  {channels.isPending ? t('Loading…') : t('No channels found')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        <div className='text-muted-foreground flex items-center justify-between gap-2 border-t px-3 py-2 text-xs'>
          <span>{t('{{count}} records', { count: total })}</span>
          {lastPage > 1 && (
            <div className='flex items-center gap-2'>
              <Button
                variant='outline'
                size='icon-sm'
                aria-label={t('Previous page')}
                disabled={page <= 1 || readOnly}
                onClick={() => setPagination({ key: pageKey, page: page - 1 })}
              >
                <ChevronLeft aria-hidden='true' />
              </Button>
              <span>
                {page} / {lastPage}
              </span>
              <Button
                variant='outline'
                size='icon-sm'
                aria-label={t('Next page')}
                disabled={page >= lastPage || readOnly}
                onClick={() => setPagination({ key: pageKey, page: page + 1 })}
              >
                <ChevronRight aria-hidden='true' />
              </Button>
            </div>
          )}
        </div>
      </div>
      {channelToTest && (
        <ChannelTestDialogContent
          key={channelToTest.id}
          open
          currentRow={channelToTest}
          onOpenChange={(open) => {
            if (!open) setChannelToTest(undefined)
          }}
          onTestResult={(passed) => setTestResult(channelToTest.id, passed)}
          allowDeletingFailedModels={false}
        />
      )}
      {editor && (
        <DomesticChannelEditor
          channel={editor.channel}
          initialPreset={editor.preset}
          onClose={() => setEditor(undefined)}
          onSaved={onSaved}
        />
      )}
      {failoverOpen && (
        <ChannelFailoverDialog onClose={() => setFailoverOpen(false)} />
      )}
    </div>
  )
}

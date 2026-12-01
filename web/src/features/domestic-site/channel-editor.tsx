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

import { RefreshCw } from 'lucide-react'
import { useId, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { createChannel, updateChannel } from '@/features/channels/api'
import { UpstreamModelSelection } from '@/features/channels/components/upstream-model-selection'
import { CHANNEL_STATUS } from '@/features/channels/constants'
import {
  useChannelModelDiscovery,
  type ChannelModelDiscoveryRequest,
} from '@/features/channels/hooks/use-channel-model-discovery'
import {
  formatModelsArray,
  parseModelsString,
  validateModelMappingJson,
} from '@/features/channels/lib/model-mapping-validation'
import type { Channel } from '@/features/channels/types'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  domesticChannelPresets,
  tokenHubSingaporeURL,
  type DomesticChannelPreset,
} from './channel-presets'

type DomesticChannelEditorProps = {
  channel?: Channel
  initialPreset: DomesticChannelPreset
  onClose: () => void
  onSaved: (id?: number) => void
}

export function DomesticChannelEditor(props: DomesticChannelEditorProps) {
  const { t } = useTranslation()
  const fieldId = useId()
  const channel = props.channel
  const [preset, setPreset] = useState(props.initialPreset)
  const initialRegion = channel?.base_url?.startsWith('https://tokenhub-intl.')
    ? 'singapore'
    : 'guangzhou'
  const [region, setRegion] = useState(initialRegion)
  const [key, setKey] = useState('')
  const [models, setModels] = useState(channel?.models ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const configuration = domesticChannelPresets[preset]
  const providerOptions = [
    { value: 'tokenhub', label: t('Tencent TokenHub') },
    { value: 'siliconflow', label: t('SiliconFlow') },
    { value: 'bailian', label: t('Ali') },
  ] satisfies { value: DomesticChannelPreset; label: string }[]
  const regionOptions = [
    { value: 'guangzhou', label: t('Guangzhou') },
    { value: 'singapore', label: t('Singapore') },
  ] as const
  const regionChanged = preset === 'tokenhub' && region !== initialRegion
  let baseURL: string = configuration.baseURL
  if (preset === 'tokenhub' && region === 'singapore') {
    baseURL = tokenHubSingaporeURL
  }
  if (channel?.base_url && !regionChanged) baseURL = channel.base_url
  const keyRequired = !channel || regionChanged
  const validKey = preset !== 'tokenhub' || !key.includes('|')
  const canDiscover = validKey && (key.trim() !== '' || !keyRequired)
  const discoveryRequest = useMemo<ChannelModelDiscoveryRequest>(() => {
    if (channel && !regionChanged && !key.trim()) {
      return { kind: 'saved', channelId: channel.id }
    }
    return {
      kind: 'preview',
      data: { base_url: baseURL, type: configuration.type, key: key.trim() },
    }
  }, [baseURL, channel, configuration.type, key, regionChanged])
  const discovery = useChannelModelDiscovery({
    enabled: canDiscover,
    request: discoveryRequest,
  })
  const selectedModels = parseModelsString(models)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('name') ?? '').trim()
    const group = String(fields.get('group') ?? '').trim() || 'default'
    const mapping = String(fields.get('mapping') ?? '').trim()
    const priority = Number(fields.get('priority') ?? 0)
    const apiKey = key.trim()
    if (!name || !selectedModels.length || (keyRequired && !apiKey)) {
      setError(t('Please fill in all required fields'))
      return
    }
    if (!validKey) {
      setError(t('Enter a TokenHub API key.'))
      return
    }
    const validation = validateModelMappingJson(mapping)
    if (!validation.valid) {
      setError(t(validation.error ?? 'Invalid JSON'))
      return
    }
    if (
      !Number.isSafeInteger(priority) ||
      priority < 0 ||
      priority > 2147483647
    ) {
      setError(t('Invalid number'))
      return
    }

    setError('')
    setSaving(true)
    const values = {
      name,
      models: formatModelsArray(selectedModels),
      group,
      model_mapping: mapping,
      priority,
    }
    try {
      if (channel) {
        requireServerSuccess(
          await updateChannel(channel.id, {
            ...values,
            type: channel.type,
            ...(regionChanged ? { base_url: baseURL } : {}),
            ...(apiKey ? { key: apiKey } : {}),
          })
        )
        toast.success(t('Channel updated successfully'))
        props.onSaved(channel.id)
      } else {
        const response = requireServerSuccess(
          await createChannel({
            mode: 'single',
            channel: {
              ...values,
              type: configuration.type,
              base_url: baseURL,
              key: apiKey,
              status: CHANNEL_STATUS.MANUAL_DISABLED,
            },
          })
        )
        toast.success(t('Channel created successfully'))
        props.onSaved(response.data?.ids?.[0])
      }
    } catch (failure) {
      setError(getServerErrorMessage(failure))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !saving) props.onClose()
      }}
    >
      <SheetContent className='domestic-channel-sheet w-full gap-0 sm:max-w-lg'>
        <SheetHeader className='border-b px-6 py-5'>
          <SheetTitle className='text-xl font-semibold'>
            {channel ? t('Edit Channel') : t('Create Channel')}
          </SheetTitle>
          <SheetDescription>
            {t('Choose the models this channel will serve.')}
          </SheetDescription>
        </SheetHeader>
        <form
          onSubmit={(event) => void save(event)}
          className='flex min-h-0 flex-1 flex-col'
        >
          <fieldset
            disabled={saving}
            className='min-h-0 flex-1 space-y-4 overflow-y-auto p-6'
          >
            <div className='grid gap-2'>
              <Label htmlFor={`${fieldId}-provider`}>{t('Provider')}</Label>
              <Select
                items={providerOptions}
                value={preset}
                onValueChange={(value) => {
                  if (value && value !== preset) {
                    setPreset(value)
                    setKey('')
                    setModels('')
                  }
                }}
                disabled={!!channel || saving}
              >
                <SelectTrigger id={`${fieldId}-provider`} className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent
                  className='domestic-channel-popup'
                  alignItemWithTrigger={false}
                >
                  {providerOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <label className='grid gap-2 font-medium'>
              {t('Channel Name')}
              <Input name='name' defaultValue={channel?.name} required />
            </label>
            <div className='grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)]'>
              {preset === 'tokenhub' && (
                <div className='grid gap-2'>
                  <Label htmlFor={`${fieldId}-region`}>{t('Region')}</Label>
                  <Select
                    items={regionOptions}
                    value={region}
                    onValueChange={(value) => {
                      if (value && value !== region) {
                        setRegion(value)
                        setKey('')
                      }
                    }}
                    disabled={saving}
                  >
                    <SelectTrigger
                      id={`${fieldId}-region`}
                      className='w-full sm:min-w-28'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent
                      className='domestic-channel-popup'
                      alignItemWithTrigger={false}
                    >
                      {regionOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className='grid gap-2'>
                <span className='font-medium'>{t('Base URL')}</span>
                <output className='bg-muted text-muted-foreground border-border min-h-8 rounded-lg border px-2.5 py-1.5 text-xs break-all'>
                  {baseURL}
                </output>
              </div>
            </div>
            <label className='grid gap-2 font-medium'>
              {t('API Key')}
              <Input
                type='password'
                autoComplete='new-password'
                spellCheck={false}
                value={key}
                required={keyRequired}
                placeholder={
                  keyRequired
                    ? t('Enter API Key')
                    : t('Leave blank to keep the existing key')
                }
                onChange={(event) => setKey(event.target.value)}
              />
            </label>
            <div className='grid gap-2'>
              <div className='flex items-center justify-between gap-2'>
                <Label htmlFor={`${fieldId}-models`}>{t('Models')}</Label>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={!canDiscover || discovery.status === 'loading'}
                  onClick={() => void discovery.fetch()}
                >
                  <RefreshCw aria-hidden='true' />
                  {discovery.status === 'loading'
                    ? t('Loading…')
                    : t('Fetch Models')}
                </Button>
              </div>
              <Input
                id={`${fieldId}-models`}
                value={models}
                onChange={(event) => setModels(event.target.value)}
                placeholder={
                  preset === 'tokenhub' ? 'kimi-k3.1-pro' : undefined
                }
                required
              />
              {discovery.status === 'error' && (
                <p role='alert' className='text-destructive'>
                  {getServerErrorMessage(discovery.error)}
                </p>
              )}
              {discovery.status === 'success' && (
                <UpstreamModelSelection
                  models={discovery.models}
                  selected={selectedModels}
                  existingModels={parseModelsString(channel?.models ?? '')}
                  onChange={(items) => setModels(formatModelsArray(items))}
                  showChanges={false}
                />
              )}
            </div>
            <details className='border-t pt-3'>
              <summary className='text-muted-foreground cursor-pointer font-medium'>
                {t('Advanced Settings')}
              </summary>
              <div className='mt-4 grid gap-3'>
                <label className='grid gap-2'>
                  {t('Groups')}
                  <Input
                    name='group'
                    defaultValue={channel?.group || 'default'}
                  />
                </label>
                <label className='grid gap-2'>
                  {t('Model Mapping')}
                  <Textarea
                    name='mapping'
                    defaultValue={channel?.model_mapping ?? ''}
                    placeholder='{"kimi-k3.1-pro":"upstream-model-id"}'
                  />
                </label>
                <label className='grid gap-2'>
                  {t('Priority')}
                  <Input
                    type='number'
                    name='priority'
                    defaultValue={channel?.priority ?? 0}
                    min={0}
                    max={2147483647}
                  />
                </label>
              </div>
            </details>
            {error && (
              <p role='alert' className='text-destructive'>
                {error}
              </p>
            )}
          </fieldset>
          <SheetFooter className='bg-muted mt-0 flex-row flex-wrap items-center justify-end gap-2 border-t px-6 py-4'>
            {!channel && (
              <p className='text-muted-foreground me-auto text-xs'>
                {t('New channels stay disabled until you enable them.')}
              </p>
            )}
            <div className='flex flex-wrap justify-end gap-2'>
              <Button
                type='button'
                variant='outline'
                onClick={props.onClose}
                disabled={saving}
              >
                {t('Cancel')}
              </Button>
              <Button type='submit' disabled={saving}>
                {channel ? t('Save changes') : t('Create Channel')}
              </Button>
            </div>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  )
}

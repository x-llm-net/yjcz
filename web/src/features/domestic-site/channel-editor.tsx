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
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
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
import { AdvancedCustomEditorDialog } from '@/features/channels/components/dialogs/advanced-custom-editor-dialog'
import { UpstreamModelSelection } from '@/features/channels/components/upstream-model-selection'
import { CHANNEL_STATUS } from '@/features/channels/constants'
import {
  useChannelModelDiscovery,
  type ChannelModelDiscoveryRequest,
} from '@/features/channels/hooks/use-channel-model-discovery'
import {
  ADVANCED_CUSTOM_MODEL_LIST_PATH,
  advancedCustomConfigUsesRelativeUpstreamPath,
  getAdvancedCustomConverterDefaults,
  hasValidAdvancedCustomModelListRoute,
  parseAdvancedCustomConfig,
  stringifyAdvancedCustomConfig,
  validateAdvancedCustomConfig,
} from '@/features/channels/lib/advanced-custom'
import { parseChannelOtherSettings } from '@/features/channels/lib/channel-utils'
import {
  formatModelsArray,
  parseModelsString,
  validateModelMappingJson,
} from '@/features/channels/lib/model-mapping-validation'
import type {
  AdvancedCustomConfig,
  AdvancedCustomRoute,
  Channel,
} from '@/features/channels/types'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  domesticChannelOptions,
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

const customProtocols = [
  { path: '/v1/chat/completions', label: 'Chat Completions' },
  { path: '/v1/messages', label: 'Messages' },
  { path: '/v1/responses', label: 'Responses' },
  {
    path: '/v1beta/models/{model}:generateContent',
    label: 'Gemini Generate Content',
  },
] as const

function nativeRoute(path: string, baseURL: string): AdvancedCustomRoute {
  const defaults = getAdvancedCustomConverterDefaults('none', path)
  const version = path.split('/')[1]
  let basePath = ''
  try {
    basePath = new URL(baseURL).pathname.replace(/\/+$/, '')
  } catch {
    // The form validates the URL before saving.
  }
  return {
    incoming_path: path,
    ...defaults,
    upstream_path: basePath.endsWith(`/${version}`)
      ? path.slice(version.length + 1)
      : path,
    converter: 'none',
  }
}

function readNativeProtocols(
  config: AdvancedCustomConfig | null,
  baseURL: string
) {
  const routes = config?.advanced_routes ?? []
  if (
    routes.length === 0 ||
    new Set(routes.map((route) => route.incoming_path)).size !== routes.length
  ) {
    return undefined
  }
  const paths: string[] = []
  for (const route of routes) {
    const path = route.incoming_path
    if (
      !path ||
      (path !== ADVANCED_CUSTOM_MODEL_LIST_PATH &&
        !customProtocols.some((protocol) => protocol.path === path))
    ) {
      return undefined
    }
    const expected = nativeRoute(path, baseURL)
    if (
      stringifyAdvancedCustomConfig({ advanced_routes: [route] }) !==
      stringifyAdvancedCustomConfig({ advanced_routes: [expected] })
    ) {
      return undefined
    }
    if (path !== ADVANCED_CUSTOM_MODEL_LIST_PATH) paths.push(path)
  }
  return paths.length ? paths : undefined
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
  const initialSettings = parseChannelOtherSettings(channel?.settings)
  const initialRoutes = initialSettings.advanced_custom
    ? stringifyAdvancedCustomConfig(initialSettings.advanced_custom)
    : ''
  const [advancedRoutes, setAdvancedRoutes] = useState(() =>
    readNativeProtocols(
      initialSettings.advanced_custom ?? null,
      channel?.base_url ?? ''
    )
      ? ''
      : initialRoutes
  )
  const [protocols, setProtocols] = useState<string[]>(
    () =>
      readNativeProtocols(
        initialSettings.advanced_custom ?? null,
        channel?.base_url ?? ''
      ) ?? [customProtocols[0].path]
  )
  const [routesOpen, setRoutesOpen] = useState(false)
  const [enteredURL, setEnteredURL] = useState(channel?.base_url ?? '')
  const providerOptions = domesticChannelOptions
    .filter((value) => value !== 'gateway' || preset === 'gateway')
    .map((value) => ({ value, label: t(domesticChannelPresets[value].label) }))
  const supplierOptions = providerOptions.filter(
    (option) => option.value !== 'gateway' && option.value !== 'custom'
  )
  const customOptions = providerOptions.filter(
    (option) => option.value === 'gateway' || option.value === 'custom'
  )
  const regionOptions = [
    { value: 'guangzhou', label: t('Guangzhou') },
    { value: 'singapore', label: t('Singapore') },
  ] as const
  const custom = preset === 'custom'
  const editableURL = custom || preset === 'gateway'
  const regionChanged = preset === 'tokenhub' && region !== initialRegion
  const presetURL =
    preset === 'tokenhub' && region === 'singapore'
      ? tokenHubSingaporeURL
      : configuration.baseURL
  const defaultURL = regionChanged ? presetURL : channel?.base_url || presetURL
  const baseURL = (editableURL ? enteredURL.trim() : defaultURL).replace(
    /\/+$/,
    ''
  )
  const changedURL =
    editableURL &&
    baseURL !== (channel?.base_url ?? '').trim().replace(/\/+$/, '')
  const keyRequired = !channel || regionChanged || changedURL
  const validKey = preset !== 'tokenhub' || !key.includes('|')
  const routes = useMemo(
    () =>
      advancedRoutes ||
      stringifyAdvancedCustomConfig({
        advanced_routes: protocols.length
          ? [...protocols, ADVANCED_CUSTOM_MODEL_LIST_PATH].map((path) =>
              nativeRoute(path, baseURL)
            )
          : [],
      }),
    [advancedRoutes, baseURL, protocols]
  )
  const parsedRoutes = useMemo(
    () => parseAdvancedCustomConfig(routes),
    [routes]
  )
  const needsBaseURL =
    !custom || advancedCustomConfigUsesRelativeUpstreamPath(parsedRoutes)
  const supportsModelList = custom
    ? hasValidAdvancedCustomModelListRoute(parsedRoutes)
    : !('fetchModels' in configuration && !configuration.fetchModels)
  const canDiscover =
    supportsModelList &&
    validKey &&
    (!needsBaseURL || baseURL !== '') &&
    (key.trim() !== '' || !keyRequired)
  const routesChanged = custom && routes !== initialRoutes
  const discoveryRequest = useMemo<ChannelModelDiscoveryRequest>(() => {
    if (channel && !keyRequired && !routesChanged && !key.trim()) {
      return { kind: 'saved', channelId: channel.id }
    }
    return {
      kind: 'preview',
      data: {
        base_url: baseURL,
        type: configuration.type,
        ...(key.trim() ? { key: key.trim() } : {}),
        ...(custom ? { advanced_custom: routes, channel_id: channel?.id } : {}),
      },
    }
  }, [
    baseURL,
    channel,
    configuration.type,
    custom,
    key,
    keyRequired,
    routes,
    routesChanged,
  ])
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
    const apiKey = key.trim()
    if (!name || !selectedModels.length || (keyRequired && !apiKey)) {
      setError(t('Please fill in all required fields'))
      return
    }
    if (!validKey) {
      setError(t('Enter a TokenHub API key.'))
      return
    }
    if (custom) {
      const routeError = validateAdvancedCustomConfig(parsedRoutes)
      if (routeError) {
        setError(t(routeError.message))
        return
      }
    }
    if (needsBaseURL && !baseURL) {
      setError(t('Base URL is required for this channel type'))
      return
    }
    const validation = validateModelMappingJson(mapping)
    if (!validation.valid) {
      setError(t(validation.error ?? 'Invalid JSON'))
      return
    }

    setError('')
    setSaving(true)
    const values = {
      name,
      models: formatModelsArray(selectedModels),
      group,
      model_mapping: mapping,
    }
    const routeSettings = custom
      ? {
          settings: routesChanged
            ? JSON.stringify({
                ...initialSettings,
                advanced_custom: parsedRoutes,
              })
            : channel?.settings,
        }
      : {}
    try {
      if (channel) {
        requireServerSuccess(
          await updateChannel(channel.id, {
            ...values,
            type: channel.type,
            ...(editableURL || regionChanged ? { base_url: baseURL } : {}),
            ...routeSettings,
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
              ...routeSettings,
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
            {preset === 'gateway'
              ? t(
                  'Forwards each request to the same API path on the upstream gateway.'
                )
              : t('Choose the models this channel will serve.')}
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
                    setEnteredURL('')
                    setAdvancedRoutes('')
                    setProtocols([customProtocols[0].path])
                    setError('')
                  }
                }}
                disabled={!!channel || saving}
              >
                <SelectTrigger id={`${fieldId}-provider`} className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent
                  className='domestic-channel-popup max-h-[min(var(--available-height),24rem)]'
                  alignItemWithTrigger={false}
                >
                  <SelectGroup className='p-0'>
                    {supplierOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  <SelectSeparator />
                  <SelectGroup className='p-0'>
                    {customOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <label className='grid gap-2 font-medium'>
              {t('Channel Name')}
              <Input name='name' defaultValue={channel?.name} required />
            </label>
            <div
              className={
                preset === 'tokenhub'
                  ? 'grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)]'
                  : 'grid gap-3'
              }
            >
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
              {editableURL ? (
                <div className='grid gap-2'>
                  <Label htmlFor={`${fieldId}-base-url`}>{t('Base URL')}</Label>
                  <Input
                    id={`${fieldId}-base-url`}
                    type='url'
                    value={enteredURL}
                    required={needsBaseURL}
                    placeholder='https://api.example.com'
                    aria-describedby={
                      preset === 'gateway'
                        ? `${fieldId}-gateway-url`
                        : undefined
                    }
                    onChange={(event) => setEnteredURL(event.target.value)}
                  />
                  {preset === 'gateway' && (
                    <span
                      id={`${fieldId}-gateway-url`}
                      className='text-muted-foreground text-xs font-normal'
                    >
                      {t(
                        'Enter the gateway address without /v1. Test each endpoint you plan to offer.'
                      )}
                    </span>
                  )}
                </div>
              ) : null}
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
                    ? t(
                        'keyPrompt' in configuration
                          ? configuration.keyPrompt
                          : 'Enter API Key'
                      )
                    : t('Leave blank to keep the existing key')
                }
                onChange={(event) => setKey(event.target.value)}
              />
            </label>
            {custom && (
              <fieldset className='grid gap-2'>
                <legend className='mb-2 font-medium'>
                  {t('Supported protocols')}
                </legend>
                {advancedRoutes ? (
                  <p className='text-muted-foreground text-sm'>
                    {t('Advanced forwarding rules are configured.')}
                  </p>
                ) : (
                  customProtocols.map(({ path, label }) => {
                    const enabled = protocols.includes(path)
                    return (
                      <label
                        key={path}
                        className='flex cursor-pointer gap-2 rounded-lg border p-2.5'
                      >
                        <Checkbox
                          checked={enabled}
                          onCheckedChange={(checked) =>
                            setProtocols((current) =>
                              checked
                                ? [...current, path]
                                : current.filter((value) => value !== path)
                            )
                          }
                        />
                        <span className='grid min-w-0 gap-1'>
                          <span className='font-medium'>{label}</span>
                          {enabled && baseURL && (
                            <span className='text-muted-foreground text-xs break-all'>
                              {baseURL.split(/[?#]/, 1)[0]}
                              {nativeRoute(path, baseURL).upstream_path}
                            </span>
                          )}
                        </span>
                      </label>
                    )
                  })
                )}
              </fieldset>
            )}
            <div className='grid gap-2'>
              <div className='flex items-center justify-between gap-2'>
                <Label htmlFor={`${fieldId}-models`}>{t('Models')}</Label>
                {supportsModelList && (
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
                )}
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
                {custom && (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='justify-self-start'
                    onClick={() => setRoutesOpen(true)}
                  >
                    {t('Advanced forwarding rules')}
                  </Button>
                )}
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
                {channel ? t('Save changes') : t('Create and test')}
              </Button>
            </div>
          </SheetFooter>
        </form>
      </SheetContent>
      {routesOpen && (
        <AdvancedCustomEditorDialog
          open
          showOptionalSettings={false}
          value={routes}
          onOpenChange={setRoutesOpen}
          onSave={(value) => {
            const next = readNativeProtocols(
              parseAdvancedCustomConfig(value),
              baseURL
            )
            if (next) setProtocols(next)
            setAdvancedRoutes(next ? '' : value)
          }}
        />
      )}
    </Sheet>
  )
}

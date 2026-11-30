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
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'

import {
  PlaygroundRequestDetails,
  PlaygroundUsageLink,
} from './playground-request-details'
import type { PublicModel } from './public-models'
import {
  normalizeTaskId,
  readGatewayRequestId,
  taskIdMaxBytes,
} from './request-id'

type GeneratedImage = { url?: string; b64_json?: string }
type ImageResult = { sources: string[]; requestId?: string }
type VideoTask = {
  id: string
  state?: 'queued' | 'processing' | 'completed' | 'failed'
}
function imageSource(image: GeneratedImage) {
  const data = image.b64_json
  if (typeof data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    const types = [
      ['iVBORw0KGgo', 'image/png'],
      ['/9j/', 'image/jpeg'],
      ['UklGR', 'image/webp'],
      ['R0lGOD', 'image/gif'],
    ]
    const mime = types.find(([prefix]) => data.startsWith(prefix))?.[1]
    if (mime) return `data:${mime};base64,${data}`
  }
  if (typeof image.url === 'string' && image.url.trim()) {
    try {
      const url = new URL(image.url, location.origin)
      if (
        (url.protocol === 'https:' ||
          (url.origin === location.origin && url.protocol === 'http:')) &&
        !url.username &&
        !url.password
      ) {
        return url.href
      }
    } catch {
      return undefined
    }
  }
  return undefined
}
function videoState(value: unknown): NonNullable<VideoTask['state']> {
  switch (value) {
    case 'queued':
      return 'queued'
    case 'in_progress':
      return 'processing'
    case 'completed':
      return 'completed'
    case 'failed':
    case 'cancelled':
    case 'canceled':
      return 'failed'
    default:
      throw new Error('Unknown video state')
  }
}
async function mediaRequest(
  path: string,
  key: string,
  signal: AbortSignal,
  body?: Record<string, unknown>
) {
  const headers = new Headers({ Authorization: `Bearer ${key}` })
  if (body) headers.set('Content-Type', 'application/json')
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
    redirect: 'error',
    mode: 'same-origin',
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('Media request failed')
  return response
}
export function MediaPlayground(props: {
  model: PublicModel
  kind: 'image' | 'video'
  apiKey: string
  liveReady: boolean
}) {
  const { t } = useTranslation()
  const [prompt, setPrompt] = useState('')
  const [seconds, setSeconds] = useState('5'),
    [size, setSize] = useState('768P')
  const [imageSize, setImageSize] = useState('2K')
  const [task, setTask] = useState<VideoTask>()
  const [taskToLookUp, setTaskToLookUp] = useState('')
  const [imageResult, setImageResult] = useState<ImageResult>(),
    [video, setVideo] = useState('')
  const [error, setError] = useState<'post' | 'result'>()
  const [busy, setBusy] = useState(false),
    [attempt, setAttempt] = useState(0)
  const post = useRef<AbortController | null>(null)
  const taskOwner = useRef('')
  const taskId = task?.id
  const taskUsageId = normalizeTaskId(taskId)
  const lookupId = normalizeTaskId(taskToLookUp)
  const apiKey = props.apiKey.trim()
  const leaf = props.model.id.split('/').at(-1)?.toLowerCase()
  const seedream =
    props.kind === 'image' && leaf === 'doubao-seedream-5-0-pro-260628'
  const h3 =
    props.kind === 'video' &&
    (leaf === 'minimax-h3' || leaf === 'minimax-h3-max')
  const max = leaf === 'minimax-h3-max'
  const minimum = max ? 5 : 4
  const allowedSizes = max ? ['480P', '768P'] : ['768P', '2K']
  const valid =
    !h3 ||
    (Number.isInteger(Number(seconds)) &&
      Number(seconds) >= minimum &&
      Number(seconds) <= 15 &&
      allowedSizes.includes(size))
  const allowed = !!apiKey && props.liveReady
  const priceUnavailable = props.model.record.pricing_available === false
  const canGenerate = allowed && valid && !priceUnavailable && !!prompt.trim()
  useEffect(
    () => () => {
      post.current?.abort()
    },
    []
  )
  useEffect(() => {
    if (!video) return
    return () => URL.revokeObjectURL(video)
  }, [video])
  useEffect(() => {
    if (!taskId || !taskOwner.current) return
    const submittedKey = taskOwner.current
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout>
    const id = taskId
    const path = `/v1/videos/${encodeURIComponent(id)}`
    async function poll() {
      try {
        const details = await (
          await mediaRequest(path, submittedKey, signal)
        ).json()
        if (signal.aborted) return
        const state = videoState(details.status)
        setTask({ id, state })
        if (state === 'failed') {
          setBusy(false)
          return
        }
        if (state !== 'completed') {
          timer = setTimeout(() => void poll(), 2500)
          return
        }
        const result = await mediaRequest(
          `${path}/content`,
          submittedKey,
          signal
        )
        const blob = await result.blob()
        if (signal.aborted) return
        if (
          !blob.size ||
          (blob.type &&
            !blob.type.startsWith('video/') &&
            blob.type !== 'application/octet-stream')
        ) {
          throw new Error('Expected video content')
        }
        setVideo(
          URL.createObjectURL(
            blob.type.startsWith('video/')
              ? blob
              : new Blob([blob], { type: 'video/mp4' })
          )
        )
        setBusy(false)
      } catch {
        if (!signal.aborted) {
          setError('result')
          setBusy(false)
        }
      }
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [taskId, attempt])
  function lookUpVideo(event: FormEvent) {
    event.preventDefault()
    if (!lookupId || !allowed || busy || post.current) return
    taskOwner.current = apiKey
    setError(undefined)
    setVideo('')
    setBusy(true)
    setTask({ id: lookupId })
    setAttempt((value) => value + 1)
  }
  async function generate(event: FormEvent) {
    event.preventDefault()
    if (!canGenerate || post.current || busy) return
    const controller = new AbortController()
    post.current = controller
    setError(undefined)
    setTask(undefined)
    setVideo('')
    setImageResult(undefined)
    setBusy(true)
    const image = props.kind === 'image'
    const body: Record<string, unknown> = {
      model: props.model.id,
      prompt: prompt.trim(),
    }
    if (h3) {
      body.size = size
      body.seconds = Number(seconds)
      body.metadata = { aigc_watermark: true }
    }
    if (seedream) {
      body.size = imageSize
      body.response_format = 'b64_json'
      body.watermark = true
    }
    let submitted = false
    try {
      const response = await mediaRequest(
        image ? '/v1/images/generations' : '/v1/videos',
        apiKey,
        controller.signal,
        body
      )
      submitted = true
      const data = await response.json()
      if (controller.signal.aborted) return
      if (image) {
        const list = Array.isArray(data.data)
          ? (data.data as GeneratedImage[]).flatMap(
              (item) => (item && imageSource(item)) || []
            )
          : []
        if (!list.length) throw new Error('Missing images')
        setImageResult({
          sources: list,
          requestId: readGatewayRequestId(response.headers),
        })
        setBusy(false)
      } else {
        if (
          typeof data.id !== 'string' ||
          !data.id.trim() ||
          data.id === '.' ||
          data.id === '..'
        ) {
          throw new Error('Missing task ID')
        }
        taskOwner.current = apiKey
        setTask({ id: data.id, state: 'queued' })
        setAttempt((a) => a + 1)
      }
    } catch {
      if (!controller.signal.aborted) {
        setError(submitted ? 'result' : 'post')
        setBusy(false)
      }
    } finally {
      if (post.current === controller) post.current = null
    }
  }
  const statuses = {
    queued: t('Queued'),
    processing: t('Processing'),
    completed: t('Completed'),
    failed: t('Failed'),
  }
  return (
    <section className='domestic-play-chat' data-media={props.kind}>
      <Collapsible>
        <header className='domestic-play-chat-head'>
          <strong>{props.model.name}</strong>
          {props.kind === 'video' && (
            <CollapsibleTrigger
              render={<Button type='button' variant='outline' size='sm' />}
            >
              {t('Look up a video task')}
            </CollapsibleTrigger>
          )}
        </header>
        {props.kind === 'video' && (
          <CollapsibleContent>
            <form className='border-b px-5 py-3' onSubmit={lookUpVideo}>
              <FieldGroup className='gap-2 sm:flex-row sm:items-start'>
                <Field className='min-w-0 flex-1 gap-1'>
                  <FieldLabel htmlFor='domestic-video-lookup-id'>
                    {t('Task ID')}
                  </FieldLabel>
                  <Input
                    id='domestic-video-lookup-id'
                    aria-describedby='domestic-video-lookup-help'
                    autoComplete='off'
                    spellCheck={false}
                    maxLength={taskIdMaxBytes}
                    placeholder='task_…'
                    required
                    value={taskToLookUp}
                    onChange={(event) => setTaskToLookUp(event.target.value)}
                  />
                  <FieldDescription id='domestic-video-lookup-help'>
                    {t('Use the project API key that submitted this task.')}
                  </FieldDescription>
                </Field>
                <Button
                  type='submit'
                  className='self-start sm:mt-6'
                  disabled={!lookupId || !allowed || busy}
                >
                  {t('Search')}
                </Button>
              </FieldGroup>
            </form>
          </CollapsibleContent>
        )}
      </Collapsible>
      <div className='domestic-play-log' aria-live='polite'>
        {task && !task.state && busy && <p>{t('Processing')}</p>}
        {task?.state && (
          <p>
            {t('Task ID')} <code className='break-all'>{task.id}</code> ·{' '}
            {statuses[task.state]}{' '}
            <CopyButton value={task.id} aria-label={t('Copy to clipboard')} />{' '}
            {taskUsageId && (
              <PlaygroundUsageLink param='task_id' id={taskUsageId} />
            )}
          </p>
        )}
        {imageResult?.sources.map((src) => (
          <figure key={src} className='relative w-fit max-w-full'>
            <img
              src={src}
              alt={t('Generated image')}
              referrerPolicy='no-referrer'
              className='block h-auto max-h-96 w-auto max-w-full'
              onError={() => setError('result')}
            />
            <figcaption className='pointer-events-none absolute start-2 bottom-2'>
              <Badge className='bg-black/90 text-white'>
                {t('AI-generated')}
              </Badge>
            </figcaption>
          </figure>
        ))}
        {imageResult?.requestId && (
          <PlaygroundRequestDetails requestId={imageResult.requestId} />
        )}
        {video && (
          <figure className='flex w-fit max-w-full flex-col gap-2'>
            <figcaption>
              <Badge variant='secondary'>{t('AI-generated')}</Badge>
            </figcaption>
            <video
              controls
              playsInline
              src={video}
              aria-label={t('Video')}
              className='max-h-96 max-w-full'
              onError={() => setError('result')}
            />
          </figure>
        )}
        {error && (
          <p className='domestic-play-notice' role='alert'>
            {error === 'post'
              ? t('Could not submit the generation request.')
              : t('Could not load the generated media.')}
          </p>
        )}
        {error === 'result' && task?.state && (
          <Button
            type='button'
            variant='outline'
            disabled={busy}
            onClick={() => {
              setBusy(true)
              setError(undefined)
              setAttempt((a) => a + 1)
            }}
          >
            {t('Resume video lookup')}
          </Button>
        )}
      </div>
      <form className='domestic-play-composer' onSubmit={generate}>
        <label className='grid gap-1'>
          {t('Prompt')}
          <Textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            required
          />
        </label>
        {seedream && (
          <label className='mt-2 block'>
            {t('Image size')}
            <NativeSelect
              value={imageSize}
              onChange={(e) => setImageSize(e.target.value)}
            >
              {['1K', '1.5K', '2K'].map((item) => (
                <NativeSelectOption key={item} value={item}>
                  {item}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        )}
        {h3 && (
          <div className='mt-2 flex flex-wrap gap-3'>
            <label>
              {t('Video resolution')}
              <NativeSelect
                value={size}
                onChange={(e) => setSize(e.target.value)}
              >
                {allowedSizes.map((item) => (
                  <NativeSelectOption key={item} value={item}>
                    {item}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <label>
              {t('Duration (seconds)')}
              <Input
                className='w-24'
                type='number'
                step='1'
                min={minimum}
                max={15}
                value={seconds}
                onChange={(e) => setSeconds(e.target.value)}
              />
            </label>
          </div>
        )}
        <div className='domestic-play-actions'>
          {priceUnavailable && (
            <small role='status'>{t('Pricing unavailable')}</small>
          )}
          <Button type='submit' disabled={!canGenerate || busy}>
            {busy ? t('Processing') : t('Generate')}
          </Button>
        </div>
      </form>
    </section>
  )
}

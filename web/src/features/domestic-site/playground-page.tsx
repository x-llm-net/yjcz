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
import { ArrowUp, MessageSquare, RotateCcw, Square } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { getLobeIcon } from '@/lib/lobe-icon'

import { MediaPlayground } from './media-playground'
import { PlaygroundRequestDetails } from './playground-request-details'
import {
  publicPlaygroundModes,
  publicPreview,
  publicTextEndpoint,
  usePublicModels,
  type PublicModel,
} from './public-models'
import { readGatewayRequestId } from './request-id'

import './playground-page.css'

type Mode = 'demo' | 'live'
type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  requestId?: string
}

export function DomesticPlaygroundPage(props: { initialModelId?: string }) {
  const { t } = useTranslation()
  const catalog = usePublicModels()
  const [mode, setMode] = useState<Mode>('demo')
  const [key, setKey] = useState('')
  const [chosen, setChosen] = useState(props.initialModelId ?? '')
  const [preferredKind, setPreferredKind] = useState<
    'text' | 'image' | 'video'
  >('text')
  const sample = catalog.preview || catalog.loading || Boolean(catalog.error)
  const models = (sample ? publicPreview : catalog.models).filter(
    (entry) =>
      entry.record.pricing_available !== false &&
      publicPlaygroundModes(entry.record.supported_endpoint_types).length > 0
  )
  const model = chosen ? models.find((entry) => entry.id === chosen) : models[0]
  const kinds = publicPlaygroundModes(model?.record.supported_endpoint_types)
  const kind = kinds.includes(preferredKind) ? preferredKind : kinds[0]
  const media = kind === 'image' || kind === 'video'
  const liveReady = !sample && Boolean(model)
  const modality = {
    text: t('Text'),
    image: t('Image'),
    video: t('Video'),
  }
  const settings = t('Model settings')

  return (
    <main className='domestic-play'>
      <header className='domestic-play-title'>
        <h1>{t('Model playground', { defaultValue: '模型体验' })}</h1>
        <a href='/portal/models'>
          {t('Explore models', { defaultValue: '浏览模型广场' })} ↗
        </a>
      </header>
      <div className='domestic-play-panel'>
        <aside className='domestic-play-settings' aria-label={settings}>
          <h2>{settings}</h2>
          <label htmlFor='domestic-play-model'>
            {t('Model', { defaultValue: '模型' })}
          </label>
          <NativeSelect
            id='domestic-play-model'
            className='domestic-play-select'
            value={model?.id ?? ''}
            onChange={(event) => {
              setChosen(event.target.value)
              setPreferredKind('text')
            }}
          >
            {!model && (
              <NativeSelectOption value=''>
                {catalog.loading
                  ? t('Loading live models…')
                  : t('Select model')}
              </NativeSelectOption>
            )}
            {models.map((entry) => (
              <NativeSelectOption key={entry.id} value={entry.id}>
                {entry.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {kinds.length > 1 && (
            <>
              <label htmlFor='domestic-play-kind'>{t('Output modality')}</label>
              <NativeSelect
                id='domestic-play-kind'
                className='domestic-play-select'
                value={kind}
                onChange={(event) => {
                  const next = kinds.find(
                    (value) => value === event.target.value
                  )
                  if (next) setPreferredKind(next)
                }}
              >
                {kinds.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {modality[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </>
          )}
          {!media && (
            <>
              <label htmlFor='domestic-play-mode'>{t('Connection mode')}</label>
              <NativeSelect
                id='domestic-play-mode'
                className='domestic-play-select'
                value={mode}
                onChange={(event) => {
                  setMode(event.target.value === 'live' ? 'live' : 'demo')
                  setKey('')
                }}
              >
                <NativeSelectOption value='demo'>
                  {t('Local demo')}
                </NativeSelectOption>
                <NativeSelectOption value='live'>
                  {t('Live API')}
                </NativeSelectOption>
              </NativeSelect>
            </>
          )}
          {!media && mode === 'demo' ? (
            <p>
              {t(
                'Demo replies are generated locally. No model request is sent.',
                { defaultValue: '演示回复在浏览器内生成，无需密钥。' }
              )}
            </p>
          ) : (
            <>
              <label htmlFor='domestic-play-key'>
                {t('API key', { defaultValue: 'API 密钥' })}
              </label>
              <Input
                id='domestic-play-key'
                name='domestic-play-key'
                autoComplete='off'
                type='password'
                placeholder='sk-…'
                value={key}
                onChange={(event) => setKey(event.target.value)}
              />
              <p>
                {media
                  ? t(
                      'Generation is charged to the project linked to this key.'
                    )
                  : t(
                      'The key is used only for this page and is sent to this site when you send a message.'
                    )}{' '}
                <a
                  className='font-medium underline underline-offset-2'
                  href='/portal/account/keys'
                >
                  {t('API Keys')}
                </a>
              </p>
              {!liveReady && (
                <div className='domestic-play-info' role='status'>
                  {catalog.loading
                    ? t('Loading live models…', {
                        defaultValue: '正在加载已上架模型…',
                      })
                    : t(
                        'No live chat models are available. Use the local demo or refresh the model list.',
                        {
                          defaultValue:
                            '暂未取到已上架的对话模型。可使用本地演示或刷新模型列表。',
                        }
                      )}
                  {!catalog.loading && (
                    <Button
                      size='sm'
                      type='button'
                      variant='outline'
                      onClick={() => void catalog.retry()}
                    >
                      {t('Refresh models', { defaultValue: '刷新模型列表' })}
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
          {chosen && !model && !catalog.loading && (
            <p role='status'>
              {catalog.models.some(
                (entry) =>
                  entry.id === chosen &&
                  entry.record.pricing_available === false
              )
                ? t('Pricing unavailable')
                : t('This model is currently unavailable in the playground.')}
            </p>
          )}
        </aside>
        {model && media ? (
          <MediaPlayground
            key={JSON.stringify([kind, model.id])}
            model={model}
            kind={kind}
            apiKey={key}
            liveReady={liveReady}
          />
        ) : (
          <ChatSession
            key={JSON.stringify([mode, model?.id])}
            model={model}
            mode={mode}
            apiKey={key}
            liveReady={liveReady}
          />
        )}
      </div>
    </main>
  )
}

function responsesText(output: unknown) {
  if (!Array.isArray(output)) return ''
  const text: string[] = []
  for (const item of output) {
    if (
      item?.type !== 'message' ||
      item.role !== 'assistant' ||
      !Array.isArray(item.content)
    ) {
      continue
    }
    for (const part of item.content) {
      if (part?.type === 'output_text' && typeof part.text === 'string') {
        text.push(part.text)
      }
    }
  }
  return text.join('')
}

function ChatSession(props: {
  model?: PublicModel
  mode: Mode
  apiKey: string
  liveReady: boolean
}) {
  const { t } = useTranslation()
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const endpoint = publicTextEndpoint(
    props.model?.record.supported_endpoint_types
  )
  const request = useRef<AbortController | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages, busy, notice])

  async function send(event: FormEvent) {
    event.preventDefault()
    if (request.current || !draft.trim() || !props.model || !endpoint) return
    if (props.mode === 'live' && (!props.apiKey.trim() || !props.liveReady)) {
      return
    }
    const outbound: Message[] = [
      ...messages,
      { id: crypto.randomUUID(), role: 'user', content: draft.trim() },
    ]
    setNotice('')
    setDraft('')
    if (props.mode === 'demo') {
      setMessages([
        ...outbound,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: t(
            'Local demo reply · I received “{{text}}”. Select Live API to ask the model for an answer.',
            {
              defaultValue:
                '本地演示回复 · 已收到“{{text}}”。切换到真实 API 即可获得模型回答。',
              text: draft.trim(),
            }
          ),
        },
      ])
      return
    }
    const controller = new AbortController()
    request.current = controller
    setMessages(outbound)
    setBusy(true)
    try {
      const history = outbound.map(({ role, content }) => ({ role, content }))
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${props.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: props.model.id,
          ...(endpoint === '/v1/responses'
            ? { input: history }
            : { messages: history }),
          stream: false,
        }),
      })
      if (!response.ok) {
        throw new Error(
          t(
            'Request failed (HTTP {{status}}). Check your key, model access, and balance.',
            {
              defaultValue:
                '请求失败（HTTP {{status}}），请核对密钥、模型权限及余额。',
              status: response.status,
            }
          )
        )
      }
      const data = await response.json()
      const content =
        endpoint === '/v1/responses'
          ? responsesText(data?.output)
          : data?.choices?.[0]?.message?.content
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error(
          t('The API returned no text reply.', {
            defaultValue: 'API 未返回可显示的文本回复。',
          })
        )
      }
      if (!controller.signal.aborted) {
        setMessages([
          ...outbound,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content,
            requestId: readGatewayRequestId(response.headers),
          },
        ])
      }
    } catch (error) {
      if (controller.signal.aborted) return
      setMessages(outbound.slice(0, -1))
      setDraft(draft.trim())
      setNotice(
        error instanceof TypeError || !(error instanceof Error)
          ? t('Could not reach the API. Check the connection and try again.', {
              defaultValue: '暂时无法连接 API，请检查网络后重试。',
            })
          : error.message
      )
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setBusy(false)
      }
    }
  }

  function stop() {
    request.current?.abort()
    request.current = null
    setBusy(false)
    setDraft(messages.at(-1)?.content ?? '')
    setMessages(messages.slice(0, -1))
    setNotice(
      t('Stopped waiting for the reply.', { defaultValue: '已停止等待回复。' })
    )
  }

  return (
    <section
      className='domestic-play-chat'
      aria-label={t('Conversation', { defaultValue: '对话' })}
    >
      <header className='domestic-play-chat-head'>
        <strong>
          {props.model ? (
            getLobeIcon(props.model.family.icon, 21)
          ) : (
            <MessageSquare size={20} />
          )}{' '}
          {props.model?.name ?? t('Conversation', { defaultValue: '对话' })}
        </strong>
        <Button
          type='button'
          size='sm'
          variant='ghost'
          disabled={busy || (!messages.length && !draft && !notice)}
          onClick={() => {
            setMessages([])
            setDraft('')
            setNotice('')
            composer.current?.focus()
          }}
        >
          <RotateCcw size={15} />
          {t('New conversation', { defaultValue: '新对话' })}
        </Button>
      </header>
      <div
        className='domestic-play-log'
        ref={log}
        role='log'
        aria-live='polite'
        aria-relevant='additions'
      >
        {!messages.length && (
          <div className='domestic-play-empty'>
            <div className='domestic-play-mark'>
              {props.model ? (
                getLobeIcon(props.model.family.icon, 37)
              ) : (
                <MessageSquare size={36} />
              )}
            </div>
            <h2>{t('Start a conversation', { defaultValue: '开始对话' })}</h2>
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                setDraft(
                  t('Explain how a language model generates its next token.', {
                    defaultValue: '语言模型如何生成下一个 token？',
                  })
                )
                composer.current?.focus()
              }}
            >
              {t('Try a sample question', { defaultValue: '试试示例问题' })}
            </Button>
          </div>
        )}
        {messages.map((message) => (
          <article
            key={message.id}
            className='domestic-play-message'
            data-role={message.role}
          >
            <div className='flex flex-wrap items-baseline gap-x-2'>
              <strong>
                {message.role === 'user'
                  ? t('You', { defaultValue: '你' })
                  : props.model?.name}
              </strong>
              {props.mode === 'live' && message.role === 'assistant' && (
                <Badge variant='secondary'>{t('AI-generated')}</Badge>
              )}
            </div>
            <p>{message.content}</p>
            {message.requestId && (
              <PlaygroundRequestDetails requestId={message.requestId} />
            )}
          </article>
        ))}
        {busy && (
          <p role='status'>
            {t('Waiting for the model…', { defaultValue: '等待模型回复…' })}
          </p>
        )}
      </div>
      <form className='domestic-play-composer' onSubmit={send}>
        {notice && (
          <p className='domestic-play-notice' role='status'>
            {notice}
          </p>
        )}
        <label className='sr-only' htmlFor='domestic-play-message'>
          {t('Your message', { defaultValue: '你的消息' })}
        </label>
        <Textarea
          ref={composer}
          id='domestic-play-message'
          placeholder={t('Write a message…', { defaultValue: '输入消息…' })}
          disabled={busy}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className='domestic-play-actions'>
          <small>
            {props.mode === 'demo'
              ? t('Local demo', { defaultValue: '本地演示' })
              : endpoint}
          </small>
          {busy ? (
            <Button type='button' onClick={stop} variant='outline'>
              <Square size={13} />
              {t('Stop', { defaultValue: '停止' })}
            </Button>
          ) : (
            <Button
              type='submit'
              disabled={
                !props.model ||
                !endpoint ||
                !draft.trim() ||
                (props.mode === 'live' &&
                  (!props.apiKey.trim() || !props.liveReady))
              }
            >
              <ArrowUp size={15} />
              {t('Send', { defaultValue: '发送' })}
            </Button>
          )}
        </div>
      </form>
    </section>
  )
}

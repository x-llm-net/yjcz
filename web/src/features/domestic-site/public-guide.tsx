import { ArrowRight, Check, Copy } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Accordion,
  AccordionItem,
  AccordionContent,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Markdown } from '@/components/ui/markdown'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useStatus } from '@/hooks/use-status'

import { modelHref, type PublicModel } from './public-models'

const geminiPath = '/v1beta/models/{model}:generateContent'
const geminiStreamPath = '/v1beta/models/{model}:streamGenerateContent'
const exampleLanguages = ['cURL', 'Python', 'JavaScript'] as const

const guideProtocols = [
  { type: 'openai-video', path: '/v1/videos' },
  { type: 'image-generation', path: '/v1/images/generations' },
  { type: 'openai', path: '/v1/chat/completions' },
  { type: 'openai-chat', path: '/v1/chat/completions' },
  { type: 'openai-response', path: '/v1/responses' },
  { type: 'anthropic', path: '/v1/messages' },
  { type: 'gemini', path: geminiPath },
  { type: 'embeddings', path: '/v1/embeddings' },
  { type: 'jina-rerank', path: '/v1/rerank' },
  { type: 'openai-response-compact', path: '/v1/responses/compact' },
] as const

function guideEndpoints(model?: PublicModel) {
  const advertised = model?.record.supported_endpoint_types
  return [
    ...new Set(
      guideProtocols
        .filter(({ type }) => advertised?.includes(type))
        .map(({ path }) =>
          path === geminiPath && model?.record.gemini_stream_only
            ? geminiStreamPath
            : path
        )
    ),
  ]
}

function GuideStep(props: {
  number: number
  title: string
  children: ReactNode
}) {
  return (
    <div className='dp-guide-step'>
      <span>{props.number}</span>
      <div>
        <h3>{props.title}</h3>
        {props.children}
      </div>
    </div>
  )
}

function GuideLink(props: { href: string; children: ReactNode }) {
  return (
    <a href={props.href}>
      {props.children}
      <ArrowRight size={14} aria-hidden='true' />
    </a>
  )
}

export function PublicGuide(props: {
  models: PublicModel[]
  model?: PublicModel
  preview: boolean
}) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const publishedFaq = new Map<string, { question: string; answer: string }>()
  if (
    !props.model &&
    status?.faq_enabled !== false &&
    Array.isArray(status?.faq)
  ) {
    for (const item of status.faq) {
      const question =
        typeof item?.question === 'string' ? item.question.trim() : ''
      const answer = typeof item?.answer === 'string' ? item.answer : ''
      if (question && answer.trim()) {
        publishedFaq.set(JSON.stringify([question, answer]), {
          question,
          answer,
        })
      }
    }
  }
  const { copiedText, copyToClipboard } = useCopyToClipboard()
  const search = new URLSearchParams(window.location.search)
  const [language, setLanguage] = useState(
    () =>
      exampleLanguages.find((value) => value === search.get('language')) ??
      'cURL'
  )
  const [selected, setSelected] = useState(() => search.get('model') ?? '')
  const [selectedProtocol, setSelectedProtocol] = useState(
    () => search.get('endpoint') ?? ''
  )
  const [streaming, setStreaming] = useState(() => search.get('stream') === '1')
  const streamingId = useId()
  const quickstartRef = useRef<HTMLElement>(null)
  const isReturning = window.location.hash === '#quickstart'
  useEffect(() => {
    // A model guide can mount after the browser handles the fragment.
    if (isReturning) quickstartRef.current?.scrollIntoView()
  }, [isReturning])
  const guideModels = props.models.filter(
    (model) =>
      model.record.pricing_available !== false &&
      guideEndpoints(model).length > 0
  )
  const requestedModel =
    props.model ||
    guideModels.find((m) => m.id === selected) ||
    guideModels.find((m) =>
      m.record.supported_endpoint_types?.every(
        (type) => type !== 'image-generation' && type !== 'openai-video'
      )
    ) ||
    guideModels[0]
  const model =
    requestedModel?.record.pricing_available === false
      ? undefined
      : requestedModel
  const pricingUnavailable =
    !model &&
    (props.model?.record.pricing_available === false ||
      props.models.some((entry) => entry.record.pricing_available === false))
  const seedream = model?.id === 'doubao-seedream-5-0-pro-260628'
  const protocols = guideEndpoints(model)
  const endpoint =
    protocols.find((path) => path === selectedProtocol) ||
    protocols[0] ||
    '/v1/models'
  const configured =
    typeof status?.server_address === 'string'
      ? status.server_address.trim().replace(/\/+$/, '')
      : ''
  const address =
    !props.preview &&
    configured !== 'http://localhost:3000' &&
    /^https?:\/\//i.test(configured) &&
    URL.canParse(configured)
      ? configured
      : window.location.origin
  let payload: Record<string, unknown> | undefined
  const isMessages = endpoint === '/v1/messages'
  const isChat = endpoint === '/v1/chat/completions'
  const isResponses = endpoint === '/v1/responses'
  const isMediaResponse =
    isResponses &&
    (protocols.includes('/v1/videos') ||
      protocols.includes('/v1/images/generations'))
  const canStream = isChat || isMessages || (isResponses && !isMediaResponse)
  const textStream = canStream && streaming
  const geminiStream = endpoint === geminiStreamPath
  const stream = geminiStream || textStream
  const isGemini = endpoint === geminiPath || geminiStream
  const video = endpoint === '/v1/videos'
  const mediaPrompt = 'A river flowing through a forest'
  if (model && video) {
    payload = { model: model.id, prompt: mediaPrompt }
    if (model.id === 'MiniMax-H3') {
      payload.seconds = 5
      payload.size = '768P'
    }
  } else if (model && endpoint === '/v1/images/generations') {
    payload = { model: model.id, prompt: mediaPrompt }
    if (seedream) payload.size = '2K'
  } else if (model && isResponses) {
    payload = {
      model: model.id,
      input: isMediaResponse ? mediaPrompt : 'Hello',
    }
  } else if (model && (isChat || isMessages)) {
    payload = {
      model: model.id,
      messages: [{ role: 'user', content: 'Hello' }],
    }
    if (isMessages) payload.max_tokens = 128
  } else if (model && isGemini) {
    payload = {
      contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
      generationConfig: { maxOutputTokens: 128 },
    }
  } else if (model && endpoint === '/v1/embeddings') {
    payload = { model: model.id, input: 'Hello' }
  } else if (model && endpoint === '/v1/rerank') {
    payload = {
      model: model.id,
      query: 'What is the capital of China?',
      documents: [
        'Beijing is the capital of China.',
        'Shanghai is a coastal city.',
      ],
    }
  } else if (model && endpoint === '/v1/responses/compact') {
    payload = {
      model: model.id,
      input: [
        { role: 'user', content: 'What is the capital of China?' },
        { role: 'assistant', content: 'Beijing.' },
      ],
    }
  }
  if (textStream && payload) payload.stream = true
  const requestPath =
    isGemini && model
      ? endpoint.replace('{model}', encodeURIComponent(model.id))
      : endpoint
  const requestURL = new URL(`${address}${requestPath}`)
  if (geminiStream) requestURL.searchParams.set('alt', 'sse')
  const url = requestURL.href
  const post = Boolean(payload)
  let authHeader = 'Authorization'
  if (isMessages) authHeader = 'x-api-key'
  if (isGemini) authHeader = 'x-goog-api-key'
  const authPrefix = authHeader === 'Authorization' ? 'Bearer ' : ''
  // Model IDs are backend data. Quote embedded JSON for a shell string.
  const payloadJSON = JSON.stringify(payload) || ''
  const payloadQuoted = payloadJSON.replaceAll("'", "'\\''")
  const pythonPayload = textStream
    ? `json.loads(${JSON.stringify(payloadJSON)})`
    : payloadJSON
  const lines: Record<string, string[]> = {
    cURL: [
      `curl${stream ? ' -N' : ''} "${url}" \\`,
      `  -H "${authHeader}: ${authPrefix}\${MODEL_API_KEY}"${post ? ' \\' : ''}`,
      ...(isMessages ? ['  -H "anthropic-version: 2023-06-01" \\'] : []),
      ...(post
        ? [
            '  -H "Content-Type: application/json" \\',
            `  -d '${payloadQuoted}'`,
          ]
        : []),
    ],
    Python: [
      ...(textStream ? ['import json'] : []),
      'import os',
      'import requests',
      '',
      'headers = {',
      `    "${authHeader}": "${authPrefix}" + os.environ["MODEL_API_KEY"],`,
      ...(isMessages ? ['    "anthropic-version": "2023-06-01",'] : []),
      '}',
      post ? 'response = requests.post(' : 'response = requests.get(',
      `    ${JSON.stringify(url)}, headers=headers,`,
      ...(post ? [`    json=${pythonPayload},`] : []),
      ...(stream ? ['    stream=True,'] : []),
      ')',
      'response.raise_for_status()',
      ...(stream
        ? [
            'for line in response.iter_lines():',
            '    if line:',
            '        print(line.decode("utf-8"), flush=True)',
          ]
        : ['print(response.json())']),
    ],
    JavaScript: [
      `const response = await fetch(${JSON.stringify(url)}, {`,
      `  method: "${post ? 'POST' : 'GET'}",`,
      '  headers: {',
      `    "${authHeader}": "${authPrefix}" + process.env.MODEL_API_KEY,`,
      ...(isMessages ? ['    "anthropic-version": "2023-06-01",'] : []),
      ...(post ? ['    "Content-Type": "application/json",'] : []),
      '  },',
      ...(post ? [`  body: JSON.stringify(${payloadJSON}),`] : []),
      '})',
      ...(stream
        ? [
            'if (!response.ok) throw new Error(await response.text())',
            'for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {',
            '  process.stdout.write(chunk)',
            '}',
          ]
        : ['console.log(await response.json())']),
    ],
  }
  // Keep the status check separate so retrying it cannot submit another chargeable task.
  const statusLines: Record<string, string[]> = {
    cURL: [
      `curl "${url}/\${VIDEO_ID}" \\`,
      '  -H "Authorization: Bearer ${MODEL_API_KEY}"',
    ],
    Python: [
      'import os',
      'import requests',
      '',
      'video_id = os.environ["VIDEO_ID"]',
      `response = requests.get(${JSON.stringify(`${url}/`)} + video_id,`,
      '    headers={"Authorization": "Bearer " + os.environ["MODEL_API_KEY"]})',
      'response.raise_for_status()',
      'print(response.json())',
    ],
    JavaScript: [
      `const response = await fetch(${JSON.stringify(`${url}/`)} + encodeURIComponent(process.env.VIDEO_ID), {`,
      '  headers: { Authorization: "Bearer " + process.env.MODEL_API_KEY },',
      '})',
      'console.log(await response.json())',
    ],
  }
  const statusCode = statusLines[language].join('\n')
  const code = lines[language].join('\n')
  const projectSearch = new URLSearchParams()
  if (search.has('project_id')) {
    for (const field of ['account_id', 'project_id']) {
      const value = search.get(field)
      if (value !== null) projectSearch.set(field, value)
    }
  }
  const workspaceSearch = projectSearch.toString()
  const workspaceHref = (page: string) =>
    `/portal/account/${page}${workspaceSearch ? `?${workspaceSearch}` : ''}`
  const keySearch = new URLSearchParams(projectSearch)
  if (model) {
    const guidePath = props.model ? modelHref(props.model.id) : '/portal/docs'
    const selection = new URLSearchParams(projectSearch)
    if (!props.model) selection.set('model', model.id)
    selection.set('endpoint', endpoint)
    if (textStream) selection.set('stream', '1')
    selection.set('language', language)
    const quickstart = `${guidePath}?${selection}#quickstart`
    keySearch.set('return_to', quickstart)
  }
  const keysHref = `/portal/account/keys${keySearch.size ? `?${keySearch}` : ''}`
  return (
    <section ref={quickstartRef} className='dp-guide dp-panel' id='quickstart'>
      <h2>{t('Quick start', { defaultValue: '快速开始' })}</h2>
      {!props.model && (
        <>
          <GuideStep number={1} title={t('Sign up or sign in')}>
            <div className='mt-2 flex flex-wrap gap-x-5 gap-y-2'>
              <GuideLink href='/sign-up?redirect=%2Fportal%2Faccount%2Fidentity'>
                {t('Sign up')}
              </GuideLink>
              <GuideLink href='/sign-in?redirect=%2Fportal%2Faccount%2Fidentity'>
                {t('Sign in')}
              </GuideLink>
            </div>
          </GuideStep>
          <GuideStep number={2} title={t('Review your account type')}>
            <p>
              {t(
                'If you are upgrading to an enterprise account, submit your company details and check the review status here.'
              )}
            </p>
            <GuideLink href='/portal/account/identity'>
              {t('Account type')}
            </GuideLink>
          </GuideStep>
          <GuideStep number={3} title={t('Choose a project')}>
            <p>
              {t(
                'Use the default project or create one for your application. Its keys and usage are tracked together.'
              )}
            </p>
            <GuideLink href={workspaceHref('projects')}>
              {t('Projects')}
            </GuideLink>
          </GuideStep>
        </>
      )}
      <GuideStep
        number={props.model ? 1 : 4}
        title={t('Get a project API key')}
      >
        <p>
          {t(
            'Copy the new key when it appears and save it as MODEL_API_KEY on your server.'
          )}
        </p>
        <GuideLink href={keysHref}>{t('API Keys')}</GuideLink>
      </GuideStep>
      {!props.model && (
        <GuideStep number={5} title={t('Check your balance')}>
          <p>
            {t(
              'Open the recharge page to see your available balance and the top-up options available to your account.'
            )}
          </p>
          <GuideLink href={workspaceHref('recharge')}>
            {t('Recharge')}
          </GuideLink>
        </GuideStep>
      )}
      <GuideStep
        number={props.model ? 2 : 6}
        title={t('Send your first request')}
      >
        <div className='flex flex-wrap items-center gap-x-3 gap-y-2'>
          {!props.model && guideModels.length > 0 && (
            <NativeSelect
              aria-label={t('Model')}
              value={model?.id}
              onChange={(e) => {
                setSelected(e.target.value)
                setSelectedProtocol('')
              }}
            >
              {guideModels.map((m) => (
                <NativeSelectOption key={m.id} value={m.id}>
                  {m.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
          {protocols.length > 1 && (
            <NativeSelect
              aria-label={t('API endpoint')}
              value={endpoint}
              onChange={(e) => setSelectedProtocol(e.target.value)}
            >
              {protocols.map((path) => (
                <NativeSelectOption key={path} value={path}>
                  {path}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
          {canStream && (
            <div className='flex items-center gap-3'>
              <Switch
                id={streamingId}
                checked={streaming}
                onCheckedChange={setStreaming}
              />
              <Label htmlFor={streamingId}>{t('Streaming')}</Label>
            </div>
          )}
        </div>
        {props.preview && (
          <p>
            {t(
              'These samples use preview model IDs. Replace the ID with a model enabled in your account before sending.',
              {
                defaultValue:
                  '当前示例使用预览模型 ID，实际调用前请替换为账户中已开通的模型。',
              }
            )}
          </p>
        )}
        {pricingUnavailable ? (
          <p>{t('Pricing unavailable')}</p>
        ) : (
          <div className='dp-code'>
            <div className='dp-code-title'>
              <code>
                {post ? 'POST' : 'GET'} {endpoint}
              </code>
              <Button
                variant='ghost'
                size='icon-sm'
                aria-label={t('Copy code', { defaultValue: '复制代码' })}
                onClick={() => void copyToClipboard(code)}
              >
                {copiedText === code ? <Check /> : <Copy />}
              </Button>
            </div>
            <div className='dp-code-tabs'>
              {exampleLanguages.map((l) => (
                <button
                  type='button'
                  aria-pressed={language === l}
                  key={l}
                  onClick={() => setLanguage(l)}
                >
                  {l}
                </button>
              ))}
            </div>
            <pre>
              <code>{code}</code>
            </pre>
          </div>
        )}
        {seedream && endpoint === '/v1/images/generations' && (
          <p>
            {t(
              'Seedream returns temporary image URLs by default. Each link expires 24 hours after the image is generated. Set response_format to b64_json to receive Base64-encoded images. An image that cannot be returned as Base64 may still come back as a temporary URL.'
            )}
          </p>
        )}
        {video && (
          <>
            <p>
              {t(
                'Set VIDEO_ID to the id returned when you create the video. Run the status request again until the task finishes.'
              )}
            </p>
            <div className='dp-code'>
              <div className='dp-code-title'>
                <code>{'GET /v1/videos/{id}'}</code>
                <Button
                  variant='ghost'
                  size='icon-sm'
                  aria-label={t('Copy code')}
                  onClick={() => void copyToClipboard(statusCode)}
                >
                  {copiedText === statusCode ? <Check /> : <Copy />}
                </Button>
              </div>
              <pre>
                <code>{statusCode}</code>
              </pre>
            </div>
          </>
        )}
      </GuideStep>
      {!props.model && (
        <>
          <GuideStep number={7} title={t('View usage')}>
            <p>
              {t(
                'Find the call in your usage records. Search by request ID or, for an asynchronous task, by task ID.'
              )}
            </p>
            <GuideLink href={workspaceHref('usage')}>{t('Usage')}</GuideLink>
          </GuideStep>
          <h2 className='mt-8'>{t('FAQ')}</h2>
          <Accordion>
            {publishedFaq.size > 0 ? (
              Array.from(publishedFaq, ([key, item]) => (
                <AccordionItem key={key}>
                  <AccordionTrigger className='wrap-anywhere'>
                    {item.question}
                  </AccordionTrigger>
                  <AccordionContent>
                    <Markdown className='wrap-anywhere'>{item.answer}</Markdown>
                  </AccordionContent>
                </AccordionItem>
              ))
            ) : (
              <>
                <AccordionItem>
                  <AccordionTrigger>
                    {t('Why did my request return 401?')}
                  </AccordionTrigger>
                  <AccordionContent>
                    {t(
                      'Check that MODEL_API_KEY contains the complete active project key and that your request uses the authentication headers shown in the selected example.'
                    )}
                  </AccordionContent>
                </AccordionItem>
                <AccordionItem>
                  <AccordionTrigger>
                    {t('How do I check a video task?')}
                  </AccordionTrigger>
                  <AccordionContent>
                    {t(
                      'Send a status request to GET /v1/videos/{id} with the ID returned when you submitted the video and the same project key.'
                    )}
                  </AccordionContent>
                </AccordionItem>
              </>
            )}
          </Accordion>
        </>
      )}
    </section>
  )
}

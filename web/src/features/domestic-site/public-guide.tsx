import { ArrowRight, Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useStatus } from '@/hooks/use-status'

import type { PublicModel } from './public-models'

export function PublicGuide(props: {
  models: PublicModel[]
  model?: PublicModel
  preview: boolean
}) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { copiedText, copyToClipboard } = useCopyToClipboard()
  const [language, setLanguage] = useState('cURL')
  const [selected, setSelected] = useState('')
  const chatModels = props.models.filter((m) =>
    m.record.supported_endpoint_types?.some(
      (type) => type === 'openai' || type === 'openai-chat'
    )
  )
  const model =
    props.model || chatModels.find((m) => m.id === selected) || chatModels[0]
  const configured =
    typeof status?.server_address === 'string' ? status.server_address : ''
  const address =
    !props.preview &&
    /^https?:\/\//i.test(configured) &&
    URL.canParse(configured)
      ? configured.replace(/\/+$/, '')
      : window.location.origin
  const listUrl = new URL(`${address}/v1/models`).href
  const chatUrl = new URL(`${address}/v1/chat/completions`).href
  const chat = model && chatModels.some((m) => m.id === model.id)
  const payload = {
    model: model?.id,
    messages: [{ role: 'user', content: 'Hello' }],
  }
  const url = chat ? chatUrl : listUrl
  const endpoint = chat ? '/v1/chat/completions' : '/v1/models'
  // Model IDs are backend data. Quote embedded JSON for a shell string.
  const payloadQuoted = JSON.stringify(payload).replaceAll("'", "'\\''")
  const lines: Record<string, string[]> = {
    cURL: [
      `curl "${url}" \\`,
      `  -H "Authorization: Bearer \${MODEL_API_KEY}"${chat ? ' \\' : ''}`,
      ...(chat
        ? [
            '  -H "Content-Type: application/json" \\',
            `  -d '${payloadQuoted}'`,
          ]
        : []),
    ],
    Python: [
      'import os',
      'import requests',
      '',
      'headers = {"Authorization": "Bearer " + os.environ["MODEL_API_KEY"]}',
      chat ? 'response = requests.post(' : 'response = requests.get(',
      `    ${JSON.stringify(url)}, headers=headers,`,
      ...(chat ? [`    json=${JSON.stringify(payload)},`] : []),
      ')',
      'response.raise_for_status()',
      'print(response.json())',
    ],
    JavaScript: [
      `const response = await fetch(${JSON.stringify(url)}, {`,
      `  method: "${chat ? 'POST' : 'GET'}",`,
      '  headers: {',
      '    Authorization: "Bearer " + process.env.MODEL_API_KEY,',
      ...(chat ? ['    "Content-Type": "application/json",'] : []),
      '  },',
      ...(chat ? [`  body: JSON.stringify(${JSON.stringify(payload)}),`] : []),
      '})',
      'console.log(await response.json())',
    ],
  }
  const code = lines[language].join('\n')
  return (
    <section className='dp-guide dp-panel' id='quickstart'>
      <h2>{t('Quick start', { defaultValue: '快速开始' })}</h2>
      <div className='dp-guide-step'>
        <span>1</span>
        <div>
          <h3>
            {t('Get a project API key', { defaultValue: '获取项目 API 密钥' })}
          </h3>
          <p>
            {t(
              'Create a key in your project and store it in the MODEL_API_KEY environment variable on your server.',
              {
                defaultValue:
                  '在项目中创建密钥，将它保存到服务端的 MODEL_API_KEY 环境变量。',
              }
            )}
          </p>
          <a href='/portal/account'>
            {t('Open console', { defaultValue: '进入控制台' })}
            <ArrowRight size={14} />
          </a>
        </div>
      </div>
      <div className='dp-guide-step'>
        <span>2</span>
        <div>
          <h3>
            {t('Send your first request', { defaultValue: '发送第一个请求' })}
          </h3>
          {!props.model && chatModels.length > 0 && (
            <NativeSelect
              aria-label={t('Model', { defaultValue: '模型' })}
              value={model?.id}
              onChange={(e) => setSelected(e.target.value)}
            >
              {chatModels.map((m) => (
                <NativeSelectOption key={m.id} value={m.id}>
                  {m.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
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
          <div className='dp-code'>
            <div className='dp-code-title'>
              <code>
                {chat ? 'POST' : 'GET'} {endpoint}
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
              {Object.keys(lines).map((l) => (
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
        </div>
      </div>
    </section>
  )
}

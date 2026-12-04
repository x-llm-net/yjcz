import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  Code2,
  Copy,
  FolderKey,
  Layers3,
  SlidersHorizontal,
  SquareTerminal,
} from 'lucide-react'
import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, buttonVariants } from '@/components/ui/button'
import { getEndpointTypeLabels } from '@/features/pricing/constants'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { getLobeIcon } from '@/lib/lobe-icon'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { PublicCatalog, PublicModelCard } from './public-catalog'
import { PublicGuide } from './public-guide'
import { PublicMediaPrices } from './public-media-prices'
import {
  hasPublicMediaPricing,
  publicFamilies,
  publicModelPromotion,
  publicPlaygroundModes,
  publicPrice,
  publicTokenCount,
  usePublicLabels,
  usePublicModels,
  type PublicModel,
} from './public-models'
import { useProjectScope } from './use-project-scope'
import { WorkspaceAccountPicker } from './workspace-account-picker'

import './public-pages.css'

const PriceBreakdown = lazy(async () => ({
  default: (
    await import('@/features/pricing/components/dynamic-pricing-breakdown')
  ).DynamicPricingBreakdown,
}))

function PublicHome(props: { models: PublicModel[]; notice: React.ReactNode }) {
  const { t } = useTranslation()
  const signedIn = useAuthStore((state) => Boolean(state.auth.user))
  const features = [
    {
      icon: Code2,
      title: t('One API for domestic models', {
        defaultValue: '一个 API 接入国产模型',
      }),
      text: t('Switch models with a model ID in the same API request.', {
        defaultValue: '使用同一套接口，在请求中切换模型 ID。',
      }),
      href: '/portal/docs',
    },
    {
      icon: SlidersHorizontal,
      title: t('Public model prices', { defaultValue: '模型价格公开透明' }),
      text: t('Compare model prices, input sizes, and output limits.', {
        defaultValue: '查看模型输入、输出及缓存价格，比较上下文与输出限制。',
      }),
      href: '/portal/models',
    },
    {
      icon: FolderKey,
      title: t('Manage projects and keys', {
        defaultValue: '项目与密钥统一管理',
      }),
      text: t('Organize model calls and API keys by application.', {
        defaultValue: '按应用管理 API 密钥，归集每个项目的调用。',
      }),
      href: '/portal/account',
    },
  ]
  return (
    <main className='dp-home'>
      <section className='dp-hero'>
        <div className='dp-hero-art' aria-hidden='true'>
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className='dp-hero-copy'>
          <h1>
            {t('Domestic models', { defaultValue: '国产模型' })}
            <span> API </span>
            {t('platform', { defaultValue: '服务平台' })}
          </h1>
          <p>
            {t(
              'Access domestic models with one API and manage your team’s usage by project.',
              { defaultValue: '一套 API 接入国产模型，按项目管理团队用量。' }
            )}
          </p>
          <div className='dp-actions'>
            <a
              className={buttonVariants({ className: 'dp-primary' })}
              href='/portal/playground'
            >
              {t('Try model')}
              <ArrowRight aria-hidden='true' />
            </a>
            <a
              className={buttonVariants({
                variant: 'outline',
                className: 'dp-secondary',
              })}
              href='/portal/models'
            >
              {t('Explore models', { defaultValue: '发现模型' })}
              <ArrowRight aria-hidden='true' />
            </a>
          </div>
        </div>
        <div className='dp-brand-band' aria-hidden='true'>
          {publicFamilies.map((f) => (
            <span key={f.key}>
              {getLobeIcon(f.icon, 28)}
              <b>{f.name}</b>
            </span>
          ))}
        </div>
      </section>
      <section className='dp-home-block'>
        <div className='dp-home-title'>
          <h2>
            {t('From model selection to your first request', {
              defaultValue: '从选择模型到发起调用',
            })}
          </h2>
        </div>
        <div className='dp-feature-grid'>
          {features.map((f) => (
            <a href={f.href} key={f.href}>
              <div>
                <f.icon size={28} />
                <ArrowUpRight size={16} />
              </div>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </a>
          ))}
        </div>
      </section>
      <section className='dp-home-block'>
        <div className='dp-section-heading'>
          <div>
            <h2>{t('Featured models', { defaultValue: '精选模型' })}</h2>
            <p>
              {t('Explore model specifications and API pricing.', {
                defaultValue: '查看不同模型的规格与 API 价格。',
              })}
            </p>
          </div>
          <a className='dp-link' href='/portal/models'>
            {t('View all models', { defaultValue: '查看全部模型' })}
            <ArrowRight size={16} />
          </a>
        </div>
        {props.notice}
        <div className='dp-card-grid'>
          {props.models.slice(0, 6).map((m) => (
            <PublicModelCard model={m} key={m.id} />
          ))}
        </div>
      </section>
      <section className='dp-home-block'>
        <div className='dp-home-title'>
          <h2>{t('Quick start', { defaultValue: '快速开始' })}</h2>
        </div>
        <div className='dp-audiences'>
          <article>
            <Code2 size={27} />
            <h3>{t('For developers', { defaultValue: '开发者' })}</h3>
            <p>
              {t(
                'Choose a model, create a project key, and run a code sample in your application.',
                {
                  defaultValue:
                    '选择模型，在项目中创建密钥，用代码示例完成首次调用。',
                }
              )}
            </p>
            <a className='dp-link' href='/portal/docs'>
              {t('API integration guide', { defaultValue: 'API 接入指南' })}
              <ArrowRight size={15} />
            </a>
          </article>
          <article>
            <FolderKey size={27} />
            <h3>{t('For enterprise teams', { defaultValue: '企业团队' })}</h3>
            <p>
              {t(
                'Verify your enterprise account and invite teammates to work on shared projects.',
                { defaultValue: '完成企业认证，邀请成员，共同管理项目和用量。' }
              )}
            </p>
            <a className='dp-link' href='/portal/account/identity'>
              {t('Enterprise verification', { defaultValue: '企业认证' })}
              <ArrowRight size={15} />
            </a>
          </article>
        </div>
      </section>
      <section className='dp-home-block'>
        <div className='dp-home-next'>
          <h2>{t('Get started')}</h2>
          <a
            className={buttonVariants({ className: 'dp-primary' })}
            href={signedIn ? '/portal/account' : '/sign-up'}
          >
            {signedIn ? t('Console') : t('Sign up')}
            <ArrowRight aria-hidden='true' />
          </a>
        </div>
      </section>
    </main>
  )
}

function AccountModelDiscount({
  userId,
  modelId,
  promotionRate,
}: {
  userId: number
  modelId: string
  promotionRate?: number
}) {
  const { t, i18n } = useTranslation()
  const scope = useProjectScope(userId, true)
  const accountId = scope.workspace.data?.account?.id
  const discount = useQuery({
    queryKey: [
      'domestic-account-model-discount',
      userId,
      accountId,
      modelId,
      promotionRate,
    ],
    enabled: scope.workspace.isSuccess && !!accountId,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        data?: { account_id: number; model_name: string; basis_points: number }
      }>(`/api/domestic/workspaces/${accountId}/model-discount`, {
        params: { model_name: modelId },
        signal,
        skipErrorHandler: true,
      })
      const row = requireServerSuccess(data).data
      if (
        !row ||
        row.account_id !== accountId ||
        row.model_name !== modelId ||
        !Number.isInteger(row.basis_points) ||
        row.basis_points <= 0 ||
        row.basis_points > 10000
      ) {
        throw new Error('Invalid response')
      }
      return row.basis_points
    },
  })
  const failed = scope.workspace.isError ? scope.workspace : discount
  let content = <p role='status'>{t('Loading…')}</p>
  if (failed.isError) {
    content = (
      <p role='alert'>
        {getServerErrorMessage(failed.error)}{' '}
        <Button variant='link' size='sm' onClick={() => void failed.refetch()}>
          {t('Retry')}
        </Button>
      </p>
    )
  } else if (discount.isSuccess) {
    const rate = new Intl.NumberFormat(toIntlLocale(i18n.language), {
      style: 'percent',
      maximumFractionDigits: 2,
    }).format(discount.data / 10000)
    content = (
      <p>
        {t('Your account pays {{rate}} of the list price.', {
          rate,
          defaultValue: '本账户按目录价的 {{rate}} 计费。',
        })}
      </p>
    )
  }
  return (
    <div className='mt-4 grid gap-2 text-sm'>
      <WorkspaceAccountPicker scope={scope} />
      {content}
    </div>
  )
}

function ModelPage(props: {
  model: PublicModel
  models: PublicModel[]
  preview: boolean
  notice: React.ReactNode
}) {
  const { t, i18n } = useTranslation()
  const labels = usePublicLabels()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { copiedText, copyToClipboard } = useCopyToClipboard()
  const { model } = props
  const userId = useAuthStore((state) => state.auth.user?.id)
  const { record } = model
  const promotion = publicModelPromotion(record)
  const promotionMultiplier = promotion ? promotion.basis_points / 10000 : 1
  const priceAvailable = record.pricing_available !== false
  const mediaPricing = priceAvailable && hasPublicMediaPricing(record)
  const endpointLabels: Record<string, string> = {
    ...getEndpointTypeLabels(t),
    'openai-response-compact': 'Responses Compact',
  }
  const endpoints = record.supported_endpoint_types
    ?.map((type) => endpointLabels[type])
    .filter(Boolean)
  const facts = [
    [
      t('Context window', { defaultValue: '上下文长度' }),
      publicTokenCount(record.context_length, locale),
    ],
    [
      t('Max output', { defaultValue: '最大输出' }),
      publicTokenCount(record.max_output_tokens, locale),
    ],
    [
      t('Input modalities', { defaultValue: '输入模态' }),
      record.input_modalities
        ?.map((m) => labels.modalities[m])
        .filter(Boolean)
        .join(' / '),
    ],
    [
      t('Output modality'),
      model.outputModalities.map((m) => labels.outputModalities[m]).join(' / '),
    ],
    [t('Supported endpoints'), endpoints?.join(' / ')],
  ].filter(([, value]) => value)
  const copyModelId = (
    <Button
      variant='ghost'
      size='icon-xs'
      aria-label={t('Copy model ID', { defaultValue: '复制模型 ID' })}
      onClick={() => void copyToClipboard(model.id)}
    >
      {copiedText === model.id ? <Check /> : <Copy />}
    </Button>
  )
  const variants = record.billing_plugin_variants || []
  const prices =
    record.quota_type === 1
      ? [
          [
            t('Price per request', { defaultValue: '每次调用' }),
            publicPrice(record, 'request'),
          ],
        ]
      : [
          [
            t('Input / 1M tokens', { defaultValue: '输入 / 百万 tokens' }),
            publicPrice(record, 'input'),
          ],
          [
            t('Output / 1M tokens', { defaultValue: '输出 / 百万 tokens' }),
            publicPrice(record, 'output'),
          ],
          [
            t('Cache read / 1M tokens', {
              defaultValue: '缓存命中 / 百万 tokens',
            }),
            publicPrice(record, 'cache'),
          ],
        ]
  return (
    <main className='dp-detail'>
      <a className='dp-back' href='/portal/models'>
        <ChevronLeft size={15} />
        {t('Model catalog', { defaultValue: '模型广场' })}
      </a>
      <header className='dp-model-head'>
        <div>
          <div className='dp-detail-name'>
            {getLobeIcon(model.family.icon, 34)}
            <h1>{model.name}</h1>
            {model.name === model.id && copyModelId}
          </div>
          <div className='dp-identifier'>
            {labels.authors[model.family.key]}
            {model.name !== model.id && (
              <>
                <span>·</span>
                <code>{model.id}</code>
                {copyModelId}
              </>
            )}
          </div>
        </div>
        {priceAvailable && (
          <div className='dp-model-actions'>
            {publicPlaygroundModes(record.supported_endpoint_types).length >
              0 && (
              <a
                className={buttonVariants({ className: 'dp-black-button' })}
                href={`/portal/playground/${encodeURIComponent(model.id)}`}
              >
                <SquareTerminal aria-hidden='true' />
                {t('Try model', { defaultValue: '立即体验' })}
              </a>
            )}
            <a
              className={buttonVariants({
                variant: 'outline',
                className: 'dp-api-button',
              })}
              href='#quickstart'
            >
              <Code2 aria-hidden='true' />
              {t('Call the API', { defaultValue: '调用 API' })}
            </a>
          </div>
        )}
      </header>
      {record.public_description && (
        <p className='dp-model-description'>{record.public_description}</p>
      )}
      {facts.length > 0 && (
        <div className='dp-facts'>
          {facts.map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <b>{v}</b>
            </div>
          ))}
        </div>
      )}
      <nav className='dp-section-nav'>
        <a href='#pricing'>{t('Pricing', { defaultValue: '价格' })}</a>
        {priceAvailable && (
          <a href='#quickstart'>
            {t('Quick start', { defaultValue: '快速开始' })}
          </a>
        )}
      </nav>
      <section id='pricing' className='dp-panel dp-price-panel'>
        <h2>{t('Model pricing', { defaultValue: '模型价格' })}</h2>
        {props.notice}
        {promotion && (
          <aside className='border-primary/20 bg-primary/5 mb-4 grid gap-1 rounded-md border p-3 text-sm [overflow-wrap:anywhere]'>
            <strong>{promotion.title}</strong>
            {promotion.description && (
              <p className='whitespace-pre-line'>{promotion.description}</p>
            )}
            <p>
              {t('Public promotion price is {{rate}} of the regular price.', {
                rate: new Intl.NumberFormat(locale, {
                  style: 'percent',
                  maximumFractionDigits: 2,
                }).format(promotionMultiplier),
              })}
            </p>
            <p className='text-muted-foreground'>
              {t('Ends at (Beijing time)')}{' '}
              <time dateTime={new Date(promotion.ends_at * 1000).toISOString()}>
                {new Intl.DateTimeFormat(locale, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'Asia/Shanghai',
                }).format(promotion.ends_at * 1000)}
              </time>
            </p>
          </aside>
        )}
        {!priceAvailable && <p>{t('Pricing unavailable')}</p>}
        {mediaPricing && <PublicMediaPrices record={record} />}
        {priceAvailable &&
          !mediaPricing &&
          (record.billing_expr || variants.length > 0 ? (
            <Suspense fallback={<p>…</p>}>
              {record.billing_expr && (
                <PriceBreakdown
                  modelName={model.id}
                  billingExpr={record.billing_expr}
                  usageSchema={record.billing_usage_schema}
                  friendlyTierLabels
                  priceMultiplier={promotionMultiplier}
                />
              )}
              {variants.map((v) => (
                <PriceBreakdown
                  key={v.plugin_key}
                  modelName={model.id}
                  billingExpr={v.billing_expr}
                  usageSchema={v.billing_usage_schema}
                  priceMultiplier={promotionMultiplier}
                />
              ))}
            </Suspense>
          ) : (
            <div className='dp-prices'>
              {prices.map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <b>{value}</b>
                </div>
              ))}
            </div>
          ))}
        {priceAvailable && userId && !props.preview && (
          <AccountModelDiscount
            key={userId}
            userId={userId}
            modelId={model.id}
            promotionRate={promotion?.basis_points}
          />
        )}
      </section>
      {priceAvailable && (
        <PublicGuide
          models={props.models}
          model={model}
          preview={props.preview}
        />
      )}
    </main>
  )
}

export function DomesticPublicPages(props: {
  view: 'home' | 'catalog' | 'model' | 'docs'
  modelId?: string
}) {
  const { t } = useTranslation()
  const catalog = usePublicModels()
  let notice = null
  if (catalog.loading) {
    notice = (
      <p className='dp-notice' role='status'>
        {t('Loading models…', { defaultValue: '正在加载模型…' })}
      </p>
    )
  } else if (catalog.error) {
    notice = (
      <p className='dp-notice' role='alert'>
        {t('Model prices could not be loaded.', {
          defaultValue: '暂时无法读取模型价格。',
        })}{' '}
        <Button size='sm' variant='link' onClick={() => void catalog.retry()}>
          {t('Retry', { defaultValue: '重试' })}
        </Button>
      </p>
    )
  } else if (catalog.preview) {
    notice = (
      <p className='dp-notice'>
        {t(
          'Preview catalog. These example specifications and prices are for demonstration.',
          { defaultValue: '预览目录 · 以下规格与价格为演示示例。' }
        )}
      </p>
    )
  }
  let content
  if (props.view === 'home') {
    content = <PublicHome models={catalog.models} notice={notice} />
  }
  if (props.view === 'catalog') {
    content = <PublicCatalog models={catalog.models} notice={notice} />
  }
  if (props.view === 'docs') {
    content = (
      <main className='dp-docs'>
        <div className='dp-docs-intro'>
          <BookOpen size={32} />
          <h1>
            {t('API integration guide', { defaultValue: 'API 接入指南' })}
          </h1>
          <p>
            {t(
              'Use a project key to connect your application to the model API.',
              { defaultValue: '使用项目密钥，将模型 API 接入你的应用。' }
            )}
          </p>
        </div>
        {notice}
        <PublicGuide models={catalog.models} preview={catalog.preview} />
      </main>
    )
  }
  if (props.view === 'model') {
    const model = catalog.models.find((m) => m.id === props.modelId)
    content = model ? (
      <ModelPage
        key={model.id}
        model={model}
        models={catalog.models}
        preview={catalog.preview}
        notice={notice}
      />
    ) : (
      <main className='dp-docs'>
        {catalog.loading || catalog.error ? (
          notice
        ) : (
          <>
            <Layers3 size={32} />
            <h1>{t('Model not found', { defaultValue: '未找到该模型' })}</h1>
            <a className='dp-link' href='/portal/models'>
              {t('View all models', { defaultValue: '查看全部模型' })}
              <ArrowRight size={15} />
            </a>
          </>
        )}
      </main>
    )
  }
  return <div className='dp-public'>{content}</div>
}

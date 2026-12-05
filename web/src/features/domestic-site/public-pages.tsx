import { useQuery } from '@tanstack/react-query'
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Building2,
  Check,
  ChevronLeft,
  Code2,
  Copy,
  Folder,
  Layers3,
  SquareTerminal,
} from 'lucide-react'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, buttonVariants } from '@/components/ui/button'
import { ComparableUnitPrice } from '@/features/pricing/components/comparable-unit-price'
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

import { domesticBrandName } from './brand'
import { PublicCatalog, PublicModelCard } from './public-catalog'
import { PublicGuide } from './public-guide'
import { PublicMediaPrices } from './public-media-prices'
import {
  hasPublicMediaPricing,
  modelHref,
  publicModelPriceMultiplier,
  publicModelPromotions,
  publicPlaygroundModes,
  publicPrice,
  publicTokenCount,
  usePublicLabels,
  usePublicModels,
  type PublicModel,
} from './public-models'
import { PublicPromotionShowcase } from './public-promotions'
import { useProjectScope } from './use-project-scope'
import { WorkspaceAccountPicker } from './workspace-account-picker'
import cloudRidge from './yunjichuangzhi-cloud-ridge.jpg'

import './public-pages.css'

const PriceBreakdown = lazy(async () => ({
  default: (
    await import('@/features/pricing/components/dynamic-pricing-breakdown')
  ).DynamicPricingBreakdown,
}))

function PublicHome(props: { models: PublicModel[]; notice: React.ReactNode }) {
  const { t, i18n } = useTranslation()
  const signedIn = useAuthStore((state) => Boolean(state.auth.user))
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const exampleAmount = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'CNY',
  })
  return (
    <main className='dp-home'>
      <section className='dp-hero'>
        <img
          className='dp-hero-image'
          src={cloudRidge}
          alt=''
          width={1920}
          height={675}
          fetchPriority='high'
        />
        <div className='dp-hero-copy'>
          <h1>{t('Domestic AI model platform')}</h1>
          <p>
            {t('Pay as you go for domestic models in RMB.')}
            <br />
            {t('Share one team account and track costs by project.')}
          </p>
          <div className='dp-actions'>
            <a
              className={buttonVariants({ className: 'dp-primary' })}
              href='/portal/models'
            >
              {t('View models and pricing')}
              <ArrowRight aria-hidden='true' />
            </a>
            <a
              className={buttonVariants({
                variant: 'outline',
                className: 'dp-secondary',
              })}
              href='#team-use'
            >
              {t('See how enterprises use it')}
              <ArrowDown aria-hidden='true' />
            </a>
          </div>
        </div>
      </section>
      <PublicPromotionShowcase models={props.models} placement='home' />
      <section
        className='dp-home-block dp-team'
        id='team-use'
        aria-labelledby='team-use-title'
        tabIndex={-1}
      >
        <div className='dp-team-copy'>
          <h2 id='team-use-title'>
            {t('Fund one enterprise account, track costs by project')}
          </h2>
          <p>
            {t(
              'Give customer support and content operations their own projects. Track their usage and costs separately, share the account balance, and set monthly limits for members.'
            )}
          </p>
          <a className='dp-link' href='/portal/account/identity'>
            {t('Learn about enterprise verification')}
            <ArrowRight size={16} aria-hidden='true' />
          </a>
        </div>
        <figure
          className='dp-team-account'
          aria-labelledby='team-example-title'
        >
          <figcaption className='dp-team-account-heading'>
            <span className='dp-team-account-icon'>
              <Building2 size={20} aria-hidden='true' />
            </span>
            <div>
              <strong id='team-example-title'>{t('Enterprise account')}</strong>
              <small>{t('Centralized top-ups · Shared balance')}</small>
            </div>
            <small className='dp-team-example'>{t('Example')}</small>
          </figcaption>
          <ul
            className='dp-team-projects'
            aria-label={t('Monthly project spending')}
          >
            {[
              { name: t('Intelligent customer support'), amount: 326.8 },
              { name: t('Content operations'), amount: 148.2 },
            ].map((project) => (
              <li key={project.name}>
                <Folder size={17} aria-hidden='true' />
                <span>{project.name}</span>
                <small>{t('This month’s spending')}</small>
                <strong>{exampleAmount.format(project.amount)}</strong>
              </li>
            ))}
          </ul>
          <div className='dp-team-limits'>
            <strong>{t('Monthly member limits')}</strong>
            <small>{t('Set per member')}</small>
          </div>
        </figure>
      </section>
      <section
        className='dp-home-models'
        aria-labelledby='featured-models-title'
      >
        <div className='dp-home-block'>
          <div className='dp-section-heading'>
            <h2 id='featured-models-title'>{t('Featured models')}</h2>
            <a className='dp-link' href='/portal/models'>
              {t('View all models')}
              <ArrowRight size={16} aria-hidden='true' />
            </a>
          </div>
          {props.notice}
          <div className='dp-card-grid'>
            {props.models.slice(0, 3).map((model) => (
              <PublicModelCard model={model} key={model.id} compact />
            ))}
          </div>
        </div>
      </section>
      <section className='dp-home-block dp-home-start' id='ways-to-start'>
        <div className='dp-home-next'>
          <div className='dp-home-next-copy'>
            <h2>
              {t('Get started with {{name}}', { name: domesticBrandName })}
            </h2>
            <p>{t('Create a project to track usage and billing.')}</p>
            <div className='dp-home-next-links'>
              <a
                className={buttonVariants({ className: 'dp-primary' })}
                href={signedIn ? '/portal/account' : '/sign-up'}
              >
                {signedIn ? t('Console') : t('Sign up')}
                <ArrowRight aria-hidden='true' />
              </a>
              <a className='dp-link' href='/portal/docs'>
                {t('API integration guide')}
                <ArrowUpRight size={16} aria-hidden='true' />
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}

function AccountModelDiscount({
  userId,
  model,
}: {
  userId: number
  model: PublicModel
}) {
  const { t } = useTranslation()
  const modelId = model.id
  const scope = useProjectScope(userId, true)
  const account = scope.workspace.data?.account
  const accountId = account?.id
  const promotionRate = Math.min(
    10000,
    ...publicModelPromotions(model.record)
      .filter(
        (offer) =>
          !offer.audience ||
          offer.audience === 'all' ||
          offer.audience === account?.kind
      )
      .map((offer) => offer.basis_points)
  )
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
    refetchInterval: 60_000,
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
    let priceLabel = t('Account price')
    if (discount.data === 10000) {
      priceLabel = t('Regular price')
    } else if (discount.data === promotionRate) {
      priceLabel = t('Activity price')
    }
    content = (
      <>
        <p className='dp-price-caption'>{priceLabel}</p>
        <ModelPriceTable model={model} multiplier={discount.data / 10000} />
      </>
    )
  }
  return (
    <div className='dp-account-price'>
      <WorkspaceAccountPicker scope={scope} />
      {content}
    </div>
  )
}

function ModelPriceTable({
  model,
  multiplier,
}: {
  model: PublicModel
  multiplier: number
}) {
  const { t } = useTranslation()
  const { record } = model
  if (hasPublicMediaPricing(record)) {
    return <PublicMediaPrices record={record} priceMultiplier={multiplier} />
  }

  const variants = record.billing_plugin_variants ?? []
  if (record.billing_expr || variants.length) {
    return (
      <Suspense fallback={<p role='status'>{t('Loading…')}</p>}>
        {record.billing_expr && (
          <PriceBreakdown
            modelName={model.id}
            billingExpr={record.billing_expr}
            usageSchema={record.billing_usage_schema}
            friendlyTierLabels
            priceMultiplier={multiplier}
          />
        )}
        {variants.map((variant) => (
          <PriceBreakdown
            key={variant.plugin_key}
            modelName={model.id}
            billingExpr={variant.billing_expr}
            usageSchema={variant.billing_usage_schema}
            priceMultiplier={multiplier}
          />
        ))}
      </Suspense>
    )
  }

  const prices =
    record.quota_type === 1
      ? ([
          {
            kind: 'request',
            label: t('Price per request', { defaultValue: '每次调用' }),
          },
        ] as const)
      : ([
          {
            kind: 'input',
            label: t('Input / 1M tokens', {
              defaultValue: '输入 / 百万 tokens',
            }),
          },
          {
            kind: 'output',
            label: t('Output / 1M tokens', {
              defaultValue: '输出 / 百万 tokens',
            }),
          },
          {
            kind: 'cache',
            label: t('Cache read / 1M tokens', {
              defaultValue: '缓存命中 / 百万 tokens',
            }),
          },
        ] as const)

  return (
    <div className='dp-prices'>
      {prices.map(({ kind, label }) => (
        <div key={kind}>
          <small>{label}</small>
          <b>
            <ComparableUnitPrice
              current={publicPrice(record, kind, undefined, multiplier)}
              regular={
                multiplier < 1
                  ? publicPrice(record, kind, undefined, 1)
                  : undefined
              }
            />
          </b>
        </div>
      ))}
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
  const pricingRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (window.location.hash === '#pricing') {
      pricingRef.current?.scrollIntoView()
    }
  }, [model.id])
  const { record } = model
  const promotionMultiplier = publicModelPriceMultiplier(record)
  const hasTargetedOffer = publicModelPromotions(record).some(
    (offer) => offer.audience === 'personal' || offer.audience === 'enterprise'
  )
  const priceAvailable = record.pricing_available !== false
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
  let priceContent = <p>{t('Pricing unavailable')}</p>
  if (priceAvailable) {
    priceContent =
      userId && !props.preview ? (
        <AccountModelDiscount key={userId} userId={userId} model={model} />
      ) : (
        <>
          {(promotionMultiplier < 1 || hasTargetedOffer) && (
            <p className='dp-price-caption'>
              {promotionMultiplier < 1
                ? t('Activity price · All accounts')
                : t('Regular price')}
            </p>
          )}
          <ModelPriceTable model={model} multiplier={promotionMultiplier} />
          {hasTargetedOffer && (
            <a
              className='dp-link mt-3'
              href={`/sign-in?redirect=${encodeURIComponent(`${modelHref(model.id)}#pricing`)}`}
            >
              {t('Sign in to see your account price')}
              <ArrowRight size={16} aria-hidden='true' />
            </a>
          )}
        </>
      )
  }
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
      <PublicPromotionShowcase models={[model]} placement='detail' />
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
      <section
        ref={pricingRef}
        id='pricing'
        className='dp-panel dp-price-panel'
        aria-labelledby='model-price-heading'
      >
        <h2 id='model-price-heading'>
          {t('Model pricing', { defaultValue: '模型价格' })}
        </h2>
        {props.notice}
        {priceContent}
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

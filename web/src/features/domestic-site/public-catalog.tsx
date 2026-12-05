import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Grid2X2,
  List,
  Search,
  SlidersHorizontal,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { getDynamicPricingTiers } from '@/features/pricing/lib/dynamic-price'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { toIntlLocale } from '@/i18n/languages'
import { getLobeIcon } from '@/lib/lobe-icon'

import { PublicMediaPrices } from './public-media-prices'
import {
  hasPublicMediaPricing,
  modelHref,
  publicContext,
  publicFamilies,
  publicPrice,
  publicPriceRange,
  publicTokenCount,
  usePublicLabels,
  type PublicModel,
} from './public-models'
import {
  PublicPromotionShowcase,
  PublicPromotionTags,
} from './public-promotions'

export function PublicModelCard(props: {
  model: PublicModel
  compact?: boolean
}) {
  const { t, i18n } = useTranslation()
  const labels = usePublicLabels()
  const { model, compact } = props
  const outputs = model.outputModalities
  const context = publicTokenCount(
    model.record.context_length,
    toIntlLocale(i18n.resolvedLanguage || i18n.language)
  )
  const tiers = useMemo(
    () => getDynamicPricingTiers(model.record),
    [model.record]
  )
  const request = publicPrice(model.record, 'request', tiers)
  const prices = [
    [t('Input / 1M tokens'), publicPrice(model.record, 'input', tiers)],
    [t('Output / 1M tokens'), publicPrice(model.record, 'output', tiers)],
  ]
  if (!compact) {
    prices.push([
      t('Cache read / 1M tokens'),
      publicPrice(model.record, 'cache', tiers),
    ])
  }
  const availablePrices = prices.filter(([, price]) => price !== '—')
  if (availablePrices.length === 0 && request !== '—') {
    availablePrices.push([t('Price per request'), request])
  }
  const pricingUnavailable = model.record.pricing_available === false
  return (
    <a
      className={`dp-model-card dp-${model.family.key}`}
      href={modelHref(model.id)}
    >
      <div className='dp-card-name'>
        {!compact && (
          <span className='dp-logo'>{getLobeIcon(model.family.icon, 30)}</span>
        )}
        <div>
          <h3>{model.name}</h3>
          {!compact && <small>{labels.authors[model.family.key]}</small>}
        </div>
        <ArrowUpRight size={16} />
      </div>
      {model.record.public_description && (
        <p className='dp-card-description'>{model.record.public_description}</p>
      )}
      <PublicPromotionTags model={model} />
      {!compact && outputs.length > 0 && (
        <div className='dp-card-data'>
          <span>{t('Output modality')}</span>
          <strong>
            {outputs.map((value) => labels.outputModalities[value]).join(' / ')}
          </strong>
        </div>
      )}
      {!compact && context && (
        <div className='dp-card-data'>
          <span>{t('Context window', { defaultValue: '上下文长度' })}</span>
          <strong>{context}</strong>
        </div>
      )}
      {pricingUnavailable && (
        <p className='dp-card-data'>{t('Pricing unavailable')}</p>
      )}
      {!pricingUnavailable &&
        (hasPublicMediaPricing(model.record) ? (
          <div className='dp-card-data'>
            <span>{t('Media pricing')}</span>
            <strong>
              <PublicMediaPrices record={model.record} compact />
            </strong>
          </div>
        ) : (
          (availablePrices.length > 0
            ? availablePrices
            : prices.slice(0, 1)
          ).map(([label, price]) => (
            <div className='dp-card-data' key={label}>
              <span>{label}</span>
              <strong>{price}</strong>
            </div>
          ))
        ))}
    </a>
  )
}

export function PublicCatalog(props: {
  models: PublicModel[]
  notice: React.ReactNode
}) {
  const { t, i18n } = useTranslation()
  const labels = usePublicLabels()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [search, setSearch] = useState(
    () => new URLSearchParams(location.search).get('q') || ''
  )
  const [familyFilter, setFamilyFilter] = useState<string[]>([])
  const [modalityFilter, setModalityFilter] = useState<string[]>([])
  const [outputFilter, setOutputFilter] = useState('')
  const [context, setContext] = useState(0)
  const [sort, setSort] = useState('recommended')
  const [grid, setGrid] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const shelf = useRef<HTMLDivElement>(null)
  const [shelfEdges, setShelfEdges] = useState({ previous: false, next: false })
  const featuredModels = props.models.slice(0, 8)
  const featuredCount = featuredModels.length

  useEffect(() => {
    const element = shelf.current
    if (!element) return

    const updateEdges = () => {
      const previous = element.scrollLeft > 1
      const next =
        element.scrollLeft + element.clientWidth < element.scrollWidth - 1
      setShelfEdges((current) =>
        current.previous === previous && current.next === next
          ? current
          : { previous, next }
      )
    }
    const observer = new ResizeObserver(updateEdges)
    observer.observe(element)
    element.addEventListener('scroll', updateEdges, { passive: true })
    updateEdges()
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', updateEdges)
    }
  }, [featuredCount])

  const scrollShelf = (direction: -1 | 1) => {
    const element = shelf.current
    if (!element || element.children.length < 2) return
    const [first, second] = element.children
    const distance =
      second.getBoundingClientRect().left - first.getBoundingClientRect().left
    element.scrollBy({ left: direction * distance })
  }

  const { copiedText, copyToClipboard } = useCopyToClipboard()
  const priceTiers = useMemo(
    () =>
      new Map(
        props.models.map((model) => [
          model.id,
          getDynamicPricingTiers(model.record),
        ])
      ),
    [props.models]
  )
  const models = props.models.filter(
    ({ id, name, family, record, outputModalities }) =>
      (!familyFilter.length || familyFilter.includes(family.key)) &&
      (!modalityFilter.length ||
        record.input_modalities?.some((m) => modalityFilter.includes(m))) &&
      (!outputFilter || outputModalities.some((m) => m === outputFilter)) &&
      (!context || (record.context_length ?? 0) >= context) &&
      [id, name, labels.authors[family.key]]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase())
  )
  if (sort === 'name') models.sort((a, b) => a.name.localeCompare(b.name))
  if (sort === 'context') {
    models.sort(
      (a, b) => (b.record.context_length ?? 0) - (a.record.context_length ?? 0)
    )
  }
  if (sort === 'price') {
    const price = (model: PublicModel) =>
      publicPriceRange(model.record, 'input', priceTiers.get(model.id))?.[0] ??
      Infinity
    models.sort((a, b) => price(a) - price(b))
  }
  const allModalities = Object.keys(
    labels.modalities
  ) as (keyof typeof labels.modalities)[]
  const outputOptions = (
    Object.keys(
      labels.outputModalities
    ) as (keyof typeof labels.outputModalities)[]
  ).filter((value) =>
    props.models.some((model) => model.outputModalities.includes(value))
  )
  const reset = () => {
    setSearch('')
    setFamilyFilter([])
    setModalityFilter([])
    setOutputFilter('')
    setContext(0)
  }
  return (
    <main className='dp-catalog'>
      <header className='dp-catalog-intro'>
        <h1>{t('Model catalog', { defaultValue: '模型广场' })}</h1>
        <p>
          {t(
            'Browse domestic models, compare specifications, and check API prices.',
            { defaultValue: '发现国产模型，比较模型能力与 API 价格。' }
          )}
        </p>
      </header>
      {props.notice}
      <PublicPromotionShowcase models={props.models} placement='catalog' />
      {featuredCount > 0 && (
        <section
          className='dp-shelf-section'
          aria-labelledby='catalog-featured-title'
        >
          <div className='dp-shelf-heading'>
            <h2 id='catalog-featured-title'>{t('Featured models')}</h2>
            <div
              className='dp-controls'
              hidden={!shelfEdges.previous && !shelfEdges.next}
            >
              <Button
                variant='outline'
                size='icon'
                aria-label={t('Previous models', {
                  defaultValue: '上一组模型',
                })}
                aria-controls='catalog-featured-models'
                disabled={!shelfEdges.previous}
                onClick={() => scrollShelf(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant='outline'
                size='icon'
                aria-label={t('Next models', { defaultValue: '下一组模型' })}
                aria-controls='catalog-featured-models'
                disabled={!shelfEdges.next}
                onClick={() => scrollShelf(1)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
          <div className='dp-shelf' id='catalog-featured-models' ref={shelf}>
            {featuredModels.map((model) => (
              <PublicModelCard key={model.id} model={model} />
            ))}
          </div>
        </section>
      )}
      <div className='dp-catalog-body'>
        <Button
          type='button'
          variant='outline'
          className='dp-filter-toggle'
          aria-expanded={filtersOpen}
          aria-controls='catalog-filters'
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <SlidersHorizontal aria-hidden='true' />
          {t('Filters', { defaultValue: '筛选' })}
        </Button>
        <aside
          id='catalog-filters'
          data-open={filtersOpen}
          className='dp-panel dp-filters'
        >
          <div className='dp-filter-heading'>
            <h2>{t('Filters', { defaultValue: '筛选' })}</h2>
            <Button variant='ghost' size='sm' onClick={reset}>
              {t('Clear', { defaultValue: '清除' })}
            </Button>
          </div>
          <fieldset>
            <legend>
              {t('Input modalities', { defaultValue: '输入模态' })}
            </legend>
            {allModalities.map((m) => (
              <label key={m}>
                <input
                  type='checkbox'
                  checked={modalityFilter.includes(m)}
                  onChange={(e) =>
                    setModalityFilter(
                      e.target.checked
                        ? [...modalityFilter, m]
                        : modalityFilter.filter((x) => x !== m)
                    )
                  }
                />
                {labels.modalities[m]}
              </label>
            ))}
          </fieldset>
          {outputOptions.length > 0 && (
            <fieldset>
              <legend>{t('Output modality')}</legend>
              <NativeSelect
                aria-label={t('Output modality')}
                value={outputFilter}
                onChange={(event) => setOutputFilter(event.target.value)}
              >
                <NativeSelectOption value=''>{t('All')}</NativeSelectOption>
                {outputOptions.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {labels.outputModalities[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </fieldset>
          )}
          <fieldset>
            <legend>{t('Model author', { defaultValue: '模型作者' })}</legend>
            {publicFamilies
              .filter((f) => props.models.some((m) => m.family.key === f.key))
              .map((f) => (
                <label key={f.key}>
                  <input
                    type='checkbox'
                    checked={familyFilter.includes(f.key)}
                    onChange={(e) =>
                      setFamilyFilter(
                        e.target.checked
                          ? [...familyFilter, f.key]
                          : familyFilter.filter((x) => x !== f.key)
                      )
                    }
                  />
                  {labels.authors[f.key]}
                </label>
              ))}
          </fieldset>
          <fieldset>
            <legend>
              {t('Context window', { defaultValue: '上下文长度' })}
            </legend>
            <div className='dp-context-options'>
              {[16000, 64000, 128000, 256000, 1000000].map((n) => (
                <button
                  type='button'
                  key={n}
                  aria-pressed={context === n}
                  onClick={() => setContext(context === n ? 0 : n)}
                >
                  ≥{publicContext(n)}
                </button>
              ))}
            </div>
          </fieldset>
        </aside>
        <section className='dp-panel dp-results'>
          <h2>
            {t('Model list', { defaultValue: '模型列表' })}{' '}
            <small>{models.length}</small>
          </h2>
          <div className='dp-toolbar'>
            <div className='dp-search'>
              <Search size={16} aria-hidden='true' />
              <Input
                value={search}
                placeholder={t('Search models', { defaultValue: '搜索模型' })}
                aria-label={t('Search models', { defaultValue: '搜索模型' })}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <NativeSelect
              aria-label={t('Sort models', { defaultValue: '模型排序' })}
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <NativeSelectOption value='recommended'>
                {t('Recommended', { defaultValue: '推荐排序' })}
              </NativeSelectOption>
              <NativeSelectOption value='name'>
                {t('Model name', { defaultValue: '模型名称' })}
              </NativeSelectOption>
              <NativeSelectOption value='context'>
                {t('Longest context', { defaultValue: '上下文从长到短' })}
              </NativeSelectOption>
              <NativeSelectOption value='price'>
                {t('Lowest input price', { defaultValue: '输入价格从低到高' })}
              </NativeSelectOption>
            </NativeSelect>
            <Button
              variant='outline'
              size='icon'
              aria-pressed={!grid}
              aria-label={t('List view', { defaultValue: '列表视图' })}
              onClick={() => setGrid(false)}
            >
              <List />
            </Button>
            <Button
              variant='outline'
              size='icon'
              aria-pressed={grid}
              aria-label={t('Card view', { defaultValue: '卡片视图' })}
              onClick={() => setGrid(true)}
            >
              <Grid2X2 />
            </Button>
          </div>
          {models.length === 0 && (
            <div className='dp-empty'>
              {t('No matching models', { defaultValue: '没有匹配的模型' })}
              <Button variant='outline' onClick={reset}>
                {t('Clear filters', { defaultValue: '清除筛选' })}
              </Button>
            </div>
          )}
          {grid ? (
            <div className='dp-card-grid'>
              {models.map((m) => (
                <PublicModelCard key={m.id} model={m} />
              ))}
            </div>
          ) : (
            models.length > 0 && (
              <div className='dp-table-scroll'>
                <table>
                  <thead>
                    <tr>
                      <th>{t('Model', { defaultValue: '模型' })}</th>
                      <th>{t('Output modality')}</th>
                      <th>
                        {t('Context window', { defaultValue: '上下文长度' })}
                      </th>
                      <th>{t('Max output', { defaultValue: '最大输出' })}</th>
                      <th>
                        {t('Input / 1M tokens', {
                          defaultValue: '输入 / 百万 tokens',
                        })}
                      </th>
                      <th>
                        {t('Output / 1M tokens', {
                          defaultValue: '输出 / 百万 tokens',
                        })}
                      </th>
                      <th>
                        {t('Cache read / 1M tokens', {
                          defaultValue: '缓存命中 / 百万 tokens',
                        })}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.map((m) => {
                      const tiers = priceTiers.get(m.id)
                      const input = publicPrice(m.record, 'input', tiers)
                      const output = publicPrice(m.record, 'output', tiers)
                      const cache = publicPrice(m.record, 'cache', tiers)
                      const perRequest = publicPrice(m.record, 'request', tiers)
                      let priceCells = (
                        <>
                          <td>{input}</td>
                          <td>{output}</td>
                          <td>{cache}</td>
                        </>
                      )
                      if (m.record.pricing_available === false) {
                        priceCells = (
                          <td colSpan={3}>{t('Pricing unavailable')}</td>
                        )
                      } else if (hasPublicMediaPricing(m.record)) {
                        priceCells = (
                          <td colSpan={3}>
                            <a href={modelHref(m.id)}>
                              <PublicMediaPrices record={m.record} compact />
                            </a>
                          </td>
                        )
                      } else if (
                        perRequest !== '—' &&
                        input === '—' &&
                        output === '—' &&
                        cache === '—'
                      ) {
                        priceCells = (
                          <td colSpan={3}>
                            {t('Price per request')} · {perRequest}
                          </td>
                        )
                      }
                      return (
                        <tr key={m.id}>
                          <td>
                            <div className='dp-model-cell'>
                              {getLobeIcon(m.family.icon, 24)}
                              <a href={modelHref(m.id)}>
                                {m.name}
                                {m.name !== m.id && <small>{m.id}</small>}
                              </a>
                              <Button
                                variant='ghost'
                                size='icon-xs'
                                aria-label={t('Copy model ID', {
                                  defaultValue: '复制模型 ID',
                                })}
                                onClick={() => void copyToClipboard(m.id)}
                              >
                                {copiedText === m.id ? <Check /> : <Copy />}
                              </Button>
                            </div>
                            {m.record.public_description && (
                              <p className='dp-list-description'>
                                {m.record.public_description}
                              </p>
                            )}
                            <PublicPromotionTags model={m} />
                          </td>
                          <td>
                            {m.outputModalities
                              .map((value) => labels.outputModalities[value])
                              .join(' / ') || '—'}
                          </td>
                          <td>
                            {publicTokenCount(
                              m.record.context_length,
                              locale
                            ) ?? '—'}
                          </td>
                          <td>
                            {publicTokenCount(
                              m.record.max_output_tokens,
                              locale
                            ) ?? '—'}
                          </td>
                          {priceCells}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )
          )}
        </section>
      </div>
    </main>
  )
}

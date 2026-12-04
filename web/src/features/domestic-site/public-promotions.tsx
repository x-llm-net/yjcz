import { ArrowRight, Clock3 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { getLobeIcon } from '@/lib/lobe-icon'

import { promotionAudienceLabel } from './lib/model-promotion-schema'
import {
  modelHref,
  publicModelPromotions,
  type PublicModel,
  type PublicModelPromotion,
} from './public-models'

function usePromotionLabel() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (basisPoints: number) => {
    const rate = basisPoints / 10000
    const discount = locale?.startsWith('zh')
      ? new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(
          rate * 10
        )
      : new Intl.NumberFormat(locale, {
          style: 'percent',
          maximumFractionDigits: 2,
        }).format(1 - rate)
    return t('Limited-time {{discount}} off', { discount })
  }
}

export function PublicPromotionTags(props: { model: PublicModel }) {
  const { t } = useTranslation()
  const label = usePromotionLabel()
  const promotions = publicModelPromotions(props.model.record)
  if (!promotions.length) return null
  return (
    <div className='dp-offer-tags'>
      {promotions.map((promotion) => (
        <Badge
          className='dp-offer-badge'
          key={promotion.audience ?? 'all'}
          title={promotion.title}
        >
          {label(promotion.basis_points)} ·{' '}
          {promotionAudienceLabel(promotion.audience, t)}
        </Badge>
      ))}
    </div>
  )
}

export function PublicPromotionShowcase(props: {
  models: PublicModel[]
  placement: 'home' | 'catalog' | 'detail'
}) {
  const { t, i18n } = useTranslation()
  const label = usePromotionLabel()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const offers = props.models
    .flatMap((model) =>
      publicModelPromotions(model.record).map((promotion) => ({
        model,
        promotion,
      }))
    )
    .sort((a, b) => a.promotion.basis_points - b.promotion.basis_points)
  const first = offers[0]
  if (!first) return null
  const { model, promotion } = first
  const detail = props.placement === 'detail'
  const deadline = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Shanghai',
  })
  const endTime = (offer: PublicModelPromotion) => {
    const ends = new Date(offer.ends_at * 1000)
    return <time dateTime={ends.toISOString()}>{deadline.format(ends)}</time>
  }
  if (props.placement === 'home') {
    return (
      <section className='dp-home-offer' aria-label={t('Limited-time offers')}>
        <a
          href={`${modelHref(model.id)}#pricing`}
          className='dp-home-offer-link'
        >
          <span className='dp-home-offer-model'>
            <Badge>{label(promotion.basis_points)}</Badge>
            <strong>{model.name}</strong>
          </span>
          <span className='dp-home-offer-terms'>
            <span>{promotionAudienceLabel(promotion.audience, t)}</span>
            <span>
              {t('Ends at (Beijing time)')} {endTime(promotion)}
            </span>
          </span>
          <span className='dp-home-offer-action'>
            {t('View activity price')}
            <ArrowRight size={16} aria-hidden='true' />
          </span>
        </a>
      </section>
    )
  }
  return (
    <section
      className='dp-offer'
      data-placement={props.placement}
      aria-label={t('Limited-time offers')}
    >
      <div className='dp-offer-feature'>
        <div className='dp-offer-copy'>
          <div className='dp-offer-eyebrow'>
            {getLobeIcon(model.family.icon, 22)}
            <span>{model.name}</span>
            <Badge variant='outline' className='dp-offer-eligibility'>
              {promotionAudienceLabel(promotion.audience, t)}
            </Badge>
          </div>
          <h2>{label(promotion.basis_points)}</h2>
          <p className='dp-offer-title'>{promotion.title}</p>
          {promotion.description && (
            <p className='dp-offer-description'>{promotion.description}</p>
          )}
        </div>
        <div className='dp-offer-action'>
          <p className='dp-offer-deadline'>
            <Clock3 size={15} aria-hidden='true' />
            <span>
              {t('Ends at (Beijing time)')} {endTime(promotion)}
            </span>
          </p>
          <a
            className={buttonVariants({ className: 'dp-offer-cta' })}
            href={detail ? '#pricing' : `${modelHref(model.id)}#pricing`}
          >
            {t('View activity price')}
            <ArrowRight aria-hidden='true' />
          </a>
        </div>
      </div>
      {offers.length > 1 && (
        <ul className='dp-offer-other'>
          {offers.slice(1, 3).map((offer) => (
            <li key={`${offer.model.id}:${offer.promotion.audience ?? 'all'}`}>
              {detail ? (
                <div className='dp-offer-terms'>
                  <strong>{label(offer.promotion.basis_points)}</strong>
                  <span>
                    {promotionAudienceLabel(offer.promotion.audience, t)}
                  </span>
                  <span>{offer.promotion.title}</span>
                  <small>
                    {t('Ends at (Beijing time)')} {endTime(offer.promotion)}
                  </small>
                  {offer.promotion.description && (
                    <p>{offer.promotion.description}</p>
                  )}
                </div>
              ) : (
                <a href={`${modelHref(offer.model.id)}#pricing`}>
                  <strong>{label(offer.promotion.basis_points)}</strong>
                  <span>{offer.model.name}</span>
                  <small>
                    {promotionAudienceLabel(offer.promotion.audience, t)}
                  </small>
                  <ArrowRight size={14} aria-hidden='true' />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

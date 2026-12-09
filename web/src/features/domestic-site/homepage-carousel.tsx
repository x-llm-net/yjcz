import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, buttonVariants } from '@/components/ui/button'
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from '@/components/ui/carousel'

import brandArt from './home-images/hero.jpg'
import spotlightArt from './home-images/model-spotlight.jpg'
import {
  fetchHomepageSlides,
  homepageFeaturedModel,
  homepageSlidesKey,
} from './homepage-slides'
import { modelHref, type PublicModel } from './public-models'

export function HomepageCarousel(props: {
  models: PublicModel[]
  notice: React.ReactNode
}) {
  const { t } = useTranslation()
  const config = useQuery({
    queryKey: homepageSlidesKey,
    queryFn: () => fetchHomepageSlides(),
    staleTime: 0,
    retry: false,
  })
  const container = useRef<HTMLDivElement>(null)
  const [api, setApi] = useState<CarouselApi>()
  const [current, setCurrent] = useState(0)
  const [paused, setPaused] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(true)
  const defaultSlide = {
    title: 'DeepSeek V4.1 Flash',
    description: t(
      'For frequent conversations, content generation, and document work.'
    ),
    button: t('View model'),
    model: homepageFeaturedModel,
    image: '',
    href: '',
    enabled: true,
  }
  const availableSlides =
    config.data === null ? [defaultSlide] : (config.data ?? [])
  const slides = [
    ...new Map(
      availableSlides
        .filter(
          (slide) =>
            !slide.model ||
            props.models.some((model) => model.id === slide.model)
        )
        .map((slide) => [JSON.stringify(slide), slide] as const)
    ),
  ]
  const count = slides.length + 1

  useEffect(() => {
    const node = container.current
    if (!node) return
    const header = node
      .closest('.domestic-portal')
      ?.querySelector('.domestic-topbar')
    const notice = node.querySelector('.home-announcement')
    const resize = () => {
      const height =
        (header?.getBoundingClientRect().height ?? 0) +
        (notice?.getBoundingClientRect().height ?? 0)
      node.style.setProperty('--home-chrome', `${height}px`)
    }
    const observer = new ResizeObserver(resize)
    if (header) observer.observe(header)
    if (notice) observer.observe(notice)
    resize()
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(preference.matches)
    update()
    preference.addEventListener('change', update)
    return () => preference.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    if (!api) return
    const update = () => setCurrent(api.selectedScrollSnap())
    const onDrag = () => setPaused(true)
    update()
    api.on('select', update).on('reInit', update).on('pointerDown', onDrag)
    return () => {
      api.off('select', update).off('reInit', update).off('pointerDown', onDrag)
    }
  }, [api])

  useEffect(() => {
    if (!api || count < 2 || paused || hovered || focused || reducedMotion) {
      return
    }
    let timer: number | undefined
    const schedule = () => {
      window.clearTimeout(timer)
      if (!document.hidden) {
        timer = window.setTimeout(() => api.scrollNext(), 8500)
      }
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [api, count, current, paused, hovered, focused, reducedMotion])

  return (
    <div ref={container}>
      <div className='home-announcement'>{props.notice}</div>
      <Carousel
        className='home-carousel'
        aria-label={t('Homepage carousel')}
        opts={{
          loop: count > 1,
          watchFocus: false,
          breakpoints: {
            '(prefers-reduced-motion: reduce)': { duration: 0 },
          },
        }}
        setApi={setApi}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocusCapture={() => setFocused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setFocused(false)
          }
        }}
      >
        <CarouselContent className='home-slide-track m-0 touch-pan-y'>
          <CarouselItem
            className='home-slide home-platform-slide p-0'
            inert={current !== 0}
          >
            <img
              className='home-slide-art'
              src={brandArt}
              alt=''
              fetchPriority='high'
            />
            <div className='home-wrap home-slide-copy'>
              <h1 aria-label={t('Domestic AI model platform')}>
                <span className='home-platform-title-accent'>
                  {t('Domestic AI models')}
                </span>
                <span>{t('Service platform')}</span>
              </h1>
              <p className='home-platform-slogan'>
                {t('What you imagine light-years away is possible today.')}
              </p>
              <div className='hero-actions'>
                <a
                  className={buttonVariants({ className: 'home-primary' })}
                  href='/portal/playground'
                >
                  {t('Try models online')} <ArrowUpRight aria-hidden='true' />
                </a>
                <a
                  className={buttonVariants({
                    variant: 'outline',
                    className: 'home-secondary',
                  })}
                  href='/portal/models'
                >
                  {t('View models and pricing')}{' '}
                  <ArrowUpRight aria-hidden='true' />
                </a>
              </div>
            </div>
          </CarouselItem>
          {slides.map(([key, slide], index) => (
            <CarouselItem
              key={key}
              className='home-slide home-model-slide p-0'
              inert={current !== index + 1}
            >
              <img
                className='home-slide-art'
                src={slide.image || spotlightArt}
                alt=''
                loading='lazy'
              />
              <div className='home-wrap home-slide-copy'>
                <h2>{slide.title}</h2>
                {slide.description && <p>{slide.description}</p>}
                {slide.button && (
                  <div className='hero-actions'>
                    <a
                      className={buttonVariants({ className: 'home-primary' })}
                      href={slide.model ? modelHref(slide.model) : slide.href}
                    >
                      {slide.button} <ArrowUpRight aria-hidden='true' />
                    </a>
                  </div>
                )}
              </div>
            </CarouselItem>
          ))}
        </CarouselContent>
        {count > 1 && (
          <div className='home-wrap home-slide-controls'>
            <div className='home-slide-indicators'>
              {[
                ['platform', t('Platform overview')] as const,
                ...slides.map(([key, slide]) => [key, slide.title] as const),
              ].map(([key, title], index) => (
                <Button
                  key={key}
                  type='button'
                  variant='ghost'
                  className='home-slide-dot'
                  aria-label={title}
                  aria-pressed={current === index}
                  onClick={() => {
                    setPaused(true)
                    api?.scrollTo(index)
                  }}
                />
              ))}
              {!reducedMotion && (
                <Button
                  type='button'
                  variant='ghost'
                  className='home-slide-toggle'
                  aria-label={
                    paused ? t('Resume carousel') : t('Pause carousel')
                  }
                  onClick={() => setPaused(!paused)}
                >
                  {paused ? (
                    <Play aria-hidden='true' />
                  ) : (
                    <Pause aria-hidden='true' />
                  )}
                </Button>
              )}
            </div>
            <div className='home-slide-arrows'>
              <CarouselPrevious
                variant='ghost'
                className='static translate-none'
                aria-label={t('Previous slide')}
              />
              <CarouselNext
                variant='ghost'
                className='static translate-none'
                aria-label={t('Next slide')}
              />
            </div>
          </div>
        )}
      </Carousel>
    </div>
  )
}

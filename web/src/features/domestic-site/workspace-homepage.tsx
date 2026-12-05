import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { PageTitle, Panel } from './console-ui'
import {
  fetchHomepageSlides,
  homepageAdminUrl,
  homepageFeaturedModel,
  homepageSlidesKey,
  type HomepageSlide,
} from './homepage-slides'
import { usePublicModels } from './public-models'

const emptySlide: HomepageSlide = {
  title: '',
  description: '',
  image: '',
  button: '',
  href: '',
  model: '',
  enabled: true,
}

export default function DomesticHomepageSettings(props: { userId: number }) {
  const { t } = useTranslation()
  const key = ['domestic-homepage-admin', props.userId]
  const settings = useQuery({
    queryKey: key,
    queryFn: () => fetchHomepageSlides(homepageAdminUrl),
  })

  return (
    <section className='dc'>
      <PageTitle title={t('Homepage carousel')} />
      {settings.isPending && <p role='status'>{t('Loading…')}</p>}
      {settings.isError && (
        <p role='alert'>
          {getServerErrorMessage(settings.error)}{' '}
          <Button variant='outline' onClick={() => void settings.refetch()}>
            {t('Retry')}
          </Button>
        </p>
      )}
      {settings.isSuccess && (
        <HomepageSlideEditor
          initial={
            settings.data ?? [
              {
                ...emptySlide,
                title: 'DeepSeek V4.1 Flash',
                model: homepageFeaturedModel,
                button: t('View model'),
                description: t(
                  'For frequent conversations, content generation, and document work.'
                ),
              },
            ]
          }
          settingsKey={key}
        />
      )}
    </section>
  )
}

function HomepageSlideEditor(props: {
  initial: HomepageSlide[]
  settingsKey: (string | number)[]
}) {
  const { t } = useTranslation()
  const id = useId()
  const cache = useQueryClient()
  const catalog = usePublicModels()
  const [slides, setSlides] = useState(() =>
    props.initial.map((data, draftId) => ({ data, draftId }))
  )
  const nextDraft = useRef(props.initial.length)
  const save = useMutation({
    mutationFn: async () => {
      const { data } = await api.put<{
        success: boolean
        data: HomepageSlide[]
      }>(
        homepageAdminUrl,
        slides.map((slide) => slide.data),
        { skipErrorHandler: true }
      )
      return requireServerSuccess(data).data
    },
    onSuccess: (saved) => {
      setSlides((items) =>
        saved.map((data, index) => ({ ...items[index], data }))
      )
      cache.setQueryData(props.settingsKey, saved)
      cache.setQueryData(
        homepageSlidesKey,
        saved.filter((slide) => slide.enabled)
      )
      toast.success(t('Saved successfully'))
    },
    onError: (error) => toast.error(getServerErrorMessage(error)),
  })
  const update = (index: number, patch: Partial<HomepageSlide>) => {
    setSlides((items) =>
      items.map((item, position) =>
        position === index
          ? { ...item, data: { ...item.data, ...patch } }
          : item
      )
    )
  }
  const move = (index: number, difference: number) => {
    setSlides((items) => {
      const next = [...items]
      const target = index + difference
      next[index] = items[target]
      next[target] = items[index]
      return next
    })
  }
  return (
    <form
      className='grid gap-4'
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
    >
      <p className='text-muted-foreground text-sm'>
        {t(
          'The platform introduction stays first. Changes appear on the homepage after saving.'
        )}
      </p>
      <fieldset disabled={save.isPending} className='grid gap-4'>
        {slides.map(({ data: slide, draftId }, index) => {
          const field = `${id}-${draftId}`
          return (
            <Panel key={draftId}>
              <div className='grid gap-4 p-5'>
                <div className='flex flex-wrap items-center justify-between gap-3'>
                  <h2 className='text-base font-semibold'>
                    {slide.title || t('New slide')}
                  </h2>
                  <div className='flex items-center gap-2'>
                    <Button
                      type='button'
                      variant='outline'
                      size='icon-sm'
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      aria-label={t('Move up')}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      size='icon-sm'
                      disabled={index === slides.length - 1}
                      onClick={() => move(index, 1)}
                      aria-label={t('Move down')}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      size='icon-sm'
                      onClick={() =>
                        setSlides((items) =>
                          items.filter((_, position) => position !== index)
                        )
                      }
                      aria-label={t('Remove')}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
                <div className='grid gap-4 md:grid-cols-2'>
                  <Field>
                    <FieldLabel htmlFor={`${field}-title`}>
                      {t('Title')}
                    </FieldLabel>
                    <Input
                      id={`${field}-title`}
                      required
                      maxLength={90}
                      value={slide.title}
                      onChange={(event) =>
                        update(index, { title: event.target.value })
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${field}-status`}>
                      {t('Status')}
                    </FieldLabel>
                    <NativeSelect
                      id={`${field}-status`}
                      value={slide.enabled ? 'enabled' : 'disabled'}
                      onChange={(event) =>
                        update(index, {
                          enabled: event.target.value === 'enabled',
                        })
                      }
                    >
                      <NativeSelectOption value='enabled'>
                        {t('Enabled')}
                      </NativeSelectOption>
                      <NativeSelectOption value='disabled'>
                        {t('Disabled')}
                      </NativeSelectOption>
                    </NativeSelect>
                  </Field>
                  <Field className='md:col-span-2'>
                    <FieldLabel htmlFor={`${field}-description`}>
                      {t('Description')}
                    </FieldLabel>
                    <Textarea
                      id={`${field}-description`}
                      rows={2}
                      maxLength={200}
                      value={slide.description}
                      onChange={(event) =>
                        update(index, { description: event.target.value })
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${field}-image`}>
                      {t('Background image URL')}
                    </FieldLabel>
                    <Input
                      id={`${field}-image`}
                      maxLength={2048}
                      placeholder={t(
                        'Leave empty to use the default background'
                      )}
                      value={slide.image}
                      onChange={(event) =>
                        update(index, { image: event.target.value })
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${field}-button`}>
                      {t('Button text')}
                    </FieldLabel>
                    <Input
                      id={`${field}-button`}
                      maxLength={35}
                      value={slide.button}
                      onChange={(event) => {
                        const button = event.target.value
                        update(
                          index,
                          button ? { button } : { button, model: '', href: '' }
                        )
                      }}
                    />
                  </Field>
                  {slide.button && (
                    <>
                      <Field>
                        <FieldLabel htmlFor={`${field}-model`}>
                          {t('Model')}
                        </FieldLabel>
                        <NativeSelect
                          id={`${field}-model`}
                          value={slide.model}
                          onChange={(event) =>
                            update(index, {
                              model: event.target.value,
                              href: '',
                            })
                          }
                        >
                          <NativeSelectOption value=''>
                            {t('Custom link')}
                          </NativeSelectOption>
                          {slide.model &&
                            !catalog.models.some(
                              (model) => model.id === slide.model
                            ) && (
                              <NativeSelectOption value={slide.model}>
                                {slide.model}
                              </NativeSelectOption>
                            )}
                          {catalog.models.map((model) => (
                            <NativeSelectOption key={model.id} value={model.id}>
                              {model.name}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      </Field>
                      {!slide.model && (
                        <Field>
                          <FieldLabel htmlFor={`${field}-href`}>
                            {t('Button link')}
                          </FieldLabel>
                          <Input
                            id={`${field}-href`}
                            required
                            maxLength={2048}
                            placeholder='/portal/models'
                            value={slide.href}
                            onChange={(event) =>
                              update(index, { href: event.target.value })
                            }
                          />
                        </Field>
                      )}
                    </>
                  )}
                </div>
              </div>
            </Panel>
          )
        })}
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={slides.length >= 6}
            onClick={() => {
              const draftId = nextDraft.current++
              setSlides((items) => [
                ...items,
                { data: { ...emptySlide }, draftId },
              ])
            }}
          >
            {t('Add slide')}
          </Button>
          <Button type='submit' disabled={save.isPending}>
            {t('Save')}
          </Button>
        </div>
      </fieldset>
    </form>
  )
}

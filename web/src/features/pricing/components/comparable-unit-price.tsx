import { useTranslation } from 'react-i18next'

export function ComparableUnitPrice(props: {
  current: string
  regular?: string
}) {
  const { t } = useTranslation()
  if (!props.regular || props.regular === props.current) return props.current
  return (
    <span className='inline-flex flex-wrap items-baseline justify-end gap-x-2 gap-y-0.5'>
      <s className='text-muted-foreground text-xs font-normal'>
        <span className='sr-only'>{t('Regular price')} </span>
        {props.regular}
      </s>
      <strong className='text-primary'>{props.current}</strong>
    </span>
  )
}

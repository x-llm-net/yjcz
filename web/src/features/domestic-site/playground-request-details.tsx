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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'

export function PlaygroundUsageLink(props: {
  param: 'request_id' | 'task_id'
  id: string
}) {
  const { t } = useTranslation()
  const query = new URLSearchParams({
    [props.param]: props.id,
    locate_receipt: '1',
  })

  return (
    <a
      className='rounded-sm text-[#6439c7] underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-[#6439c7]'
      href={`/portal/account/usage?${query}`}
    >
      {t('View usage')}
    </a>
  )
}

export function PlaygroundRequestDetails(props: { requestId: string }) {
  const { t } = useTranslation()
  return (
    <div className='mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600'>
      <span>{t('Request ID')}</span>
      <code className='min-w-0 break-all'>{props.requestId}</code>
      <CopyButton
        value={props.requestId}
        aria-label={t('Copy to clipboard')}
        className='size-8'
      />
      <PlaygroundUsageLink param='request_id' id={props.requestId} />
    </div>
  )
}

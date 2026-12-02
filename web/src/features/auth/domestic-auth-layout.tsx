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
import { Link } from '@tanstack/react-router'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import '@/features/domestic-site/auth-page.css'
import '@/features/domestic-site/portal-shell.css'
import './domestic-auth-layout.css'

export function DomesticAuthLayout(props: {
  title: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  const titleId = useId()

  return (
    <div className='domestic-portal domestic-account-auth'>
      <header className='domestic-topbar'>
        <div className='domestic-topbar-content'>
          <Link to='/portal' className='domestic-brand'>
            <span className='domestic-mark' aria-hidden='true'>
              <span />
            </span>
            {t('Domestic AI Platform')}
          </Link>
        </div>
      </header>
      <main className='domestic-auth' aria-labelledby={titleId}>
        <section className='domestic-auth-card'>
          <header className='domestic-auth-heading'>
            <h1 id={titleId}>{props.title}</h1>
          </header>
          {props.children}
        </section>
      </main>
      <footer className='domestic-footer'>
        <a href='https://github.com/QuantumNous/new-api'>{t('New API')}</a>
      </footer>
    </div>
  )
}

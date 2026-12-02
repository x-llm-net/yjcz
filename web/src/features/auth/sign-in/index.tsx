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
import { Link, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { useStatus } from '@/hooks/use-status'

import { TermsFooter } from '../components/terms-footer'
import { UserAuthForm } from './components/user-auth-form'

import '@/features/domestic-site/auth-page.css'
import '@/features/domestic-site/portal-shell.css'
import './sign-in.css'

export function SignIn() {
  const { t } = useTranslation()
  const { redirect } = useSearch({ from: '/(auth)/sign-in' })
  const { status } = useStatus()

  return (
    <div className='domestic-portal domestic-sign-in'>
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
      <main className='domestic-auth' aria-labelledby='sign-in-title'>
        <section className='domestic-auth-card'>
          <header className='domestic-auth-heading'>
            <h1 id='sign-in-title'>{t('Sign in')}</h1>
          </header>
          <UserAuthForm redirectTo={redirect} />
          {!status?.self_use_mode_enabled &&
            status?.register_enabled !== false && (
              <p className='domestic-auth-account'>
                {t("Don't have an account?")}
                <Link to='/sign-up' search={{ redirect }}>
                  {t('Sign up')}
                </Link>
              </p>
            )}
          <TermsFooter variant='sign-in' status={status} className='mt-4' />
        </section>
      </main>
      <footer className='domestic-footer'>
        <a href='https://github.com/QuantumNous/new-api'>{t('New API')}</a>
      </footer>
    </div>
  )
}

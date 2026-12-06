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
import { DomesticAuthLayout } from '../domestic-auth-layout'
import { SignUpForm } from './components/sign-up-form'

export function SignUp() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { redirect, campaign, ref } = useSearch({ from: '/(auth)/sign-up' })

  return (
    <DomesticAuthLayout title={t('Create an account')}>
      <SignUpForm
        redirectTo={redirect}
        initialCampaignCode={campaign}
        initialPromotionCode={ref}
      />
      <p className='domestic-auth-account'>
        {t('Already have an account?')}
        <Link to='/sign-in' search={{ redirect }}>
          {t('Sign in')}
        </Link>
      </p>
      <TermsFooter variant='sign-up' status={status} className='mt-4' />
    </DomesticAuthLayout>
  )
}

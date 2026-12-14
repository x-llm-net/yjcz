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
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Textarea } from '@/components/ui/textarea'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'
import {
  PRIVACY_POLICY_DRAFT,
  USER_AGREEMENT_DRAFT,
} from './legal-document-drafts'

const legalDocumentsSchema = z.object({
  userAgreement: z.string(),
  privacyPolicy: z.string(),
})

type LegalDocumentsFormValues = z.infer<typeof legalDocumentsSchema>

type LegalDocumentsSectionProps = {
  defaultValues: LegalDocumentsFormValues
}

export function LegalDocumentsSection({
  defaultValues,
}: LegalDocumentsSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const { form, handleSubmit, handleReset, isDirty, isSubmitting } =
    useSettingsForm<LegalDocumentsFormValues>({
      resolver: zodResolver(legalDocumentsSchema),
      defaultValues: {
        userAgreement: defaultValues.userAgreement ?? '',
        privacyPolicy: defaultValues.privacyPolicy ?? '',
      },
      onSubmit: async (_values, changedFields) => {
        for (const [key, value] of Object.entries(changedFields)) {
          await updateOption.mutateAsync({
            key:
              key === 'userAgreement'
                ? 'legal.user_agreement'
                : 'legal.privacy_policy',
            value: typeof value === 'string' ? value : '',
          })
        }
      },
    })

  return (
    <SettingsSection title={t('Legal documents')}>
      <div
        role='note'
        className='bg-muted/40 rounded-md border px-4 py-3 text-sm'
      >
        <p>{t('Legal documents publishing notice')}</p>
        <p className='text-muted-foreground mt-1'>
          {t('Legal document draft notice')}
        </p>
      </div>
      <Form {...form}>
        <SettingsForm onSubmit={handleSubmit}>
          <SettingsPageFormActions
            onSave={handleSubmit}
            onReset={handleReset}
            isSaving={isSubmitting || updateOption.isPending}
            isResetDisabled={!isDirty}
          />
          <FormField
            control={form.control}
            name='userAgreement'
            render={({ field }) => (
              <FormItem>
                <div className='flex flex-wrap items-center justify-between gap-3'>
                  <FormLabel>{t('User Agreement')}</FormLabel>
                  <Button
                    type='button'
                    variant='link'
                    size='sm'
                    className='h-auto px-0'
                    onClick={() =>
                      form.setValue('userAgreement', USER_AGREEMENT_DRAFT, {
                        shouldDirty: true,
                        shouldTouch: true,
                      })
                    }
                  >
                    {t('Load user agreement draft')}
                  </Button>
                </div>
                <FormControl>
                  <Textarea
                    rows={20}
                    className='text-sm leading-6'
                    placeholder={t(
                      'Provide Markdown, HTML, or an external URL for the user agreement'
                    )}
                    {...field}
                  />
                </FormControl>
                <FormDescription>
                  {t('Leave empty to keep this document unpublished.')}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='privacyPolicy'
            render={({ field }) => (
              <FormItem>
                <div className='flex flex-wrap items-center justify-between gap-3'>
                  <FormLabel>{t('Privacy Policy')}</FormLabel>
                  <Button
                    type='button'
                    variant='link'
                    size='sm'
                    className='h-auto px-0'
                    onClick={() =>
                      form.setValue('privacyPolicy', PRIVACY_POLICY_DRAFT, {
                        shouldDirty: true,
                        shouldTouch: true,
                      })
                    }
                  >
                    {t('Load privacy policy draft')}
                  </Button>
                </div>
                <FormControl>
                  <Textarea
                    rows={20}
                    className='text-sm leading-6'
                    placeholder={t(
                      'Provide Markdown, HTML, or an external URL for the privacy policy'
                    )}
                    {...field}
                  />
                </FormControl>
                <FormDescription>
                  {t('Leave empty to keep this document unpublished.')}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}

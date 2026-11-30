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
import { useMutation } from '@tanstack/react-query'
import { useId } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  getServerErrorStatus,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { ConsoleDialog, FormActions } from './console-ui'
import {
  projectMetadataSchema,
  type ProjectMetadata,
} from './lib/project-metadata'

export function ProjectEditDialog(props: {
  project: ProjectMetadata & { id: number }
  close: () => void
  onSaved: (metadata: ProjectMetadata) => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ProjectMetadata>({
    resolver: zodResolver(projectMetadataSchema),
    defaultValues: {
      name: props.project.name,
      description: props.project.description,
    },
  })
  const save = useMutation({
    mutationFn: async (metadata: ProjectMetadata) => {
      const { data } = await api.patch<{
        success: boolean
        data: ProjectMetadata
      }>(`/api/domestic/projects/${props.project.id}`, metadata, {
        skipErrorHandler: true,
      })
      return requireServerSuccess(data).data
    },
    onSuccess: (metadata) => {
      props.onSaved(metadata)
      props.close()
    },
    onError: (error) => {
      const message = getServerErrorMessage(error)
      if (getServerErrorStatus(error) === 409) {
        setError('name', { message }, { shouldFocus: true })
      } else {
        setError('root.save', { message })
      }
    },
    meta: { errorToast: false },
  })

  return (
    <ConsoleDialog
      open
      title={t('Edit project')}
      description={props.project.name}
      close={() => {
        if (!save.isPending) props.close()
      }}
    >
      <form
        noValidate
        onSubmit={handleSubmit((metadata) => {
          if (!save.isPending) save.mutate(metadata)
        })}
      >
        <FieldGroup>
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor={`${id}-name`}>
              {t('Project name', { defaultValue: '项目名称' })}
            </FieldLabel>
            <Input
              id={`${id}-name`}
              required
              readOnly={save.isPending}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? `${id}-name-error` : undefined}
              {...register('name')}
            />
            {errors.name?.message && (
              <FieldError id={`${id}-name-error`}>
                {t(errors.name.message)}
              </FieldError>
            )}
          </Field>
          <Field data-invalid={Boolean(errors.description)}>
            <FieldLabel htmlFor={`${id}-description`}>
              {t('Description')}
            </FieldLabel>
            <Textarea
              id={`${id}-description`}
              readOnly={save.isPending}
              aria-invalid={Boolean(errors.description)}
              aria-describedby={
                errors.description ? `${id}-description-error` : undefined
              }
              {...register('description')}
            />
            {errors.description?.message && (
              <FieldError id={`${id}-description-error`}>
                {t(errors.description.message)}
              </FieldError>
            )}
          </Field>
        </FieldGroup>
        {errors.root?.save?.message && (
          <FieldError>{errors.root.save.message}</FieldError>
        )}
        <FormActions
          close={props.close}
          pending={save.isPending}
          save={save.isPending ? t('Saving…') : t('Save changes')}
        />
      </form>
    </ConsoleDialog>
  )
}

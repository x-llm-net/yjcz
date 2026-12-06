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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { PasswordInput } from '@/components/password-input'
import {
  PasswordConfirmationStatus,
  PasswordStrength,
} from '@/components/password-strength'
import { Turnstile } from '@/components/turnstile'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { register, wechatLoginByCode } from '@/features/auth/api'
import { LegalConsent } from '@/features/auth/components/legal-consent'
import { OAuthProviders } from '@/features/auth/components/oauth-providers'
import { registerFormSchema } from '@/features/auth/constants'
import { useAuthRedirect } from '@/features/auth/hooks/use-auth-redirect'
import { useEmailVerification } from '@/features/auth/hooks/use-email-verification'
import { useTurnstile } from '@/features/auth/hooks/use-turnstile'
import {
  getAffiliateCode,
  saveAffiliateCode,
} from '@/features/auth/lib/storage'
import type { ApiResponse } from '@/features/auth/types'
import { useStatus } from '@/hooks/use-status'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'
import {
  createServerError,
  getServerErrorSources,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

const campaignErrorMessages = [
  'The campaign code is invalid or unavailable.',
  'This campaign has not started.',
  'This campaign has ended.',
  'This campaign is paused.',
] as const

function campaignErrorMessage(error: unknown) {
  const sources = getServerErrorSources(error)
  return campaignErrorMessages.find((key) =>
    sources.some((source) => source.message_key === key)
  )
}

export function SignUpForm({
  className,
  redirectTo,
  initialCampaignCode = '',
  initialPromotionCode = '',
  ...props
}: React.HTMLAttributes<HTMLFormElement> & {
  redirectTo?: string
  initialCampaignCode?: string
  initialPromotionCode?: string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [isLoading, setIsLoading] = useState(false)
  const [promotionCode, setPromotionCode] = useState(() =>
    /^[A-Za-z0-9]{4,20}$/.test(initialPromotionCode)
      ? initialPromotionCode.toUpperCase()
      : ''
  )
  const [verificationCode, setVerificationCode] = useState('')
  const [campaignCode, setCampaignCode] = useState(() =>
    /^[A-Za-z0-9]{4}$/.test(initialCampaignCode)
      ? initialCampaignCode.toUpperCase()
      : ''
  )
  const [campaignSubmissionError, setCampaignSubmissionError] = useState<{
    message: NonNullable<ReturnType<typeof campaignErrorMessage>>
    previewState:
      | { dataUpdateCount: number; errorUpdateCount: number }
      | undefined
  }>()
  const [expiredCampaignEndsAt, setExpiredCampaignEndsAt] = useState<number>()
  const [agreedToLegal, setAgreedToLegal] = useState(false)
  const [wechatCode, setWeChatCode] = useState('')
  const [isWeChatDialogOpen, setIsWeChatDialogOpen] = useState(false)
  const [isWeChatSubmitting, setIsWeChatSubmitting] = useState(false)
  const [turnstileWidgetKey, setTurnstileWidgetKey] = useState(0)
  const legalConsentErrorMessage = t('Please agree to the legal terms first')
  const validCampaignCode = /^[A-Z0-9]{4}$/.test(campaignCode)
  const campaignQueryKey = ['domestic-campaign-preview', campaignCode] as const
  const campaign = useQuery({
    queryKey: campaignQueryKey,
    enabled: validCampaignCode,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    meta: { errorToast: false },
    queryFn: async ({ signal }) => {
      const response = await api.post<
        ApiResponse<{ title: string; amount_fen: number; ends_at?: number }>
      >(
        '/api/domestic/campaigns/preview',
        { code: campaignCode },
        { signal, skipErrorHandler: true }
      )
      const preview = requireServerSuccess(response.data).data
      if (!preview) throw new Error('missing_campaign_preview')
      return preview
    },
  })
  const campaignEndsAt = campaign.data?.ends_at
  useEffect(() => {
    if (
      typeof campaignEndsAt !== 'number' ||
      !Number.isFinite(campaignEndsAt)
    ) {
      return
    }
    const deadline = campaignEndsAt * 1000
    let timer: number
    const checkExpiry = () => {
      const delay = deadline - Date.now()
      if (delay <= 0) {
        setExpiredCampaignEndsAt(campaignEndsAt)
      } else {
        timer = window.setTimeout(checkExpiry, Math.min(delay, 2 ** 31 - 1))
      }
    }
    checkExpiry()
    return () => window.clearTimeout(timer)
  }, [campaignEndsAt])
  const campaignExpired =
    campaignEndsAt !== undefined && campaignEndsAt === expiredCampaignEndsAt
  const previewState = queryClient.getQueryState(campaignQueryKey)
  const currentSubmissionError =
    campaignSubmissionError &&
    campaignSubmissionError.previewState?.dataUpdateCount ===
      previewState?.dataUpdateCount &&
    campaignSubmissionError.previewState?.errorUpdateCount ===
      previewState?.errorUpdateCount
      ? campaignSubmissionError.message
      : undefined
  const campaignMessage =
    (campaignExpired ? 'This campaign has ended.' : currentSubmissionError) ??
    campaignErrorMessage(campaign.error)

  const { status } = useStatus()
  const {
    isTurnstileEnabled,
    turnstileSiteKey,
    turnstileToken,
    setTurnstileToken,
    validateTurnstile,
  } = useTurnstile()
  const { redirectToLogin, handleLoginResult } = useAuthRedirect()
  const {
    isSending: isSendingCode,
    secondsLeft,
    isActive,
    sendCode,
  } = useEmailVerification({
    turnstileToken,
    validateTurnstile,
  })

  const form = useForm<z.infer<typeof registerFormSchema>>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: {
      username: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  })
  const passwordValue = useWatch({ control: form.control, name: 'password' })
  const confirmationValue = useWatch({
    control: form.control,
    name: 'confirmPassword',
  })

  const emailValue = form.watch('email')
  const emailVerificationRequired = !!status?.email_verification
  const hasUserAgreement = Boolean(status?.user_agreement_enabled)
  const hasPrivacyPolicy = Boolean(status?.privacy_policy_enabled)
  const requiresLegalConsent = hasUserAgreement || hasPrivacyPolicy
  const oauthRegisterEnabled =
    status?.oauth_register_enabled ??
    status?.data?.oauth_register_enabled ??
    true
  const hasWeChatLogin = Boolean(status?.wechat_login)
  const turnstileReady = !isTurnstileEnabled || Boolean(turnstileToken)

  const wechatQrCodeUrl = useMemo(() => {
    return (
      status?.wechat_qrcode ||
      status?.wechat_qr_code ||
      status?.wechat_qrcode_image_url ||
      status?.wechat_qr_code_image_url ||
      status?.wechat_account_qrcode_image_url ||
      status?.WeChatAccountQRCodeImageURL ||
      status?.data?.wechat_qrcode ||
      status?.data?.WeChatAccountQRCodeImageURL ||
      ''
    )
  }, [status])

  useEffect(() => {
    if (requiresLegalConsent) {
      setAgreedToLegal(false)
    } else {
      setAgreedToLegal(true)
    }
  }, [requiresLegalConsent])

  useEffect(() => {
    const aff = new URLSearchParams(window.location.search).get('aff')?.trim()
    if (aff) {
      saveAffiliateCode(aff)
    }
  }, [])

  function resetTurnstile() {
    if (!isTurnstileEnabled) return
    setTurnstileToken('')
    setTurnstileWidgetKey((current) => current + 1)
  }

  async function onSubmit(data: z.infer<typeof registerFormSchema>) {
    if (requiresLegalConsent && !agreedToLegal) {
      toast.error(legalConsentErrorMessage)
      return
    }

    // Validate email verification if required
    if (emailVerificationRequired) {
      if (!data.email) {
        toast.error(t('Please enter your email'))
        return
      }
      if (!verificationCode) {
        toast.error(t('Please enter the verification code'))
        return
      }
    }

    if (!validateTurnstile()) return

    setIsLoading(true)
    try {
      const res = await register({
        username: data.username,
        password: data.password,
        email: data.email || undefined,
        verification_code: verificationCode || undefined,
        aff_code: getAffiliateCode(),
        campaign_code: campaignCode || undefined,
        ...(promotionCode ? { promotion_code: promotionCode } : {}),
        turnstile: turnstileToken,
      })

      if (res?.success) {
        toast.success(t('Account created! Please sign in'))
        redirectToLogin(redirectTo)
      } else {
        const message = campaignErrorMessage(res)
        if (message) {
          // Discard any preview that started before the registration was rejected.
          await queryClient.cancelQueries({
            queryKey: campaignQueryKey,
            exact: true,
          })
          setCampaignSubmissionError({
            message,
            previewState: queryClient.getQueryState(campaignQueryKey),
          })
        } else {
          setCampaignSubmissionError(undefined)
          handleServerError(
            createServerError(res, t('Failed to create account'))
          )
        }
      }
    } catch (error) {
      handleServerError(
        AuthOperationError.from(error, t('Failed to create account'))
      )
    } finally {
      resetTurnstile()
      setIsLoading(false)
    }
  }

  async function handleSendVerificationCode() {
    await sendCode(emailValue || '')
    resetTurnstile()
  }

  const handleOpenWeChatDialog = () => {
    if (requiresLegalConsent && !agreedToLegal) {
      toast.error(legalConsentErrorMessage)
      return
    }

    setIsWeChatDialogOpen(true)
  }

  const handleWeChatDialogChange = (open: boolean) => {
    setIsWeChatDialogOpen(open)
    if (!open) {
      setWeChatCode('')
      setIsWeChatSubmitting(false)
    }
  }

  async function handleWeChatLogin() {
    if (!wechatCode.trim()) {
      toast.error(t('Please enter the verification code'))
      return
    }

    setIsWeChatSubmitting(true)
    try {
      const res = await wechatLoginByCode(wechatCode)
      if (res?.success) {
        handleWeChatDialogChange(false)
        if (await handleLoginResult(res.data, redirectTo)) {
          toast.success(t('Signed in via WeChat'))
        }
      } else {
        handleServerError(createServerError(res, t('Login failed')))
      }
    } catch (error: unknown) {
      handleServerError(
        new AuthOperationError(t('Login failed'), undefined, { cause: error })
      )
    } finally {
      setIsWeChatSubmitting(false)
    }
  }

  let verificationCodeAction: ReactNode = t('Send code')
  if (isActive) {
    verificationCodeAction = t('Resend ({{seconds}}s)', {
      seconds: secondsLeft,
    })
  } else if (isSendingCode) {
    verificationCodeAction = <Loader2 className='h-4 w-4 animate-spin' />
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={cn('grid gap-4', className)}
        {...props}
      >
        {/* Username Field */}
        <FormField
          control={form.control}
          name='username'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Username')}</FormLabel>
              <FormControl>
                <Input placeholder={t('Enter your username')} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {/* Password Field */}
        <FormField
          control={form.control}
          name='password'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Password')}</FormLabel>
              <FormControl describedBy='sign-up-password-strength'>
                <PasswordInput
                  placeholder={t('Enter password (8–128 characters)')}
                  autoComplete='new-password'
                  {...field}
                />
              </FormControl>
              <PasswordStrength
                id='sign-up-password-strength'
                value={passwordValue}
              />
              <FormMessage />
            </FormItem>
          )}
        />

        {/* Confirm Password Field */}
        <FormField
          control={form.control}
          name='confirmPassword'
          render={({ field, fieldState }) => (
            <FormItem>
              <FormLabel>{t('Confirm password')}</FormLabel>
              <FormControl describedBy='sign-up-password-confirmation-status'>
                <PasswordInput
                  placeholder={t('Confirm password')}
                  autoComplete='new-password'
                  {...field}
                />
              </FormControl>
              <PasswordConfirmationStatus
                id='sign-up-password-confirmation-status'
                password={passwordValue}
                confirmation={confirmationValue}
                hasFieldError={!!fieldState.error}
              />
              <FormMessage />
            </FormItem>
          )}
        />

        {/* Email Verification Section */}
        {emailVerificationRequired && (
          <>
            {/* Email Field */}
            <FormField
              control={form.control}
              name='email'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Email (required for verification)')}
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('name@example.com')}
                      type='email'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Verification Code Field */}
            <div className='flex items-end gap-2'>
              <div className='flex-1'>
                <Input
                  placeholder={t('Verification code')}
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value)}
                />
              </div>
              <Button
                variant='outline'
                type='button'
                disabled={
                  isLoading ||
                  isSendingCode ||
                  isActive ||
                  !emailValue ||
                  !turnstileReady
                }
                onClick={handleSendVerificationCode}
              >
                {verificationCodeAction}
              </Button>
            </div>
          </>
        )}

        <div className='grid gap-2'>
          <Label htmlFor='sign-up-promotion'>
            {t('Promotion code')} ({t('Optional')})
          </Label>
          <Input
            id='sign-up-promotion'
            value={promotionCode}
            maxLength={20}
            autoComplete='off'
            onChange={(event) =>
              setPromotionCode(
                event.target.value.replaceAll(/[^a-z0-9]/gi, '').toUpperCase()
              )
            }
          />
        </div>
        <div className='grid gap-2'>
          <Label htmlFor='sign-up-campaign'>
            {t('Campaign invitation code')} ({t('Optional')})
          </Label>
          <div className='flex items-center gap-2'>
            <Input
              id='sign-up-campaign'
              value={campaignCode}
              maxLength={4}
              pattern='[A-Z0-9]{4}'
              autoComplete='off'
              autoCapitalize='characters'
              spellCheck={false}
              disabled={isLoading}
              aria-invalid={campaignMessage ? true : undefined}
              aria-describedby='sign-up-campaign-preview'
              placeholder={t('Four letters or digits')}
              onChange={(event) => {
                setCampaignCode(event.target.value.toUpperCase())
                setCampaignSubmissionError(undefined)
              }}
            />
            {campaignCode && (
              <Button
                type='button'
                variant='outline'
                disabled={isLoading}
                onClick={() => {
                  setCampaignCode('')
                  setCampaignSubmissionError(undefined)
                }}
              >
                {t('Clear')}
              </Button>
            )}
          </div>
          <div
            id='sign-up-campaign-preview'
            aria-live='polite'
            className='text-muted-foreground text-sm'
          >
            {campaignCode &&
              !validCampaignCode &&
              t('Enter four letters or digits.')}
            {validCampaignCode &&
              campaign.isFetching &&
              !campaignMessage &&
              t('Loading…')}
            {validCampaignCode && campaignMessage && t(campaignMessage)}
            {validCampaignCode &&
              campaign.isError &&
              !campaignMessage &&
              t('Edit or clear the campaign code to continue.')}
            {validCampaignCode &&
              campaign.isSuccess &&
              !campaign.isFetching &&
              !campaignMessage &&
              t('{{name}} · ¥{{credit}} registration credit', {
                name: campaign.data.title,
                credit: (campaign.data.amount_fen / 100).toFixed(2),
                defaultValue: '{{name}} · 注册赠送 ¥{{credit}}',
              })}
          </div>
        </div>

        {/* Turnstile */}
        {isTurnstileEnabled && (
          <div className='mt-2'>
            <Turnstile
              key={turnstileWidgetKey}
              siteKey={turnstileSiteKey}
              onVerify={setTurnstileToken}
            />
          </div>
        )}

        <LegalConsent
          status={status}
          checked={agreedToLegal}
          onCheckedChange={setAgreedToLegal}
          className='mt-1'
        />

        {/* Submit Button */}
        <Button
          type='submit'
          className='mt-2 w-full justify-center gap-2'
          disabled={
            isLoading ||
            (requiresLegalConsent && !agreedToLegal) ||
            !turnstileReady
          }
        >
          {isLoading ? <Loader2 className='h-4 w-4 animate-spin' /> : null}
          {t('Create account')}
        </Button>

        {oauthRegisterEnabled && (
          <OAuthProviders
            status={status}
            redirectTo={redirectTo}
            disabled={isLoading || (requiresLegalConsent && !agreedToLegal)}
            onWeChatLogin={hasWeChatLogin ? handleOpenWeChatDialog : undefined}
            isWeChatLoading={isWeChatSubmitting}
            className='pt-2'
          />
        )}
      </form>

      {hasWeChatLogin && (
        <Dialog
          open={isWeChatDialogOpen}
          onOpenChange={handleWeChatDialogChange}
          title={t('WeChat sign in')}
          description={t(
            'Scan the QR code to follow the official account and reply with “验证码” to receive your verification code.'
          )}
          contentClassName='max-w-sm'
          headerClassName='text-left'
          contentHeight='auto'
          bodyClassName='space-y-4'
          footer={
            <>
              <Button
                type='button'
                variant='outline'
                onClick={() => handleWeChatDialogChange(false)}
                disabled={isWeChatSubmitting}
              >
                {t('Cancel')}
              </Button>
              <Button
                type='button'
                onClick={handleWeChatLogin}
                disabled={
                  isWeChatSubmitting ||
                  !wechatCode.trim() ||
                  (requiresLegalConsent && !agreedToLegal)
                }
                className='gap-2'
              >
                {isWeChatSubmitting ? (
                  <Loader2 className='h-4 w-4 animate-spin' />
                ) : null}
                {t('Confirm')}
              </Button>
            </>
          }
        >
          {wechatQrCodeUrl ? (
            <div className='flex justify-center'>
              <img
                src={wechatQrCodeUrl}
                alt={t('WeChat login QR code')}
                className='h-40 w-40 rounded-md border object-contain'
              />
            </div>
          ) : (
            <p className='text-muted-foreground text-sm'>
              {t('QR code is not configured. Please contact support.')}
            </p>
          )}
          <div className='grid gap-2'>
            <Label htmlFor='wechat-code'>{t('Verification code')}</Label>
            <Input
              id='wechat-code'
              placeholder={t('Enter the verification code')}
              value={wechatCode}
              onChange={(event) => setWeChatCode(event.target.value)}
              autoComplete='one-time-code'
            />
          </div>
        </Dialog>
      )}
    </Form>
  )
}

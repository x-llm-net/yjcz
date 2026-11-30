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
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'

import {
  domesticCampaignStatus,
  domesticPreviewPath,
  enterDomesticPreview,
  getDomesticCampaign,
  isDomesticLocalPreview,
} from './demo-access'

import './auth-page.css'

const previewCode = '123456'
const mobilePattern = /^1[3-9]\d{9}$/

export function DomesticAuthPage() {
  const { t } = useTranslation()
  if (isDomesticLocalPreview()) return <LocalAuthPreview />
  return (
    <main className='domestic-auth'>
      <section className='domestic-auth-card'>
        <header className='domestic-auth-heading'>
          <h1>{t('Sign in or register')}</h1>
        </header>
        <Button
          className='domestic-auth-submit'
          render={
            <a
              href={`/sign-in?redirect=${encodeURIComponent(domesticPreviewPath)}`}
            />
          }
        >
          {t('Sign In')}
        </Button>
        <footer className='domestic-auth-account'>
          <a href='/sign-up'>{t('Register')}</a>
        </footer>
      </section>
    </main>
  )
}

function LocalAuthPreview() {
  const { t } = useTranslation()
  const [phone, setPhone] = useState('')
  const [issuedPhone, setIssuedPhone] = useState('')
  const [code, setCode] = useState('')
  const [invite, setInvite] = useState('')
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')

  const campaign = invite.length === 4 ? getDomesticCampaign(invite) : undefined
  const status = campaign && domesticCampaignStatus(campaign)
  const validPhone = mobilePattern.test(phone)
  let campaignFeedback = ''
  if (invite.length === 4 || (invite && error)) {
    if (!/^[A-Z0-9]{4}$/.test(invite)) {
      campaignFeedback = t('Enter four letters or digits.', {
        defaultValue: '请输入四位英文字母或数字。',
      })
    } else if (!campaign) {
      campaignFeedback = t(
        'Campaign code not found. Edit or clear it to continue.',
        { defaultValue: '未找到该活动，可修改或清空邀请码后继续。' }
      )
    } else {
      switch (status) {
        case 'pending':
          campaignFeedback = t('This campaign has not started.', {
            defaultValue: '活动尚未开始，可清空邀请码后继续。',
          })
          break
        case 'paused':
          campaignFeedback = t('This campaign is paused.', {
            defaultValue: '活动已暂停，可清空邀请码后继续。',
          })
          break
        case 'expired':
          campaignFeedback = t('This campaign has ended.', {
            defaultValue: '活动已结束，可清空邀请码后继续。',
          })
          break
        case 'active':
          campaignFeedback = t('{{name}} · ¥{{credit}} preview credit', {
            defaultValue: '{{name}} · 注册获赠 ¥{{credit}} 体验额度',
            name: campaign.name,
            credit: campaign.credit.toFixed(2),
          })
      }
    }
  }

  function issueCode() {
    setError('')
    if (!validPhone) {
      setError(
        t('Enter a valid 11-digit mobile number.', {
          defaultValue: '请输入有效的 11 位手机号。',
        })
      )
      return
    }
    setIssuedPhone(phone)
    setCode('')
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!validPhone) {
      setError(
        t('Enter a valid 11-digit mobile number.', {
          defaultValue: '请输入有效的 11 位手机号。',
        })
      )
      return
    }
    if (issuedPhone !== phone || code !== previewCode) {
      setError(
        t('Get the demo code for this number and enter all six digits.', {
          defaultValue: '请先获取当前手机号的演示验证码，再输入六位数字。',
        })
      )
      return
    }
    if (invite && status !== 'active') {
      setError(
        t('Edit or clear the campaign code to continue.', {
          defaultValue: '请修改或清空活动邀请码后继续。',
        })
      )
      return
    }
    if (!consent) {
      setError(
        t('Please agree to the user agreement and privacy policy.', {
          defaultValue: '请先阅读并同意用户协议与隐私政策。',
        })
      )
      return
    }
    try {
      enterDomesticPreview(invite || undefined)
    } catch {
      setError(
        t(
          'Could not start this preview. Check the campaign code and browser storage.',
          { defaultValue: '未能进入演示，请检查活动码及浏览器存储设置后重试。' }
        )
      )
      return
    }
    window.location.assign(domesticPreviewPath)
  }

  return (
    <main className='domestic-auth' aria-labelledby='domestic-auth-title'>
      <section className='domestic-auth-card'>
        <header className='domestic-auth-heading'>
          <h1 id='domestic-auth-title'>
            {t('Sign in or register', { defaultValue: '登录 / 注册' })}
          </h1>
          <p>
            {t('Your first sign-in creates a preview account.', {
              defaultValue: '首次登录将自动创建体验账户。',
            })}
          </p>
        </header>
        <form onSubmit={submit} noValidate>
          <div className='domestic-auth-row'>
            <label htmlFor='domestic-phone'>
              {t('Mobile number', { defaultValue: '手机号' })}
            </label>
            <InputGroup className='domestic-auth-input'>
              <InputGroupAddon className='domestic-auth-prefix'>
                +86
              </InputGroupAddon>
              <InputGroupInput
                id='domestic-phone'
                type='tel'
                inputMode='tel'
                autoComplete='tel-national'
                maxLength={11}
                placeholder={t('Enter your mobile number', {
                  defaultValue: '请输入手机号',
                })}
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value)
                  setIssuedPhone('')
                  setCode('')
                  setError('')
                }}
              />
            </InputGroup>
          </div>
          <div className='domestic-auth-row'>
            <label htmlFor='domestic-verification'>
              {t('Verification code', { defaultValue: '验证码' })}
            </label>
            <InputGroup className='domestic-auth-input'>
              <InputGroupInput
                id='domestic-verification'
                type='text'
                inputMode='numeric'
                autoComplete='one-time-code'
                maxLength={6}
                placeholder={t('Enter the six-digit code', {
                  defaultValue: '请输入六位验证码',
                })}
                value={code}
                aria-describedby='domestic-code-note'
                onChange={(event) => {
                  setCode(event.target.value)
                  setError('')
                }}
              />
              <InputGroupAddon align='inline-end'>
                <InputGroupButton
                  onClick={issueCode}
                  type='button'
                  className='domestic-auth-send'
                >
                  {t('Get demo code', { defaultValue: '获取演示码' })}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <p
              id='domestic-code-note'
              className='domestic-auth-note'
              role='status'
            >
              {issuedPhone
                ? t('Your local demo code is {{code}}.', {
                    defaultValue: '本地演示验证码为 {{code}}。',
                    code: previewCode,
                  })
                : t('Local preview. The code appears here.', {
                    defaultValue:
                      '本地演示，验证码将显示在这里，无需接收短信。',
                  })}
            </p>
          </div>
          <div className='domestic-auth-row'>
            <label htmlFor='domestic-invite'>
              {t('Campaign invitation code', { defaultValue: '活动邀请码' })}
              <span>{t('Optional', { defaultValue: '选填' })}</span>
            </label>
            <Input
              id='domestic-invite'
              className='domestic-auth-input'
              type='text'
              autoComplete='off'
              spellCheck={false}
              maxLength={4}
              placeholder={t('Four letters or digits', {
                defaultValue: '四位英文字母或数字',
              })}
              value={invite}
              aria-describedby='domestic-invite-note'
              onChange={(event) => {
                setInvite(event.target.value.toUpperCase())
                setError('')
              }}
            />
            <p
              id='domestic-invite-note'
              className='domestic-auth-note'
              data-tone={status === 'active' ? 'success' : 'error'}
              role='status'
            >
              {campaignFeedback}
            </p>
          </div>
          <div className='domestic-auth-consent'>
            <Checkbox
              id='domestic-consent'
              aria-labelledby='domestic-consent-text'
              checked={consent}
              onCheckedChange={(value) => {
                setConsent(value)
                setError('')
              }}
            />
            <div id='domestic-consent-text'>
              <label htmlFor='domestic-consent'>
                {t('I have read and agree to the', {
                  defaultValue: '我已阅读并同意',
                })}{' '}
              </label>
              <a href='/user-agreement' target='_blank' rel='noreferrer'>
                {t('User Agreement', { defaultValue: '用户协议' })}
              </a>{' '}
              {t('and', { defaultValue: '和' })}{' '}
              <a href='/privacy-policy' target='_blank' rel='noreferrer'>
                {t('Privacy Policy', { defaultValue: '隐私政策' })}
              </a>
            </div>
          </div>
          {error && (
            <p className='domestic-auth-error' role='alert'>
              {error}
            </p>
          )}
          <Button type='submit' className='domestic-auth-submit'>
            {t('Enter preview', { defaultValue: '进入体验' })}
          </Button>
        </form>
        <footer className='domestic-auth-account'>
          <span>{t('Real account', { defaultValue: '正式账户' })}</span>
          <a
            href={`/sign-in?redirect=${encodeURIComponent(domesticPreviewPath)}`}
          >
            {t('Sign in', { defaultValue: '登录' })}
          </a>
          <span aria-hidden='true' className='domestic-auth-divider' />
          <a href='/sign-up'>{t('Register', { defaultValue: '注册' })}</a>
        </footer>
      </section>
    </main>
  )
}

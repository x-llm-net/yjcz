import {
  Wallet,
  Folder,
  KeyRound,
  Plus,
  Ticket,
  Gift,
  UserRound,
  Building2,
  ChevronRight,
  Info,
} from 'lucide-react'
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
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuthStore } from '@/stores/auth-store'

import {
  consoleBalance,
  loadConsole,
  money,
  timeLabel,
  type ConsoleContext,
  type ConsoleSection,
  type ConsoleStore,
} from './console-data'
import { Recharge, Accounting } from './console-finance'
import { Members, Projects, Keys } from './console-team'
import {
  ConsoleDialog,
  DataTable,
  FormActions,
  Metrics,
  PageTitle,
  Panel,
} from './console-ui'
import {
  getDomesticPreview,
  readDomesticCampaigns,
  writeDomesticCampaigns,
  domesticCampaignStatus,
  getDomesticCampaignAwards,
  type DomesticCampaign,
} from './demo-access'

import './console-pages.css'

function Identity({ db, update, notify }: ConsoleContext) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<{ company: string }>()
  const submit = handleSubmit((v) => {
    if (!v.company.trim()) {
      setError('company', {
        message: t('Enter a demo organization name.', {
          defaultValue: '请填写演示企业名称。',
        }),
      })
      return
    }
    update((d) => ({ ...d, entity: 'enterprise', company: v.company.trim() }))
    setOpen(false)
    notify(
      t('Enterprise upgrade is effective immediately.', {
        defaultValue: '企业升级已立即生效。',
      })
    )
  })
  return (
    <>
      <PageTitle
        title={t('Identity verification', { defaultValue: '实名认证' })}
        description={t('Manage account verification and ownership.', {
          defaultValue: '管理账户实名类型和认证状态。',
        })}
      />
      <div className='dc-identity'>
        <Panel>
          <span className='dc-icon'>
            <UserRound />
          </span>
          <h2>
            {t('Personal verification', { defaultValue: '个人实名认证' })}
          </h2>
          <p>
            {t('For individual developers using model APIs.', {
              defaultValue: '适用于个人开发者接入模型 API。',
            })}
          </p>
          <span className='dc-saved'>
            {t('Demo verified', { defaultValue: '模拟已认证' })}
          </span>
        </Panel>
        <Panel>
          <span className='dc-icon'>
            <Building2 />
          </span>
          <h2>
            {t('Enterprise verification', { defaultValue: '企业实名认证' })}
          </h2>
          <p>
            {db.company ||
              t('Upgrade to invite members and use corporate transfers.', {
                defaultValue: '升级后可邀请企业成员并使用对公转账。',
              })}
          </p>
          {db.entity === 'enterprise' ? (
            <span className='dc-saved'>
              {t('Demo verified', { defaultValue: '模拟已认证' })}
            </span>
          ) : (
            <Button className='dc-primary' onClick={() => setOpen(true)}>
              {t('Upgrade to enterprise', { defaultValue: '升级为企业账户' })}
            </Button>
          )}
        </Panel>
      </div>
      <ConsoleDialog
        open={open}
        close={() => setOpen(false)}
        title={t('Simulate enterprise verification', {
          defaultValue: '模拟企业认证',
        })}
        description={t(
          'The existing balance, projects, keys and bills transfer immediately upon approval.',
          {
            defaultValue:
              '模拟认证通过即生效，现有余额、项目、密钥和账单全部由企业承接。',
          }
        )}
      >
        <form onSubmit={submit}>
          <label>
            {t('Demo organization name', { defaultValue: '演示企业名称' })}
            <Input maxLength={64} {...register('company')} />
            {errors.company && <em>{errors.company.message}</em>}
          </label>
          <FormActions
            close={() => setOpen(false)}
            save={t('Simulate approval', { defaultValue: '模拟认证通过' })}
          />
        </form>
      </ConsoleDialog>
    </>
  )
}

function Campaigns({ notify }: { notify: (s: string) => void }) {
  const { t } = useTranslation()
  const [campaigns, setCampaigns] = useState(readDomesticCampaigns),
    [open, setOpen] = useState(false)
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<{
    name: string
    code: string
    credit: string
    start: string
    end: string
  }>()
  const awards = getDomesticCampaignAwards(),
    now = Date.now()
  const dt = (v: number) => new Date(v + 28800000).toISOString().slice(0, 16)
  const status = (c: DomesticCampaign) =>
    ({
      active: t('Active', { defaultValue: '进行中' }),
      pending: t('Upcoming', { defaultValue: '待开始' }),
      paused: t('Paused', { defaultValue: '已暂停' }),
      expired: t('Ended', { defaultValue: '已结束' }),
    })[domesticCampaignStatus(c)]
  const save = (list: DomesticCampaign[]) => {
    try {
      writeDomesticCampaigns(list)
      setCampaigns(list)
      return true
    } catch {
      notify(
        t('Browser storage is unavailable.', {
          defaultValue: '浏览器存储不可用。',
        })
      )
      return false
    }
  }
  const create = handleSubmit((v) => {
    const code = v.code.trim().toUpperCase(),
      startsAt = Date.parse(`${v.start}:00+08:00`),
      endsAt = Date.parse(`${v.end}:00+08:00`),
      credit = Number(v.credit)
    if (!v.name.trim()) {
      setError('name', {
        message: t('Enter an activity name.', {
          defaultValue: '请填写活动名称。',
        }),
      })
      return
    }
    if (
      !/^[A-Z0-9]{4}$/.test(code) ||
      readDomesticCampaigns().some((c) => c.code === code)
    ) {
      setError('code', {
        message: t('Use a unique four-character alphanumeric code.', {
          defaultValue: '请填写唯一的四位字母数字码。',
        }),
      })
      return
    }
    if (
      !Number.isFinite(startsAt) ||
      !Number.isFinite(endsAt) ||
      startsAt >= endsAt
    ) {
      setError('end', {
        message: t('End time must be after start time.', {
          defaultValue: '结束时间须晚于开始时间。',
        }),
      })
      return
    }
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(v.credit) || credit <= 0) {
      setError('credit', {
        message: t('Enter a positive amount with up to two decimals.', {
          defaultValue: '请输入大于零的金额，最多两位小数。',
        }),
      })
      return
    }
    if (
      save([
        { name: v.name.trim(), code, startsAt, endsAt, credit, paused: false },
        ...readDomesticCampaigns(),
      ])
    ) {
      setOpen(false)
      notify(t('Activity created.', { defaultValue: '活动已创建。' }))
    }
  })
  return (
    <>
      <PageTitle
        title={t('Registration activities', { defaultValue: '注册活动' })}
        description={t(
          'Configure public signup codes and track issued credit.',
          { defaultValue: '配置注册邀请码，核对每笔活动赠额。' }
        )}
      >
        <Button
          className='dc-primary'
          onClick={() => {
            reset({
              name: '',
              code: '',
              credit: '',
              start: dt(now),
              end: dt(now + 7 * 86400000),
            })
            setOpen(true)
          }}
        >
          <Plus />
          {t('Create activity', { defaultValue: '新建活动' })}
        </Button>
      </PageTitle>
      <Metrics
        items={[
          {
            label: t('Active activities', { defaultValue: '进行中活动' }),
            value: String(
              campaigns.filter((c) => domesticCampaignStatus(c) === 'active')
                .length
            ),
            icon: <Ticket />,
          },
          {
            label: t('Awards issued', { defaultValue: '已发放笔数' }),
            value: String(awards.length),
            icon: <Gift />,
          },
          {
            label: t('Total awarded', { defaultValue: '已发放金额' }),
            value: money(
              Math.round(awards.reduce((s, a) => s + a.credit, 0) * 100)
            ),
            icon: <Wallet />,
          },
        ]}
      />
      <DataTable
        headers={[
          t('Activity', { defaultValue: '活动' }),
          t('Code', { defaultValue: '邀请码' }),
          t('Award per account', { defaultValue: '每户赠额' }),
          t('Period (Beijing time)', { defaultValue: '起止时间（北京时间）' }),
          t('Status', { defaultValue: '状态' }),
          t('Actions', { defaultValue: '操作' }),
        ]}
        rows={campaigns.map((c) => ({
          id: c.code,
          cells: [
            c.name,
            <code key='column-331'>{c.code}</code>,
            money(Math.round(c.credit * 100)),
            <span key='column-333' className='dc-period'>
              {dt(c.startsAt).replace('T', ' ')}
              <br />
              {dt(c.endsAt).replace('T', ' ')}
            </span>,
            status(c),
            domesticCampaignStatus(c) === 'expired' ? (
              '—'
            ) : (
              <button
                type='button'
                key='column-342'
                className='dc-link'
                onClick={() =>
                  save(
                    readDomesticCampaigns().map((r) =>
                      r.code === c.code ? { ...r, paused: !r.paused } : r
                    )
                  )
                }
              >
                {c.paused
                  ? t('Resume', { defaultValue: '恢复' })
                  : t('Pause', { defaultValue: '暂停' })}
              </button>
            ),
          ],
        }))}
        empty={t('No activities', { defaultValue: '暂无活动' })}
      />
      <h2>{t('Award ledger', { defaultValue: '赠送流水' })}</h2>
      <DataTable
        headers={[
          t('Date', { defaultValue: '日期' }),
          t('Code', { defaultValue: '邀请码' }),
          t('Amount', { defaultValue: '金额' }),
        ]}
        rows={awards.map((a, i) => ({
          id: String(a.issuedAt) + i,
          cells: [
            timeLabel(a.issuedAt),
            a.code,
            money(Math.round(a.credit * 100)),
          ],
        }))}
        empty={t('No awards issued yet', { defaultValue: '暂无赠送流水' })}
      />
      <ConsoleDialog
        open={open}
        close={() => setOpen(false)}
        title={t('Create activity', { defaultValue: '新建活动' })}
      >
        <form onSubmit={create}>
          {(
            [
              {
                k: 'name',
                label: t('Activity name', { defaultValue: '活动名称' }),
                type: 'text',
              },
              {
                k: 'code',
                label: t('Public invitation code', {
                  defaultValue: '公共邀请码',
                }),
                type: 'text',
              },
              {
                k: 'credit',
                label: t('Award per account (CNY)', {
                  defaultValue: '每户赠额（元）',
                }),
                type: 'text',
              },
              {
                k: 'start',
                label: t('Starts at (Beijing time)', {
                  defaultValue: '开始时间（北京时间）',
                }),
                type: 'datetime-local',
              },
              {
                k: 'end',
                label: t('Ends at (Beijing time)', {
                  defaultValue: '结束时间（北京时间）',
                }),
                type: 'datetime-local',
              },
            ] as const
          ).map((f) => (
            <label key={f.k}>
              {f.label}
              <Input
                type={f.type}
                maxLength={f.k === 'code' ? 4 : undefined}
                {...register(f.k)}
              />
              {errors[f.k] && <em>{errors[f.k]?.message}</em>}
            </label>
          ))}
          <FormActions
            close={() => setOpen(false)}
            save={t('Create', { defaultValue: '创建' })}
          />
        </form>
      </ConsoleDialog>
    </>
  )
}

export function DomesticConsolePages({ section }: { section: ConsoleSection }) {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const preview = getDomesticPreview()
  const storageKey = `domestic.console.preview.v1.${preview ? 'demo' : user?.id || 'guest'}`
  return (
    <ConsoleAccount
      key={storageKey}
      section={section}
      storageKey={storageKey}
      credit={preview?.credit || 0}
      owner={
        preview
          ? t('Demo account', { defaultValue: '体验账户' })
          : user?.display_name ||
            user?.username ||
            t('Demo account', { defaultValue: '体验账户' })
      }
    />
  )
}
function ConsoleAccount({
  section,
  storageKey,
  credit,
  owner,
}: {
  section: ConsoleSection
  storageKey: string
  credit: number
  owner: string
}) {
  const { t } = useTranslation()
  const [db, setDb] = useState(() => loadConsole(storageKey)),
    [notice, setNotice] = useState('')
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === storageKey) setDb(loadConsole(storageKey))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storageKey])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])
  const update = (fn: (old: ConsoleStore) => ConsoleStore) => {
    try {
      const raw = localStorage.getItem(storageKey)
      const next = fn(raw ? loadConsole(storageKey) : db)
      localStorage.setItem(storageKey, JSON.stringify(next))
      setDb(next)
    } catch {
      setNotice(
        t('Browser storage is unavailable.', {
          defaultValue: '浏览器存储不可用。',
        })
      )
    }
  }
  const ctx = { db, update, notify: setNotice, credit, owner }
  const titles = {
    overview: t('Account overview', { defaultValue: '账户概览' }),
    identity: t('Identity verification', { defaultValue: '实名认证' }),
    members: t('Members', { defaultValue: '成员' }),
    projects: t('Projects', { defaultValue: '项目' }),
    keys: t('API keys', { defaultValue: 'API 密钥' }),
    usage: t('Usage analytics', { defaultValue: '用量分析' }),
    bills: t('Bills', { defaultValue: '账单' }),
    recharge: t('Account recharge', { defaultValue: '账户充值' }),
    activity: t('Registration activities', { defaultValue: '注册活动' }),
  }
  let content
  switch (section) {
    case 'members':
      content = <Members {...ctx} />
      break
    case 'projects':
      content = <Projects {...ctx} />
      break
    case 'keys':
      content = <Keys {...ctx} />
      break
    case 'identity':
      content = <Identity {...ctx} />
      break
    case 'activity':
      content = <Campaigns notify={setNotice} />
      break
    case 'recharge':
      content = <Recharge {...ctx} />
      break
    case 'usage':
    case 'bills':
      content = <Accounting key={section} {...ctx} mode={section} />
      break
    default:
      content = (
        <>
          <PageTitle
            title={titles.overview}
            description={t(
              'View your account, balance and project resources.',
              { defaultValue: '查看账户主体、可用余额和项目资源。' }
            )}
          />
          <Metrics
            items={[
              {
                label: t('Available balance', { defaultValue: '可用余额' }),
                value: money(consoleBalance(db, credit)),
                icon: <Wallet />,
              },
              {
                label: t('Projects', { defaultValue: '项目' }),
                value: String(db.projects.length),
                icon: <Folder />,
              },
              {
                label: t('API keys', { defaultValue: 'API 密钥' }),
                value: String(db.keys.length),
                icon: <KeyRound />,
              },
            ]}
          />
          <Panel>
            <h2>{t('Account information', { defaultValue: '账户信息' })}</h2>
            <dl className='dc-kv'>
              <dt>{t('Account name', { defaultValue: '账户名称' })}</dt>
              <dd>{db.company || owner}</dd>
              <dt>{t('Account type', { defaultValue: '账户类型' })}</dt>
              <dd>
                {db.entity === 'enterprise'
                  ? t('Enterprise', { defaultValue: '企业' })
                  : t('Individual', { defaultValue: '个人' })}
              </dd>
              <dt>{t('Registration credit', { defaultValue: '注册赠额' })}</dt>
              <dd>{money(credit * 100)}</dd>
            </dl>
          </Panel>
          <div className='dc-shortcuts'>
            {(['projects', 'keys', 'usage', 'bills'] as const).map((id) => (
              <a key={id} href={`/portal/account/${id}`}>
                {titles[id]}
                <ChevronRight size={15} />
              </a>
            ))}
          </div>
        </>
      )
  }
  return (
    <div className='dc'>
      <div className='dc-breadcrumb'>
        {t('Account management', { defaultValue: '账户管理' })}
        <ChevronRight size={14} />
        <b>{titles[section]}</b>
      </div>
      <p className='dc-demo'>
        <Info size={13} />
        {t(
          'Console preview · actions and balances are stored in this browser.',
          { defaultValue: '控制台演示 · 操作与测试余额保存在当前浏览器。' }
        )}
      </p>
      {content}
      {notice && (
        <p className='dc-notice' role='status'>
          {notice}
        </p>
      )}
    </div>
  )
}

import {
  Wallet,
  Ticket,
  Receipt,
  Activity,
  Database,
  Download,
  Coins,
  FlaskConical,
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
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

import {
  consoleBalance,
  defaultProjectId,
  downloadTable,
  money,
  monthLabel,
  timeLabel,
  uid,
  type ConsoleContext,
} from './console-data'
import {
  ConsoleDialog,
  DataTable,
  FormActions,
  Metrics,
  PageTitle,
  Panel,
  Tabs,
} from './console-ui'

export function Recharge({ db, update, notify, credit }: ConsoleContext) {
  const { t } = useTranslation()
  const [method, setMethod] = useState('online'),
    [amount, setAmount] = useState('10'),
    [confirm, setConfirm] = useState(false)
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<{ amount: string }>()
  const submit = handleSubmit((v) => {
    const raw = v.amount.trim(),
      cents = Math.round(Number(raw) * 100)
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(raw) || cents <= 0) {
      setError('amount', {
        message: t('Enter a positive amount with up to two decimals.', {
          defaultValue: '请输入大于零的金额，最多两位小数。',
        }),
      })
      return
    }
    const online = method === 'online'
    update((d) => ({
      ...d,
      deposits: [
        {
          id: uid(),
          at: Date.now(),
          cents,
          method: online ? 'online' : 'wire',
          settled: online,
        },
        ...d.deposits,
      ],
    }))
    setConfirm(false)
    notify(
      online
        ? t('Test funds credited.', { defaultValue: '模拟充值已到账。' })
        : t('Transfer request recorded.', {
            defaultValue: '模拟对公订单已提交，等待核销。',
          })
    )
  })
  return (
    <>
      <PageTitle
        title={t('Account recharge', { defaultValue: '账户充值' })}
        description={t('Manage your balance and recharge records.', {
          defaultValue: '查看账户余额、充值方式及充值记录。',
        })}
      />
      <Metrics
        items={[
          {
            label: t('Available balance', { defaultValue: '可用余额' }),
            value: money(consoleBalance(db, credit)),
            icon: <Wallet />,
          },
          {
            label: t('Registration credit', { defaultValue: '注册赠额' }),
            value: money(Math.round(credit * 100)),
            icon: <Ticket />,
          },
          {
            label: t('Total recharged', { defaultValue: '充值总额' }),
            value: money(
              db.deposits.reduce((s, v) => s + (v.settled ? v.cents : 0), 0)
            ),
            icon: <Coins />,
          },
        ]}
      />
      <Panel>
        <Tabs
          active={method}
          onChange={setMethod}
          items={[
            {
              id: 'online',
              label: t('Online recharge', { defaultValue: '在线充值' }),
            },
            {
              id: 'wire',
              label: t('Corporate transfer', { defaultValue: '对公转账' }),
            },
          ]}
        />
        {method === 'wire' && db.entity !== 'enterprise' ? (
          <div className='dc-callout'>
            {t('Enterprise verification is required for bank transfers.', {
              defaultValue: '企业实名认证后可使用对公转账。',
            })}{' '}
            <a href='/portal/account/identity'>
              {t('Go to verification', { defaultValue: '前往实名认证' })}
            </a>
          </div>
        ) : (
          <div className='dc-recharge'>
            <b>{t('Recharge amount', { defaultValue: '充值金额' })}</b>
            <div className='dc-presets'>
              {[10, 30, 50, 100, 200, 500].map((n) => (
                <button
                  type='button'
                  key={n}
                  className={amount === String(n) ? 'is-selected' : ''}
                  onClick={() => setAmount(String(n))}
                >
                  {money(n * 100).replace('.00', '')}
                </button>
              ))}
            </div>
            <label>
              {t('Custom amount (CNY)', { defaultValue: '自定义金额（元）' })}
              <Input
                inputMode='decimal'
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <Button
              className='dc-primary'
              onClick={() => {
                reset({ amount })
                setConfirm(true)
              }}
            >
              {method === 'online'
                ? t('Simulate payment', { defaultValue: '模拟支付' })
                : t('Create transfer order', { defaultValue: '建立对公订单' })}
            </Button>
          </div>
        )}
      </Panel>
      <h2>{t('Recharge history', { defaultValue: '充值记录' })}</h2>
      <DataTable
        headers={[
          t('Order', { defaultValue: '订单' }),
          t('Method', { defaultValue: '方式' }),
          t('Amount', { defaultValue: '金额' }),
          t('Status', { defaultValue: '状态' }),
          t('Date', { defaultValue: '日期' }),
          t('Actions', { defaultValue: '操作' }),
        ]}
        rows={db.deposits.map((r) => ({
          id: r.id,
          cells: [
            r.id.slice(0, 8),
            r.method === 'wire'
              ? t('Corporate transfer', { defaultValue: '对公转账' })
              : t('Online recharge', { defaultValue: '在线充值' }),
            money(r.cents),
            r.settled
              ? t('Credited', { defaultValue: '已到账' })
              : t('Pending reconciliation', { defaultValue: '待核销' }),
            timeLabel(r.at),
            r.settled ? (
              '—'
            ) : (
              <button
                type='button'
                key='column-215'
                className='dc-link'
                onClick={() =>
                  update((d) => ({
                    ...d,
                    deposits: d.deposits.map((x) =>
                      x.id === r.id ? { ...x, settled: true } : x
                    ),
                  }))
                }
              >
                {t('Simulate reconciliation', { defaultValue: '模拟核销' })}
              </button>
            ),
          ],
        }))}
        empty={t('No recharge records', { defaultValue: '暂无充值记录' })}
      />
      <ConsoleDialog
        open={confirm}
        close={() => setConfirm(false)}
        title={t('Confirm demo order', { defaultValue: '确认模拟订单' })}
        description={t('This preview uses test funds.', {
          defaultValue: '此体验使用本地测试余额。',
        })}
      >
        <form onSubmit={submit}>
          <label>
            {t('Amount (CNY)', { defaultValue: '金额（元）' })}
            <Input inputMode='decimal' {...register('amount')} />
            {errors.amount && <em>{errors.amount.message}</em>}
          </label>
          <FormActions
            close={() => setConfirm(false)}
            save={t('Confirm', { defaultValue: '确认' })}
          />
        </form>
      </ConsoleDialog>
    </>
  )
}

export function Accounting({
  db,
  update,
  notify,
  credit,
  mode,
}: ConsoleContext & { mode: 'usage' | 'bills' }) {
  const { t } = useTranslation()
  const [project, setProject] = useState('all'),
    [keyId, setKeyId] = useState('all'),
    [month, setMonth] = useState('all'),
    [open, setOpen] = useState(false),
    [chosen, setChosen] = useState('')
  const usage = mode === 'usage',
    months = [...new Set(db.usage.map((v) => monthLabel(v.at)))]
      .sort()
      .reverse()
  const rows = db.usage.filter(
    (r) =>
      (project === 'all' || r.project === project) &&
      (keyId === 'all' || r.key === keyId) &&
      (month === 'all' || monthLabel(r.at) === month)
  )
  const total = rows.reduce((s, r) => s + r.cents, 0),
    tokens = rows.reduce((s, r) => s + r.input + r.output, 0)
  const model = 'DeepSeek V4 Flash'
  const projectName = (id: string) =>
    id === defaultProjectId
      ? t('Default project', { defaultValue: '默认项目' })
      : db.projects.find((x) => x.id === id)?.name || '—'
  const exportDetail = () =>
    downloadTable('usage.csv', [
      [
        t('Date', { defaultValue: '日期' }),
        t('Project', { defaultValue: '项目' }),
        t('Model', { defaultValue: '模型' }),
        t('Input tokens', { defaultValue: '输入 Token' }),
        t('Output tokens', { defaultValue: '输出 Token' }),
        t('Amount', { defaultValue: '金额' }),
      ],
      ...rows.map((r) => [
        timeLabel(r.at),
        projectName(r.project),
        r.model,
        String(r.input),
        String(r.output),
        money(r.cents),
      ]),
    ])
  const metrics = usage
    ? [
        {
          label: t('Total cost', { defaultValue: '总费用' }),
          value: money(total),
          icon: <Wallet />,
        },
        {
          label: t('Requests', { defaultValue: '请求次数' }),
          value: String(rows.length),
          icon: <Activity />,
        },
        {
          label: t('Total tokens', { defaultValue: '总 Token' }),
          value: tokens.toLocaleString(),
          icon: <Database />,
        },
        {
          label: t('Cache hit rate', { defaultValue: '缓存命中率' }),
          value: rows.length ? '0%' : '—',
          icon: <Activity />,
        },
      ]
    : [
        {
          label: t('Total billed usage', { defaultValue: '累计计费金额' }),
          value: money(total),
          icon: <Receipt />,
        },
        {
          label: t('Voucher deductions', {
            defaultValue: '累计代金券抵扣金额',
          }),
          value: money(0),
          icon: <Ticket />,
        },
        {
          label: t('Total statement amount', { defaultValue: '累计账单金额' }),
          value: money(total),
          icon: <Wallet />,
        },
      ]
  const active = db.keys.filter((k) => k.active)
  const call = () => {
    const k = active.find((v) => v.id === chosen)
    if (!k) return
    if (consoleBalance(db, credit) < 10) {
      notify(
        t('Test balance is insufficient. Recharge the demo wallet first.', {
          defaultValue: '测试余额不足，请先模拟充值。',
        })
      )
      return
    }
    update((d) => {
      if (
        consoleBalance(d, credit) < 10 ||
        !d.keys.some((v) => v.id === k.id && v.active)
      ) {
        return d
      }
      return {
        ...d,
        usage: [
          {
            id: uid(),
            at: Date.now(),
            cents: 10,
            key: k.id,
            project: k.project,
            input: 1000,
            output: 100,
            model,
          },
          ...d.usage,
        ],
      }
    })
    setOpen(false)
    notify(t('Simulated call recorded.', { defaultValue: '模拟调用已入账。' }))
  }
  return (
    <>
      <PageTitle
        title={
          usage
            ? t('Usage analytics', { defaultValue: '用量分析' })
            : t('Bills', { defaultValue: '账单' })
        }
        description={
          usage
            ? t('Analyze request volume, tokens and costs across projects.', {
                defaultValue: '按项目查看请求次数、Token 用量和费用。',
              })
            : t('View monthly statements and reconcile detailed usage.', {
                defaultValue: '查看月度账单并核对消费明细。',
              })
        }
      >
        {usage && (
          <Button
            variant='outline'
            onClick={() => {
              setChosen(active[0]?.id || '')
              setOpen(true)
            }}
          >
            <FlaskConical />
            {t('Simulate a call', { defaultValue: '模拟调用' })}
          </Button>
        )}
      </PageTitle>
      <Metrics items={metrics} />
      {usage && (
        <Panel>
          <h2>{t('Request trend', { defaultValue: '请求趋势' })}</h2>
          <div
            className='dc-trend'
            role='list'
            aria-label={t('Last seven days', { defaultValue: '最近七天' })}
          >
            {Array.from({ length: 7 }, (_, offset) => {
              const day = timeLabel(Date.now() - (6 - offset) * 86400000)
              const count = rows.filter((r) => timeLabel(r.at) === day).length
              return { day, count }
            }).map((item, _, days) => (
              <div key={item.day} role='listitem'>
                <strong>{item.count}</strong>
                <meter
                  aria-label={item.day}
                  value={item.count}
                  max={Math.max(1, ...days.map((d) => d.count))}
                />
                <span>{item.day.slice(-5)}</span>
              </div>
            ))}
          </div>
        </Panel>
      )}
      {!usage && (
        <>
          <h2>{t('Monthly statements', { defaultValue: '月度账单' })}</h2>
          <DataTable
            headers={[
              t('Billing month', { defaultValue: '账单月份' }),
              t('Amount', { defaultValue: '金额' }),
              t('Status', { defaultValue: '状态' }),
              t('Actions', { defaultValue: '操作' }),
            ]}
            rows={months.map((m) => ({
              id: m,
              cells: [
                m,
                money(
                  db.usage
                    .filter((r) => monthLabel(r.at) === m)
                    .reduce((s, r) => s + r.cents, 0)
                ),
                m === monthLabel(Date.now())
                  ? t('Open statement', { defaultValue: '未出账' })
                  : t('Issued', { defaultValue: '已出账' }),
                <button
                  type='button'
                  key='column-435'
                  className='dc-link'
                  onClick={() => setMonth(m)}
                >
                  {t('View details', { defaultValue: '查看明细' })}
                </button>,
              ],
            }))}
            empty={t('No monthly statements', { defaultValue: '暂无月度账单' })}
          />
        </>
      )}
      <h2>
        {usage
          ? t('Request details', { defaultValue: '调用明细' })
          : t('Consumption details', { defaultValue: '消费明细' })}
      </h2>
      <DataTable
        toolbar={
          <>
            <select
              aria-label={t('Billing month', { defaultValue: '账单月份' })}
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            >
              <option value='all'>
                {t('All months', { defaultValue: '全部月份' })}
              </option>
              {months.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <select
              aria-label={t('Project', { defaultValue: '项目' })}
              value={project}
              onChange={(e) => {
                setProject(e.target.value)
                setKeyId('all')
              }}
            >
              <option value='all'>
                {t('All projects', { defaultValue: '全部项目' })}
              </option>
              {db.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectName(p.id)}
                </option>
              ))}
            </select>
            <select
              aria-label={t('API key', { defaultValue: 'API 密钥' })}
              value={keyId}
              onChange={(e) => setKeyId(e.target.value)}
            >
              <option value='all'>
                {t('All keys', { defaultValue: '全部密钥' })}
              </option>
              {db.keys
                .filter((k) => project === 'all' || k.project === project)
                .map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
            </select>
            <Button
              className='dc-push'
              variant='outline'
              onClick={exportDetail}
            >
              <Download />
              {t('Export', { defaultValue: '导出' })}
            </Button>
          </>
        }
        headers={[
          t('Date', { defaultValue: '日期' }),
          t('Project', { defaultValue: '项目' }),
          t('API key', { defaultValue: 'API 密钥' }),
          t('Model', { defaultValue: '模型' }),
          t('Input / output', { defaultValue: '输入 / 输出' }),
          t('Amount', { defaultValue: '金额' }),
        ]}
        rows={rows.map((r) => ({
          id: r.id,
          cells: [
            timeLabel(r.at),
            projectName(r.project),
            db.keys.find((k) => k.id === r.key)?.name || '—',
            r.model,
            `${r.input} / ${r.output}`,
            money(r.cents),
          ],
        }))}
        empty={t('No usage for these filters', {
          defaultValue: '当前筛选下暂无消费记录',
        })}
      />
      <ConsoleDialog
        open={open}
        close={() => setOpen(false)}
        title={t('Simulate a call', { defaultValue: '模拟调用' })}
        description={t(
          'Uses 1,000 input tokens and 100 output tokens for a fixed test charge of ¥0.10.',
          {
            defaultValue:
              '模拟产生 1,000 个输入 Token 和 100 个输出 Token，测试扣费固定为 ¥0.10。',
          }
        )}
      >
        {active.length ? (
          <>
            <select
              value={chosen}
              onChange={(e) => setChosen(e.target.value)}
              aria-label={t('API key', { defaultValue: 'API 密钥' })}
            >
              {active.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
            <Button className='dc-primary' onClick={call}>
              {t('Run demo call', { defaultValue: '执行模拟调用' })}
            </Button>
          </>
        ) : (
          <a className='dc-link' href='/portal/account/keys'>
            {t('Create an API key first', { defaultValue: '先创建 API 密钥' })}
          </a>
        )}
      </ConsoleDialog>
    </>
  )
}

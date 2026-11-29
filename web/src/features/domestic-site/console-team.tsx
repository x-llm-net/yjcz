import {
  Folder,
  KeyRound,
  Plus,
  UserRound,
  Users,
  ArrowUpDown,
  RefreshCw,
  Filter,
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
import { Textarea } from '@/components/ui/textarea'

import {
  defaultProjectId,
  timeLabel,
  uid,
  type ConsoleContext,
  type ConsoleMember,
} from './console-data'
import {
  ConsoleDialog,
  DataTable,
  FormActions,
  PageTitle,
  SearchBox,
  Tabs,
} from './console-ui'

export function Members({ db, update, notify, owner }: ConsoleContext) {
  const { t } = useTranslation()
  const [tab, setTab] = useState('members'),
    [filter, setFilter] = useState(''),
    [role, setRole] = useState('all'),
    [open, setOpen] = useState(false),
    [reverse, setReverse] = useState(false)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
    reset,
  } = useForm<{ phones: string; role: 'admin' | 'member' }>({
    defaultValues: { phones: '', role: 'member' },
  })
  const roleText = (r: ConsoleMember['role']) =>
    ({
      owner: t('Owner', { defaultValue: '所有者' }),
      admin: t('Administrator', { defaultValue: '管理员' }),
      member: t('Member', { defaultValue: '成员' }),
    })[r]
  const rows = db.members
    .filter(
      (m) =>
        m.pending === (tab === 'pending') &&
        (role === 'all' || m.role === role) &&
        (m.phone + (m.alias || owner))
          .toLowerCase()
          .includes(filter.trim().toLowerCase())
    )
    .sort((a, b) => (reverse ? a.at - b.at : b.at - a.at))
  const invite = handleSubmit((v) => {
    const phones = [...new Set(v.phones.split(/[\n,，\s]+/).filter(Boolean))]
    if (!phones.length || phones.some((x) => !/^1\d{10}$/.test(x))) {
      setError('phones', {
        message: t('Enter one 11-digit mobile number per line.', {
          defaultValue: '每行填写一个 11 位模拟手机号。',
        }),
      })
      return
    }
    const additions = phones.map((s) => ({
      id: uid(),
      phone: `+86 ${s.slice(0, 3)}****${s.slice(-4)}`,
      alias: '',
      role: v.role,
      pending: true,
      at: Date.now(),
    }))
    if (additions.some((x) => db.members.some((m) => m.phone === x.phone))) {
      setError('phones', {
        message: t('A matching invitation or member already exists.', {
          defaultValue: '已有相同脱敏号码的邀请或成员。',
        }),
      })
      return
    }
    update((d) => ({ ...d, members: [...d.members, ...additions] }))
    setTab('pending')
    setOpen(false)
    notify(t('Demo invitations created.', { defaultValue: '已创建演示邀请。' }))
  })
  return (
    <>
      <PageTitle
        title={t('Members', { defaultValue: '成员' })}
        description={t(
          'Invite members by mobile number and assign account roles.',
          { defaultValue: '通过手机号邀请成员，统一分配账户级角色。' }
        )}
      >
        <Button
          className='dc-primary'
          onClick={() => {
            reset()
            setOpen(true)
          }}
        >
          <Plus />
          {t('Invite members', { defaultValue: '邀请成员' })}
        </Button>
      </PageTitle>
      <Tabs
        active={tab}
        onChange={setTab}
        items={[
          {
            id: 'members',
            label: t('All members ({{total}})', {
              defaultValue: '全部成员（{{total}}）',
              total: db.members.filter((m) => !m.pending).length,
            }),
          },
          {
            id: 'pending',
            label: t('Pending invitations ({{total}})', {
              defaultValue: '邀请中（{{total}}）',
              total: db.members.filter((m) => m.pending).length,
            }),
          },
        ]}
      />
      <DataTable
        headers={[
          t('Member', { defaultValue: '成员' }),
          t('Mobile number', { defaultValue: '手机号' }),
          t('Role', { defaultValue: '角色' }),
          t('Joined at', { defaultValue: '加入时间' }),
          t('Actions', { defaultValue: '操作' }),
        ]}
        toolbar={
          <>
            <SearchBox
              value={filter}
              onChange={setFilter}
              placeholder={t('Search by name or mobile number', {
                defaultValue: '搜索姓名或手机号',
              })}
            />
            <label className='dc-select'>
              <Filter size={15} />
              <select
                aria-label={t('Role', { defaultValue: '角色' })}
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                <option value='all'>
                  {t('Role', { defaultValue: '角色' })}
                </option>
                {(['owner', 'admin', 'member'] as const).map((v) => (
                  <option key={v} value={v}>
                    {roleText(v)}
                  </option>
                ))}
              </select>
            </label>
            <span className='dc-push'>
              {t('{{count}} records', {
                defaultValue: '共 {{count}} 条',
                count: rows.length,
              })}
            </span>
            <Button
              variant='outline'
              size='icon'
              aria-label={t('Reverse join order', {
                defaultValue: '切换加入时间排序',
              })}
              onClick={() => setReverse(!reverse)}
            >
              <ArrowUpDown />
            </Button>
            <Button
              size='icon'
              variant='outline'
              aria-label={t('Refresh', { defaultValue: '刷新' })}
              onClick={() =>
                notify(
                  t('Member list refreshed.', {
                    defaultValue: '成员列表已刷新。',
                  })
                )
              }
            >
              <RefreshCw />
            </Button>
          </>
        }
        rows={rows.map((m) => ({
          id: m.id,
          cells: [
            <span key='column-224' className='dc-member'>
              <i>
                <UserRound size={18} />
              </i>
              {m.id === 'owner' ? owner : m.alias || m.phone}
            </span>,
            m.phone,
            <span key='column-231' className='dc-badge'>
              {roleText(m.role)}
            </span>,
            timeLabel(m.at),
            m.pending ? (
              <div key='column-234' className='dc-actions'>
                <button
                  type='button'
                  onClick={() => {
                    update((d) => ({
                      ...d,
                      members: d.members.map((x) =>
                        x.id === m.id ? { ...x, pending: false } : x
                      ),
                      projects: d.projects.map((p) =>
                        p.id === defaultProjectId
                          ? {
                              ...p,
                              memberIds: [...new Set([...p.memberIds, m.id])],
                            }
                          : p
                      ),
                    }))
                    setTab('members')
                  }}
                >
                  {t('Simulate acceptance', { defaultValue: '模拟接受' })}
                </button>
                <button
                  type='button'
                  onClick={() =>
                    update((d) => ({
                      ...d,
                      members: d.members.filter((x) => x.id !== m.id),
                    }))
                  }
                >
                  {t('Revoke', { defaultValue: '撤销' })}
                </button>
              </div>
            ) : (
              m.id !== 'owner' && (
                <button
                  type='button'
                  key='column-270'
                  className='dc-link'
                  onClick={() =>
                    update((d) => ({
                      ...d,
                      members: d.members.filter((x) => x.id !== m.id),
                      projects: d.projects.map((p) => ({
                        ...p,
                        memberIds: p.memberIds.filter((id) => id !== m.id),
                      })),
                    }))
                  }
                >
                  {t('Remove', { defaultValue: '移除' })}
                </button>
              )
            ),
          ],
        }))}
        empty={t('No matching members', { defaultValue: '暂无符合条件的成员' })}
      />
      <ConsoleDialog
        title={t('Invite members', { defaultValue: '邀请成员' })}
        description={t(
          'Use fictitious phone numbers in the demo. Only masked values are saved.',
          { defaultValue: '演示中请使用虚构号码，仅保存脱敏号码。' }
        )}
        open={open}
        close={() => setOpen(false)}
      >
        {db.entity !== 'enterprise' ? (
          <div className='dc-callout'>
            {t('Verify an enterprise account to invite members.', {
              defaultValue: '企业实名认证后即可邀请成员。',
            })}{' '}
            <a href='/portal/account/identity'>
              {t('Go to verification', { defaultValue: '前往实名认证' })}
            </a>
          </div>
        ) : (
          <form onSubmit={invite}>
            <label>
              {t('Mobile number', { defaultValue: '手机号' })}
              <Textarea
                {...register('phones')}
                placeholder={t('One number per line', {
                  defaultValue: '每行一个手机号',
                })}
              />
              {errors.phones && <em>{errors.phones.message}</em>}
            </label>
            <label>
              {t('Role', { defaultValue: '角色' })}
              <select {...register('role')}>
                <option value='member'>{roleText('member')}</option>
                <option value='admin'>{roleText('admin')}</option>
              </select>
            </label>
            <FormActions
              close={() => setOpen(false)}
              save={t('Confirm invitation', { defaultValue: '确认邀请' })}
            />
          </form>
        )}
      </ConsoleDialog>
    </>
  )
}

export function Projects({ db, update, notify, owner }: ConsoleContext) {
  const { t } = useTranslation()
  const [search, setSearch] = useState(''),
    [form, setForm] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<{ name: string; description: string; members: string[] }>({
    defaultValues: { name: '', description: '', members: [] },
  })
  const pname = (p: (typeof db.projects)[number]) =>
    p.id === defaultProjectId
      ? t('Default project', { defaultValue: '默认项目' })
      : p.name
  const list = db.projects.filter((p) =>
    pname(p).toLowerCase().includes(search.toLowerCase())
  )
  const edit = (id: string) => {
    const p = db.projects.find((x) => x.id === id)
    reset({
      name: p ? pname(p) : '',
      description: p?.description || '',
      members: p?.memberIds || [],
    })
    setForm(id)
  }
  const submit = handleSubmit((v) => {
    const name = v.name.trim()
    if (!name || db.projects.some((p) => p.id !== form && pname(p) === name)) {
      setError('name', {
        message: t('Choose a unique project name.', {
          defaultValue: '请填写唯一的项目名称。',
        }),
      })
      return
    }
    const ids = [
      ...new Set(['owner', ...(Array.isArray(v.members) ? v.members : [])]),
    ]
    if (!form) return
    const project = {
      id: form === 'new' ? uid() : form,
      name,
      description: v.description.trim(),
      memberIds: ids,
      at: Date.now(),
    }
    update((d) => ({
      ...d,
      projects:
        form === 'new'
          ? [...d.projects, project]
          : d.projects.map((p) =>
              p.id === form
                ? {
                    ...p,
                    name,
                    description: project.description,
                    memberIds: ids,
                  }
                : p
            ),
    }))
    setForm(null)
    notify(t('Project saved.', { defaultValue: '项目已保存。' }))
  })
  return (
    <>
      <PageTitle
        title={t('Projects', { defaultValue: '项目' })}
        description={t(
          'Organize your members, API keys and usage by project.',
          { defaultValue: '按项目组织成员、API 密钥和调用数据。' }
        )}
      >
        <Button className='dc-primary' onClick={() => edit('new')}>
          <Plus />
          {t('Create project', { defaultValue: '新建项目' })}
        </Button>
      </PageTitle>
      <SearchBox
        value={search}
        onChange={setSearch}
        placeholder={t('Search projects', { defaultValue: '搜索项目名称' })}
      />
      <div className='dc-projects'>
        {list.map((p) => (
          <article className='dc-project' key={p.id}>
            <div>
              <span className='dc-icon'>
                <Folder size={18} />
              </span>
              <strong>{pname(p)}</strong>
            </div>
            <p>
              {p.description ||
                t('No description', { defaultValue: '暂无项目描述' })}
            </p>
            <div className='dc-project-count'>
              <span>
                <Users size={14} />
                {p.memberIds.length}
              </span>
              <span>
                <KeyRound size={14} />
                {db.keys.filter((k) => k.project === p.id).length}
              </span>
            </div>
            <div className='dc-project-foot'>
              <a
                href={`/portal/account/keys?project=${encodeURIComponent(p.id)}`}
              >
                {t('Manage keys', { defaultValue: '管理密钥' })}
              </a>
              {p.id !== defaultProjectId && (
                <button
                  type='button'
                  className='dc-link'
                  onClick={() => edit(p.id)}
                >
                  {t('Edit', { defaultValue: '编辑' })}
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {!list.length && (
        <p className='dc-empty'>
          {t('No matching projects', { defaultValue: '暂无匹配项目' })}
        </p>
      )}
      <ConsoleDialog
        open={form !== null}
        close={() => setForm(null)}
        title={
          form === 'new'
            ? t('Create project', { defaultValue: '新建项目' })
            : t('Edit project', { defaultValue: '编辑项目' })
        }
      >
        <form onSubmit={submit}>
          <label>
            {t('Project name', { defaultValue: '项目名称' })}
            <Input maxLength={48} {...register('name')} />
            {errors.name && <em>{errors.name.message}</em>}
          </label>
          <label>
            {t('Project description (optional)', {
              defaultValue: '项目描述（选填）',
            })}
            <Textarea maxLength={300} {...register('description')} />
          </label>
          <fieldset>
            <legend>
              {t('Project members', { defaultValue: '项目成员' })}
            </legend>
            <p className='dc-subtle'>{owner}</p>
            {db.members
              .filter((m) => !m.pending && m.id !== 'owner')
              .map((m) => (
                <label className='dc-check' key={m.id}>
                  <input
                    type='checkbox'
                    value={m.id}
                    {...register('members')}
                  />
                  {m.phone}
                </label>
              ))}
          </fieldset>
          <FormActions
            close={() => setForm(null)}
            save={t('Save project', { defaultValue: '保存项目' })}
          />
        </form>
      </ConsoleDialog>
    </>
  )
}

export function Keys({ db, update, notify }: ConsoleContext) {
  const { t } = useTranslation()
  const initial = new URLSearchParams(location.search).get('project')
  const [project, setProject] = useState(
      db.projects.find((p) => p.id === initial)?.id || defaultProjectId
    ),
    [open, setOpen] = useState(false),
    [created, setCreated] = useState(''),
    [search, setSearch] = useState('')
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<{ name: string; owner: 'personal' | 'project' }>({
    defaultValues: { name: '', owner: 'personal' },
  })
  const submit = handleSubmit((v) => {
    if (!v.name.trim()) {
      setError('name', {
        message: t('Enter a key name.', { defaultValue: '请填写密钥名称。' }),
      })
      return
    }
    const id = uid()
    update((d) => ({
      ...d,
      keys: [
        {
          id,
          name: v.name.trim(),
          project,
          owner: v.owner,
          active: true,
          at: Date.now(),
        },
        ...d.keys,
      ],
    }))
    setCreated(`demo_${id}`)
    setOpen(false)
  })
  const scope = (value: string) =>
    value === 'personal'
      ? t('Personal key', { defaultValue: '个人密钥' })
      : t('Project key', { defaultValue: '项目密钥' })
  return (
    <>
      <PageTitle
        title={t('API keys', { defaultValue: 'API 密钥' })}
        description={t(
          'Create and manage credentials for the current project.',
          { defaultValue: '在当前项目中创建和管理调用密钥。' }
        )}
      >
        <Button
          className='dc-primary'
          onClick={() => {
            reset()
            setOpen(true)
          }}
        >
          <Plus />
          {t('Create API key', { defaultValue: '新建 API 密钥' })}
        </Button>
      </PageTitle>
      <DataTable
        headers={[
          t('Name', { defaultValue: '名称' }),
          t('Key', { defaultValue: '密钥' }),
          t('Ownership', { defaultValue: '归属' }),
          t('Status', { defaultValue: '状态' }),
          t('Created at', { defaultValue: '创建时间' }),
          t('Actions', { defaultValue: '操作' }),
        ]}
        toolbar={
          <>
            <select
              aria-label={t('Project', { defaultValue: '项目' })}
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              {db.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name || t('Default project', { defaultValue: '默认项目' })}
                </option>
              ))}
            </select>
            <SearchBox
              value={search}
              onChange={setSearch}
              placeholder={t('Search key names', {
                defaultValue: '搜索密钥名称',
              })}
            />
          </>
        }
        rows={db.keys
          .filter((k) => k.project === project && k.name.includes(search))
          .map((k) => ({
            id: k.id,
            cells: [
              k.name,
              <code key='column-623'>demo_••••{k.id.slice(-4)}</code>,
              scope(k.owner),
              <span
                key='column-625'
                className={k.active ? 'dc-saved' : 'dc-muted'}
              >
                {k.active
                  ? t('Enabled', { defaultValue: '已启用' })
                  : t('Disabled', { defaultValue: '已停用' })}
              </span>,
              timeLabel(k.at),
              <button
                type='button'
                key='column-631'
                className='dc-link'
                onClick={() =>
                  update((d) => ({
                    ...d,
                    keys: d.keys.map((x) =>
                      x.id === k.id ? { ...x, active: !x.active } : x
                    ),
                  }))
                }
              >
                {k.active
                  ? t('Disable', { defaultValue: '停用' })
                  : t('Enable', { defaultValue: '启用' })}
              </button>,
            ],
          }))}
        empty={t('No API keys in this project', {
          defaultValue: '当前项目暂无 API 密钥',
        })}
      />
      <ConsoleDialog
        open={open}
        close={() => setOpen(false)}
        title={t('Create API key', { defaultValue: '新建 API 密钥' })}
      >
        <form onSubmit={submit}>
          <label>
            {t('Name', { defaultValue: '名称' })}
            <Input
              {...register('name')}
              maxLength={64}
              placeholder='production-key'
            />
            {errors.name && <em>{errors.name.message}</em>}
          </label>
          <label>
            {t('Ownership', { defaultValue: '归属' })}
            <select {...register('owner')}>
              <option value='personal'>{scope('personal')}</option>
              <option value='project'>{scope('project')}</option>
            </select>
          </label>
          <FormActions
            close={() => setOpen(false)}
            save={t('Create', { defaultValue: '创建' })}
          />
        </form>
      </ConsoleDialog>
      <ConsoleDialog
        open={!!created}
        close={() => setCreated('')}
        title={t('Demo key created', { defaultValue: '演示密钥已创建' })}
        description={t(
          'This credential can be used for simulated calls in this preview.',
          { defaultValue: '此密钥可用于控制台内的模拟调用。' }
        )}
      >
        <code className='dc-secret'>{created}</code>
        <Button
          className='dc-primary'
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(created)
              notify(t('Copied', { defaultValue: '已复制' }))
            } catch {
              notify(
                t('Select the demo credential to copy it.', {
                  defaultValue: '请选择演示密钥手动复制。',
                })
              )
            }
          }}
        >
          {t('Copy key', { defaultValue: '复制密钥' })}
        </Button>
      </ConsoleDialog>
    </>
  )
}

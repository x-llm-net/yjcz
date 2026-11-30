import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { DomesticWorkspaceKeys } from '../workspace-keys'
import { DomesticWorkspaceUsage } from '../workspace-usage'

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api: transport }))

function openScope(
  section: 'keys' | 'bills',
  role: 'admin' | 'member',
  projectId: number,
  returnTo?: string,
  personal = false
) {
  const search = new URLSearchParams({ project_id: String(projectId) })
  if (!personal) search.set('account_id', '28')
  if (returnTo) search.set('return_to', returnTo)
  window.history.replaceState(null, '', `/portal/account/${section}?${search}`)
  transport.get.mockImplementation(async (path: string) => {
    let data: unknown
    if (personal && path === '/api/domestic/workspace') {
      data = {
        account: { id: 5, kind: 'personal' },
        membership: { role: 'owner' },
        projects: [
          { id: 9, name: 'Service', is_default: false, project_role: 'owner' },
        ],
      }
    } else if (path === '/api/domestic/workspaces/28') {
      data = {
        account: { id: 28, kind: 'enterprise' },
        membership: { role: 'member' },
        projects: [
          { id: 9, name: 'Service', is_default: false, project_role: role },
        ],
      }
    } else if (path === '/api/domestic/workspaces') {
      data = [
        { id: 28, kind: 'enterprise', role: 'member', company_name: 'Example' },
        { id: 5, kind: 'personal', role: 'owner' },
      ]
    } else if (path === '/api/domestic/projects/9/keys') {
      data = [
        {
          id: 1,
          kind: 'personal',
          creator_username: 'Alex',
          creator_user_id: 6,
          name: 'Integration',
          masked_key: 'sk-****1111',
          created_at: 1,
          enabled: true,
        },
        {
          id: 2,
          kind: 'project',
          creator_user_id: 8,
          name: 'Integration',
          masked_key: 'sk-****2222',
          created_at: 1,
          enabled: false,
          expired: true,
          expired_time: 1500000000,
        },
      ]
    } else if (path === '/api/domestic/projects/9/usage') {
      data = {
        items: [],
        page: 1,
        page_size: 20,
        total: 0,
        charged_quota: 0,
        refunded_quota: 0,
        net_quota: 0,
        input_tokens: 0,
        output_tokens: 0,
      }
    } else {
      throw new Error(`Unexpected path ${path}`)
    }
    return { data: { success: true, data } }
  })
  transport.post.mockResolvedValue({
    data: { success: true, data: { key: 'sk-one-time-test' } },
  })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {section === 'keys' ? (
        <DomesticWorkspaceKeys userId={6} />
      ) : (
        <DomesticWorkspaceUsage userId={6} mode='bills' />
      )}
    </QueryClientProvider>
  )
}
afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.clearAllMocks()
})

test.each(['member', 'admin'] as const)(
  'enterprise %s keys use the selected project and the authorized kind',
  async (role) => {
    openScope('keys', role, 9)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create API key' })
    )
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('Name'), {
      target: { value: 'Integration' },
    })
    if (role === 'admin') {
      expect(dialog.getByRole('button', { name: 'Me' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      fireEvent.click(dialog.getByRole('button', { name: 'Project' }))
      expect(dialog.getByText('Service')).toBeVisible()
    } else {
      expect(
        dialog.queryByRole('button', { name: 'Project' })
      ).not.toBeInTheDocument()
      expect(dialog.getByRole('button', { name: 'Me' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
    }
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() =>
      expect(transport.post).toHaveBeenCalledWith(
        '/api/domestic/projects/9/keys',
        {
          name: 'Integration',
          kind: role === 'admin' ? 'project' : 'personal',
        },
        expect.anything()
      )
    )
  }
)

test('a personal account owner can create a project-owned key', async () => {
  openScope('keys', 'admin', 9, undefined, true)
  fireEvent.click(await screen.findByRole('button', { name: 'Create API key' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByRole('button', { name: 'Me' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  fireEvent.click(dialog.getByRole('button', { name: 'Project' }))
  fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), {
    target: { value: 'Integration' },
  })
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
  await waitFor(() =>
    expect(transport.post).toHaveBeenCalledWith(
      '/api/domestic/projects/9/keys',
      { name: 'Integration', kind: 'project' },
      expect.anything()
    )
  )
})

test('a project member can delete their own key but has no action on a project key', async () => {
  openScope('keys', 'member', 9)
  transport.delete.mockResolvedValue({ data: { success: true } })
  const own = await screen.findByRole('row', { name: /1111/ })
  const shared = screen.getByRole('row', { name: /2222/ })
  expect(
    within(shared).queryByRole('button', { name: 'Delete' })
  ).not.toBeInTheDocument()
  fireEvent.click(within(own).getByRole('button', { name: 'More actions' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  const dialog = within(await screen.findByRole('alertdialog'))
  fireEvent.click(dialog.getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(transport.delete).toHaveBeenCalledWith(
      '/api/domestic/projects/9/keys/1',
      expect.anything()
    )
  )
})

test.each(['a'.repeat(50), `${'测'.repeat(16)}ab`])(
  'creates keys with a name at the 50-byte limit (%s)',
  async (validName) => {
    openScope('keys', 'member', 9)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create API key' })
    )
    const dialog = within(screen.getByRole('dialog'))
    const name = dialog.getByRole('textbox', { name: 'Name' })
    const create = dialog.getByRole('button', { name: 'Create' })
    fireEvent.change(name, { target: { value: '测'.repeat(17) } })
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAccessibleDescription('51/50 bytes')
    expect(create).toBeDisabled()
    expect(transport.post).not.toHaveBeenCalled()

    fireEvent.change(name, { target: { value: ` ${validName} ` } })
    expect(name).not.toHaveAttribute('aria-invalid')
    expect(create).toBeEnabled()
    fireEvent.click(create)
    await waitFor(() =>
      expect(transport.post).toHaveBeenCalledWith(
        '/api/domestic/projects/9/keys',
        { name: validName, kind: 'personal' },
        expect.anything()
      )
    )
  }
)

test('downloads the newly created key only while the success dialog is open', async () => {
  const createObjectURL = vi.fn((_file: Blob) => 'blob:created-key')
  const revokeObjectURL = vi.fn()
  const originalURL = URL
  vi.stubGlobal(
    'URL',
    Object.assign(class extends originalURL {}, {
      createObjectURL,
      revokeObjectURL,
    })
  )
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('api-key.txt')
      expect(this.href).toBe('blob:created-key')
    })

  try {
    openScope('keys', 'member', 9)
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create API key' })
    )
    const createDialog = within(screen.getByRole('dialog'))
    fireEvent.change(createDialog.getByLabelText('Name'), {
      target: { value: 'Integration key' },
    })
    fireEvent.click(createDialog.getByRole('button', { name: 'Create' }))

    const success = within(
      await screen.findByRole('dialog', {
        name: 'API Key created successfully',
      })
    )
    expect(
      success.getByRole('button', { name: 'Copy secret key' })
    ).toBeVisible()
    expect(createObjectURL).not.toHaveBeenCalled()
    fireEvent.click(success.getByRole('button', { name: 'Download' }))
    expect(createObjectURL).toHaveBeenCalledOnce()
    const [file] = createObjectURL.mock.calls[0]
    expect(file.type).toBe('text/plain;charset=utf-8')
    const reader = new FileReader()
    const plaintext = new Promise<string>((resolve, reject) => {
      reader.addEventListener('load', () => resolve(String(reader.result)))
      reader.addEventListener('error', () => reject(reader.error))
    })
    reader.readAsText(file)
    expect(await plaintext).toBe('sk-one-time-test')
    expect(click).toHaveBeenCalledOnce()
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:created-key')
    expect(transport.post).toHaveBeenCalledOnce()

    fireEvent.click(success.getByText('Close', { selector: 'button' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Download' })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.queryByDisplayValue('sk-one-time-test')
    ).not.toBeInTheDocument()
  } finally {
    click.mockRestore()
    vi.unstubAllGlobals()
  }
})

test.each([
  [
    '/portal/models/kimi-native?endpoint=%2Fv1%2Fmessages&stream=1&language=Python#quickstart',
    true,
  ],
  ['/portal/docs?model=deepseek-chat&language=cURL#quickstart', true],
  ['https://example.test/portal/docs#quickstart', false],
  ['/portal/account/keys#quickstart', false],
  ['/portal/models#quickstart', false],
  [undefined, false],
] as const)(
  'key creation gives a quickstart action only for an approved return location (%s)',
  async (returnTo, allowed) => {
    openScope('keys', 'member', 9, returnTo)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create API key' })
    )
    const create = within(screen.getByRole('dialog'))
    fireEvent.change(create.getByLabelText('Name'), {
      target: { value: 'Trial' },
    })
    fireEvent.click(create.getByRole('button', { name: 'Create' }))
    const success = within(
      await screen.findByRole('dialog', {
        name: 'API Key created successfully',
      })
    )
    expect(
      success.getByRole('button', { name: 'Copy secret key' })
    ).toBeVisible()
    const action = success.queryByRole('link', { name: 'Quick start' })
    if (allowed) {
      expect(action).toHaveAttribute('href', returnTo)
    } else {
      expect(action).not.toBeInTheDocument()
    }
  }
)

test('identically named enterprise keys show their member or project owner', async () => {
  openScope('keys', 'admin', 9)
  const personal = await screen.findByRole('row', { name: /1111/ })
  const project = screen.getByRole('row', { name: /2222/ })
  expect(within(personal).getByText(/Alex/)).toBeVisible()
  expect(within(project).getByText(/Service/)).toBeVisible()
})

test('project keys show permanent and stored expiry dates and default to never expiring', async () => {
  openScope('keys', 'admin', 9)
  const permanent = await screen.findByRole('row', { name: /1111/ })
  const expired = screen.getByRole('row', { name: /2222/ })
  expect(within(permanent).getByText('Never expires')).toBeVisible()
  expect(within(expired).getByText('Expired')).toBeVisible()
  expect(
    within(expired).getByText(new Date(1500000000000).toLocaleString())
  ).toBeVisible()
  expect(
    within(expired).queryByRole('button', { name: 'Disable' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Create API key' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('Name'), {
    target: { value: 'Trial' },
  })
  const expiry = dialog.getByRole('combobox', { name: 'Expires at' })
  expect(expiry).toHaveDisplayValue('Never expires')
  expect(
    within(expiry)
      .getAllByRole('option')
      .map((option) => option.textContent)
  ).toEqual([
    'Never expires',
    '1 hour',
    '1 Day',
    '7 Days',
    '30 days',
    '90 days',
    '180 days',
    '1 year',
  ])
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
  await waitFor(() =>
    expect(transport.post).toHaveBeenCalledWith(
      '/api/domestic/projects/9/keys',
      { name: 'Trial', kind: 'personal' },
      expect.anything()
    )
  )
})

test.each([
  ['1 hour', 1_900_003_600],
  ['1 Day', 1_900_086_400],
  ['7 Days', 1_900_604_800],
  ['30 days', 1_902_592_000],
  ['90 days', 1_907_776_000],
  ['180 days', 1_915_552_000],
  ['1 year', 1_931_536_000],
] as const)('submits the absolute expiry for %s', async (preset, expiry) => {
  openScope('keys', 'admin', 9)
  fireEvent.click(await screen.findByRole('button', { name: 'Create API key' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('Name'), {
    target: { value: 'Temporary' },
  })
  const select = dialog.getByRole('combobox', { name: 'Expires at' })
  const option = within(select).getByRole<HTMLOptionElement>('option', {
    name: preset,
  })
  fireEvent.change(select, { target: { value: option.value } })
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_900_000_000_456)
  try {
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
  } finally {
    now.mockRestore()
  }
  await waitFor(() =>
    expect(transport.post).toHaveBeenCalledWith(
      '/api/domestic/projects/9/keys',
      { name: 'Temporary', kind: 'personal', expired_time: expiry },
      expect.anything()
    )
  )
})

test('an inaccessible project URL never falls back to the personal wallet or a different project', async () => {
  openScope('bills', 'member', 999)
  const selector = await screen.findByLabelText('Project')
  expect(
    within(selector).queryByRole('option', { name: 'All projects' })
  ).not.toBeInTheDocument()
  expect(
    within(selector).getByRole('option', { name: 'No matching projects' })
  ).toBeInTheDocument()
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/usage'
  )
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/projects/9/usage'
  )
  fireEvent.change(selector, { target: { value: '9' } })
  await waitFor(() =>
    expect(transport.get).toHaveBeenCalledWith(
      '/api/domestic/projects/9/usage',
      expect.anything()
    )
  )
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/usage'
  )
})

test('enterprise administrators read all projects from the selected enterprise ledger', async () => {
  window.history.replaceState(null, '', '/portal/account/bills?account_id=28')
  transport.get.mockImplementation(async (path: string) => {
    let data: unknown
    if (path === '/api/domestic/workspaces/28') {
      data = {
        account: { id: 28, kind: 'enterprise' },
        membership: { role: 'admin' },
        projects: [],
      }
    } else if (path === '/api/domestic/workspaces') {
      data = [
        { id: 28, role: 'admin', kind: 'enterprise', company_name: 'Shared' },
      ]
    } else if (path === '/api/domestic/workspaces/28/usage') {
      data = {
        items: [],
        page: 1,
        page_size: 20,
        total: 0,
        charged_quota: 0,
        refunded_quota: 0,
        net_quota: 0,
        input_tokens: 0,
        output_tokens: 0,
      }
    } else {
      throw new Error(path)
    }
    return { data: { success: true, data } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <DomesticWorkspaceUsage userId={6} mode='bills' />
    </QueryClientProvider>
  )
  expect(await screen.findByText('No usage for these filters')).toBeVisible()
  expect(screen.getByLabelText('Project')).toHaveValue('0')
  expect(transport.get).toHaveBeenCalledWith(
    '/api/domestic/workspaces/28/usage',
    expect.anything()
  )
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/usage'
  )
})

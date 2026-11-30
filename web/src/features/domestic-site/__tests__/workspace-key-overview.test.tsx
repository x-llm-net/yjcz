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

const transport = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api: transport }))

const workspaceID = 28
const projectKeys = [
  {
    id: 1,
    kind: 'personal',
    creator_user_id: 6,
    creator_username: 'Alex',
    name: 'Development key',
    masked_key: 'sk-****1111',
    project_id: 9,
    enabled: true,
    created_at: 1,
    last_recorded_usage_at: 1735732800,
  },
  {
    id: 2,
    kind: 'project',
    creator_user_id: 8,
    name: 'Service integration',
    masked_key: 'sk-****2222',
    project_id: 12,
    enabled: true,
    created_at: 2,
    last_recorded_usage_at: 0,
  },
]

function openKeys(
  role: 'admin' | 'member',
  search: string,
  onlyDefaultProject = false
) {
  window.history.replaceState(
    null,
    '',
    `/portal/account/keys?account_id=${workspaceID}&${search}`
  )
  let serviceKeyEnabled = true
  let serviceKeyDeleted = false
  transport.get.mockImplementation(async (path: string) => {
    let data: unknown
    if (path === '/api/domestic/workspaces/28') {
      data = {
        account: { id: workspaceID, kind: 'enterprise' },
        membership: { role },
        projects: [
          {
            id: 9,
            name: 'Development',
            is_default: true,
            project_role: 'admin',
          },
          ...(!onlyDefaultProject
            ? [
                {
                  id: 12,
                  name: 'Production',
                  is_default: false,
                  project_role: 'admin',
                },
              ]
            : []),
        ],
      }
    } else if (path === '/api/domestic/workspaces') {
      data = [
        { id: workspaceID, kind: 'enterprise', role, company_name: 'Example' },
      ]
    } else if (path === '/api/domestic/workspaces/28/keys') {
      data =
        serviceKeyDeleted || onlyDefaultProject
          ? [projectKeys[0]]
          : [projectKeys[0], { ...projectKeys[1], enabled: serviceKeyEnabled }]
    } else if (path === '/api/domestic/projects/9/keys') {
      data = [projectKeys[0]]
    } else if (path === '/api/domestic/projects/12/keys') {
      data = serviceKeyDeleted
        ? []
        : [{ ...projectKeys[1], enabled: serviceKeyEnabled }]
    } else {
      throw new Error(`Unexpected API path ${path}`)
    }
    return { data: { success: true, data } }
  })
  transport.post.mockImplementation(async (path: string) => {
    expect(path).toBe('/api/domestic/projects/12/keys/2/disable')
    serviceKeyEnabled = false
    return { data: { success: true } }
  })
  transport.delete.mockImplementation(async (path: string) => {
    expect(path).toBe('/api/domestic/projects/12/keys/2')
    serviceKeyDeleted = true
    return { data: { success: true } }
  })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DomesticWorkspaceKeys userId={6} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.resetAllMocks()
})

test('account administrators can find and disable a key in its own project from All projects', async () => {
  openKeys('admin', 'project_id=9')
  await screen.findByText('Development key', { exact: true })
  expect(screen.getByRole('button', { name: 'Create API key' })).toBeVisible()
  const project = screen.getByLabelText('Project')
  expect(project).toHaveValue('9')

  fireEvent.change(project, { target: { value: 'all' } })
  expect(
    await screen.findByText('Service integration', { exact: true })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Create API key' })).toBeVisible()
  const search = screen.getByRole('textbox', { name: 'Search by owner' })
  fireEvent.change(search, { target: { value: 'alex' } })
  expect(
    screen.queryByText('Service integration', { exact: true })
  ).not.toBeInTheDocument()
  expect(screen.getByText('Development key', { exact: true })).toBeVisible()
  fireEvent.change(search, { target: { value: 'production' } })
  const service = screen.getByRole('row', { name: /Service integration/ })
  expect(within(service).getByText('Production', { exact: true })).toBeVisible()
  expect(
    screen.queryByText('Development key', { exact: true })
  ).not.toBeInTheDocument()

  fireEvent.click(within(service).getByRole('button', { name: 'Disable' }))
  const dialog = await screen.findByRole('alertdialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Disable' }))
  expect(await within(service).findByText('Disabled')).toBeVisible()
  expect(
    within(service).queryByRole('button', { name: 'Disable' })
  ).not.toBeInTheDocument()
  expect(within(service).getByRole('button', { name: 'Delete' })).toBeVisible()

  fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), {
    target: { value: '9' },
  })
  expect(screen.getByRole('button', { name: 'Create API key' })).toBeVisible()
  expect(await screen.findByText('No matching results')).toBeVisible()
  fireEvent.change(search, { target: { value: '' } })
  expect(
    await screen.findByText('Development key', { exact: true })
  ).toBeVisible()
  expect(
    screen.queryByText('Service integration', { exact: true })
  ).not.toBeInTheDocument()
})

test('the account create dialog uses the active project filter and can create in another available project', async () => {
  openKeys('admin', 'key_scope=account&project_id=9')
  transport.post.mockResolvedValueOnce({
    data: { success: true, data: { key: 'sk-new-project-key' } },
  })
  const filter = await screen.findByRole('combobox', { name: 'Project' })
  fireEvent.change(filter, { target: { value: '12' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create API key' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Create API key' }))
  const project = dialog.getByRole('combobox', { name: 'Project' })
  expect(project).toHaveValue('12')
  fireEvent.change(dialog.getByRole('combobox', { name: 'Owner' }), {
    target: { value: 'project' },
  })
  fireEvent.change(project, { target: { value: '9' } })
  fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), {
    target: { value: 'New integration' },
  })
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
  expect(
    await screen.findByRole('dialog', { name: 'API Key created successfully' })
  ).toBeVisible()
  expect(transport.post).toHaveBeenCalledWith(
    '/api/domestic/projects/9/keys',
    { name: 'New integration', kind: 'project' },
    { skipErrorHandler: true }
  )
  expect(filter).toHaveValue('12')
})

test('a single-project account opens a key form with its project already selected', async () => {
  openKeys('admin', 'key_scope=account', true)
  fireEvent.click(await screen.findByRole('button', { name: 'Create API key' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Create API key' }))
  const project = dialog.getByRole('textbox', { name: 'Project' })
  expect(project).toHaveValue('Default project')
  expect(project).toHaveAttribute('readonly')
})

test('deleting a key from the account list removes it from the project filter', async () => {
  openKeys('admin', 'project_id=12')
  await screen.findByRole('row', { name: /Service integration/ })
  const project = screen.getByLabelText('Project')
  fireEvent.change(project, { target: { value: 'all' } })
  const service = await screen.findByRole('row', {
    name: /Service integration/,
  })
  fireEvent.click(within(service).getByRole('button', { name: 'Delete' }))
  const dialog = screen.getByRole('alertdialog')
  expect(within(dialog).getByText(/cannot be undone/)).toBeVisible()
  expect(transport.delete).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(service).not.toBeInTheDocument())
  expect(transport.delete).toHaveBeenCalledWith(
    '/api/domestic/projects/12/keys/2',
    { skipErrorHandler: true }
  )
  expect(transport.post).not.toHaveBeenCalled()

  fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), {
    target: { value: '12' },
  })
  expect(await screen.findByText('No matching results')).toBeVisible()
})

test('a failed deletion keeps the key visible and reports the error in the confirmation', async () => {
  openKeys('admin', 'key_scope=account')
  transport.delete.mockResolvedValueOnce({
    data: { success: false, message: 'Failed to delete API key' },
  })
  const service = await screen.findByRole('row', {
    name: /Service integration/,
  })
  fireEvent.click(within(service).getByRole('button', { name: 'Delete' }))
  const dialog = screen.getByRole('alertdialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Failed to delete API key'
  )
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(service).toBeVisible()
})

test('project administrators without account admin permission cannot request All projects', async () => {
  openKeys('member', 'key_scope=account')
  expect(
    await screen.findByText('Development key', { exact: true })
  ).toBeVisible()
  expect(
    screen.queryByRole('option', { name: 'All projects' })
  ).not.toBeInTheDocument()
  expect(transport.get.mock.calls.map(([path]) => path)).not.toContain(
    '/api/domestic/workspaces/28/keys'
  )
})

test('project and account tables show recorded usage and unused keys', async () => {
  openKeys('admin', 'project_id=9')
  const used = await screen.findByRole('row', { name: /Development key/ })
  expect(
    screen.getByRole('columnheader', { name: 'Last recorded usage' })
  ).toBeVisible()
  const usedAt = new Date(1735732800 * 1000).toLocaleString()
  expect(within(used).getByText(usedAt)).toBeVisible()

  fireEvent.change(screen.getByLabelText('Project'), {
    target: { value: 'all' },
  })
  const unused = await screen.findByRole('row', { name: /Service integration/ })
  expect(within(unused).getByText('No usage recorded')).toBeVisible()
  expect(
    within(screen.getByRole('row', { name: /Development key/ })).getByText(
      usedAt
    )
  ).toBeVisible()
})

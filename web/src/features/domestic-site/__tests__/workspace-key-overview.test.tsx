import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
  role: 'owner' | 'admin' | 'member',
  search: string,
  onlyDefaultProject = false
) {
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
  const root = createRootRoute()
  const portal = createRoute({
    getParentRoute: () => root,
    path: '/portal/$',
    component: () => <DomesticWorkspaceKeys userId={6} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([portal]),
    history: createMemoryHistory({
      initialEntries: [
        `/portal/account/keys?account_id=${workspaceID}&${search}`,
      ],
    }),
  })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  vi.resetAllMocks()
})

test('account key managers filter projects and owners then disable an authorized key', async () => {
  openKeys('owner', 'key_scope=account')
  const project = await screen.findByRole('combobox', { name: 'Project' })
  expect(project).toHaveValue('all')
  await screen.findByText('Development key')
  expect(screen.getByRole('button', { name: 'Create API key' })).toBeVisible()
  const owner = screen.getByRole('combobox', { name: 'Owner' })
  fireEvent.change(owner, { target: { value: 'personal-6' } })
  expect(screen.queryByText('Service integration')).not.toBeInTheDocument()
  expect(screen.getByText('Development key')).toBeVisible()

  fireEvent.change(owner, { target: { value: 'project-12' } })
  const service = screen.getByRole('row', { name: /Service integration/ })
  expect(
    within(service).getAllByRole('cell', { name: 'Production' })
  ).toHaveLength(2)
  fireEvent.click(within(service).getByRole('button', { name: 'More actions' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Disable' }))
  const dialog = await screen.findByRole('alertdialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Disable' }))
  expect(await within(service).findByText('Disabled')).toBeVisible()
  expect(
    within(service).getByRole('button', { name: 'More actions' })
  ).toBeVisible()
  expect(
    within(service).getByRole('button', { name: 'More actions' })
  ).toBeVisible()
})

test('an account admin can create personal keys and sees shared project keys read only', async () => {
  openKeys('admin', 'key_scope=account')
  const row = await screen.findByRole('row', { name: /Service integration/ })
  expect(within(row).getByText('sk-****2222')).toBeVisible()
  expect(
    within(row).queryByRole('button', { name: 'More actions' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Create API key' })).toBeVisible()
})

test('an account owner can issue a project-owned key in a different project from the overview', async () => {
  openKeys('owner', 'key_scope=account&project_id=12')
  const user = userEvent.setup()
  fireEvent.click(await screen.findByRole('button', { name: 'Create API key' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Create API key' })
  )
  const project = dialog.getByRole('combobox', { name: 'Project' })
  expect(project).toHaveTextContent('Default project')
  expect(dialog.queryByRole('button', { name: 'Me' })).not.toBeInTheDocument()
  project.focus()
  await user.keyboard('{ArrowDown}')
  const options = within(await screen.findByRole('listbox'))
  expect(
    options.getByRole('option', { name: 'Default project' })
  ).toHaveAttribute('aria-selected', 'true')
  await user.keyboard('{Escape}')
  expect(project).toHaveFocus()
  expect(project).toHaveAttribute('aria-expanded', 'false')
  await user.click(project)
  await user.click(await screen.findByRole('option', { name: 'Production' }))
  expect(project).toHaveTextContent('Production')
  fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), {
    target: { value: 'Project integration' },
  })
  transport.post.mockResolvedValueOnce({
    data: { success: true, data: { key: 'sk-new-shared-key' } },
  })
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
  expect(
    await screen.findByRole('dialog', { name: 'API Key created successfully' })
  ).toBeVisible()
  expect(transport.post).toHaveBeenCalledWith(
    '/api/domestic/projects/12/keys',
    { name: 'Project integration' },
    { skipErrorHandler: true }
  )
})

test('the project key page keeps its create action in the selected project', async () => {
  openKeys('owner', 'project_id=9')
  expect(
    await screen.findByRole('button', { name: 'Create API key' })
  ).toBeVisible()
  expect(await screen.findByText('Development key')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Create API key' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Create API key' }))
  expect(dialog.queryByRole('button', { name: 'Me' })).not.toBeInTheDocument()
  fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), {
    target: { value: 'New integration' },
  })
  transport.post.mockResolvedValueOnce({
    data: { success: true, data: { key: 'sk-new-project-key' } },
  })
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }))
  await waitFor(() =>
    expect(transport.post).toHaveBeenCalledWith(
      '/api/domestic/projects/9/keys',
      { name: 'New integration' },
      { skipErrorHandler: true }
    )
  )
})

test('the overview of a single project shows the name without a project selector', async () => {
  openKeys('owner', 'key_scope=account', true)
  fireEvent.click(await screen.findByRole('button', { name: 'Create API key' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Create API key' })
  )
  expect(dialog.getByText('Default project')).toBeVisible()
  expect(
    dialog.queryByRole('combobox', { name: 'Project' })
  ).not.toBeInTheDocument()
})

test('deleting a key from the account list removes it from the project filter', async () => {
  openKeys('owner', 'key_scope=account')
  fireEvent.change(await screen.findByRole('combobox', { name: 'Project' }), {
    target: { value: '12' },
  })
  const service = await screen.findByRole('row', {
    name: /Service integration/,
  })
  fireEvent.click(within(service).getByRole('button', { name: 'More actions' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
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
  expect(screen.getByRole('combobox', { name: 'Project' })).toHaveValue('12')
})

test('the account table filters by key name and keeps columns and pagination when empty', async () => {
  openKeys('owner', 'key_scope=account')
  await screen.findByRole('row', { name: /Development key/ })
  expect(
    screen.getAllByRole('columnheader').map((header) => header.textContent)
  ).toEqual([
    'Name / Key',
    'Project',
    'Owner',
    'Expires at',
    'Last used',
    'Spent / Limit',
    'Actions',
  ])
  const search = screen.getByRole('textbox', { name: 'Search API key names' })
  fireEvent.change(search, { target: { value: 'service' } })
  expect(screen.getByRole('row', { name: /Service integration/ })).toBeVisible()
  expect(
    screen.queryByRole('row', { name: /Development key/ })
  ).not.toBeInTheDocument()
  fireEvent.change(search, { target: { value: 'does not match' } })
  expect(screen.getByText('No matching API keys')).toBeVisible()
  expect(screen.getByRole('columnheader', { name: 'Name / Key' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
})

test('deleting a key from the account list removes it from the project filter', async () => {
  openKeys('owner', 'key_scope=account&project_id=12')
  const service = await screen.findByRole('row', {
    name: /Service integration/,
  })
  fireEvent.click(within(service).getByRole('button', { name: 'More actions' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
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
  expect(await screen.findByText('No matching API keys')).toBeVisible()
})

test('a failed deletion keeps the key visible and reports the error in the confirmation', async () => {
  openKeys('owner', 'key_scope=account')
  transport.delete.mockResolvedValueOnce({
    data: { success: false, message: 'Failed to delete API key' },
  })
  const service = await screen.findByRole('row', {
    name: /Service integration/,
  })
  fireEvent.click(within(service).getByRole('button', { name: 'More actions' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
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
  openKeys('owner', 'key_scope=account')
  const used = await screen.findByRole('row', { name: /Development key/ })
  expect(screen.getByRole('columnheader', { name: 'Last used' })).toBeVisible()
  const usedAt = new Date(1735732800 * 1000).toLocaleString()
  expect(within(used).getByText(usedAt)).toBeVisible()

  const unused = await screen.findByRole('row', { name: /Service integration/ })
  expect(within(unused).getByText('No usage recorded')).toBeVisible()
  expect(
    within(screen.getByRole('row', { name: /Development key/ })).getByText(
      usedAt
    )
  ).toBeVisible()
})

test('an employee can create a personal API key in an accessible project', async () => {
  openKeys('member', 'project_id=9')
  const create = await screen.findByRole('button', { name: 'Create API key' })
  transport.post.mockResolvedValue({
    data: { success: true, data: { key: 'sk-test-personal-key' } },
  })
  fireEvent.click(create)
  const form = within(screen.getByRole('dialog'))
  fireEvent.change(form.getByRole('textbox', { name: 'Name' }), {
    target: { value: 'Employee key' },
  })
  fireEvent.click(form.getByRole('button', { name: 'Create' }))
  expect(await screen.findByDisplayValue('sk-test-personal-key')).toBeVisible()
  expect(transport.post).toHaveBeenCalledWith(
    '/api/domestic/projects/9/keys',
    { name: 'Employee key', kind: 'personal' },
    expect.anything()
  )
})

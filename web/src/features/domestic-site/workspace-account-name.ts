import type { AuthUser } from '@/stores/auth-store'

type Account = {
  kind: 'personal' | 'enterprise'
  name?: string
  company_name?: string
}

export function workspaceAccountName(
  account: Account,
  fallback: string,
  owner?: AuthUser | null
) {
  const saved = account.name?.trim() || account.company_name?.trim()
  if (saved) return saved
  if (account.kind === 'personal' && owner) {
    return owner.display_name?.trim() || owner.username.trim() || fallback
  }
  return fallback
}

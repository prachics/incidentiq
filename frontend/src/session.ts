import type { Role } from './api/types'

// The two local-only demo keys from .env.example. The server decides what each may
// do; this only chooses which one is sent. Real sign-in would replace this file.
const KEYS: Record<Role, string> = { viewer: 'dev-viewer-key', approver: 'dev-approver-key' }
const STORE = 'iq-role'

let role: Role = readRole()

function readRole(): Role {
  try { return sessionStorage.getItem(STORE) === 'approver' ? 'approver' : 'viewer' } catch { return 'viewer' }
}

export const getRole = () => role

export function setRole(next: Role) {
  role = next
  try { sessionStorage.setItem(STORE, next) } catch { /* private mode: keep it in memory */ }
}

export const authHeaders = (): Record<string, string> => ({ Authorization: `Bearer ${KEYS[role]}` })

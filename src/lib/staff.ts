/**
 * Who is an admin on SerikaGIFs.
 *
 * Admins come from the serika.moe staff directory (Admin → Staff, product `gifs`): anyone listed
 * there is an admin here. User.isAdmin is kept in step with the directory and only decides on its
 * own while the directory has never loaded in this process (see serika-staff.ts).
 */
import prisma from './prisma'
import { getStaffAccess, getStaffDirectory, STAFF_ADMIN_URL, STAFF_MANAGED_MESSAGE, type StaffDirectory } from './serika-staff'

export { STAFF_ADMIN_URL, STAFF_MANAGED_MESSAGE }

/** Whether a Serika Account is a SerikaGIFs admin. `storedIsAdmin` (User.isAdmin) only counts before the directory has loaded. */
export async function isAdminAccount(accountId: string | null | undefined, storedIsAdmin: boolean): Promise<boolean> {
  const access = await getStaffAccess(accountId, () => (storedIsAdmin ? { roles: ['admin'], permissions: ['*'] } : null))
  return !!access
}

/** isAdminAccount, plus copying the answer into User.isAdmin when the directory decided it. */
export async function resolveAdmin(user: { id: string; accountId: string; isAdmin: boolean }): Promise<boolean> {
  const isAdmin = await isAdminAccount(user.accountId, user.isAdmin)
  const dir = await getStaffDirectory()
  if (dir) {
    await syncStoredAdmins(dir)
    if (isAdmin !== user.isAdmin) await prisma.user.update({ where: { id: user.id }, data: { isAdmin } }).catch(() => {})
  }
  return isAdmin
}

/** Admin status for several users at once (for lists), by Serika Account id. */
export async function adminAccounts(users: { accountId: string; isAdmin: boolean }[]): Promise<Map<string, boolean>> {
  const dir = await getStaffDirectory()
  return new Map(users.map((u) => [u.accountId, dir ? dir.members.has(u.accountId) : u.isAdmin]))
}

let syncedSignature = ''

/** Copies the directory into User.isAdmin and clears it for anyone no longer listed. */
export async function syncStoredAdmins(dir: StaffDirectory) {
  if (dir.signature === syncedSignature) return
  syncedSignature = dir.signature
  const ids = [...dir.members.keys()]
  try {
    await prisma.user.updateMany({ where: { accountId: { in: ids }, isAdmin: false }, data: { isAdmin: true } })
    await prisma.user.updateMany({ where: { accountId: { notIn: ids }, isAdmin: true }, data: { isAdmin: false } })
  } catch (e) {
    syncedSignature = ''
    console.warn('[serika-staff] Could not copy admins into User.isAdmin:', (e as Error).message)
  }
}

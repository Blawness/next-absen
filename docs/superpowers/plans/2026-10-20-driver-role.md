# Role Driver (Absen di Luar Kantor) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `driver` role whose permissions match `user` but which may check in from any location, outside the office geofence.

**Architecture:** `driver` becomes a new value in the Prisma `UserRole` enum. The geofence exemption is a new permission, `ABSENSI_BYPASS_GEOFENCE`, granted only to `driver` and `superadmin`; `enforceGeofence()` returns early when the caller holds it. Because four call sites currently spell "self-scoped" as `role === UserRole.user`, a new `isSelfScopedRole()` helper replaces that comparison so a driver cannot read other employees' records.

**Tech Stack:** Next.js 16 App Router, TypeScript, Prisma v6 (MySQL), next-auth v4, Zod, Jest (ts-jest, node env).

**Spec:** `docs/superpowers/specs/2026-10-20-driver-role-design.md`

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `prisma/schema.prisma` | Modify (lines 13-18) | Add `driver` to `enum UserRole` |
| `lib/permissions.ts` | Modify | New permission, driver permission set, `ROLE_RANK`, `isSelfScopedRole()` |
| `lib/permissions.test.ts` | Modify | Cover driver permissions, rank, self-scope helper |
| `app/api/attendance/checkin/services.ts` | Modify (`enforceGeofence`, end of file) | Early-return on bypass permission |
| `app/api/attendance/checkin/geofence-bypass.test.ts` | Create | Isolated tests for the bypass (own mock of `@/lib/geofence`) |
| `app/api/attendance/checkin/route.ts` | Modify (line 23) | Pass `session.user.role` into `enforceGeofence` |
| `app/api/reports/route.ts` | Modify (line 49) | Use `isSelfScopedRole` |
| `app/api/reports/scope.test.ts` | Modify | Driver is pinned to own records |
| `lib/validation.ts` | Modify (lines 67, 76) | Accept `"driver"` in role enums |
| `lib/role-config.ts` | Modify | Driver badge + `ROLE_OPTIONS` entry |
| `components/layout/sidebar.tsx` | Modify (lines 175, 181, 187, 195, 207) | Driver sees the five user-level menus |
| `app/reports/hooks/use-reports.ts` | Modify (lines 122, 218) | Use `isSelfScopedRole` |
| `app/dashboard/kpi/page.tsx` | Modify (line 86) | Use `isSelfScopedRole` |
| `prisma/seed.ts` | Modify | Demo driver account |

`components/users/user-form-dialog.tsx` needs no change — its role `<Select>` renders `ROLE_OPTIONS` from `lib/role-config.ts`.

---

## Task 1: Add `driver` to the Prisma enum

**Files:**
- Modify: `prisma/schema.prisma:13-18`

There is no test for this task — it is a schema change the later tasks' tests depend on. `UserRole.driver` does not exist in the generated client until `prisma generate` runs, so this task must go first.

- [ ] **Step 1: Edit the enum**

In `prisma/schema.prisma`, change:

```prisma
enum UserRole {
  superadmin
  admin
  manager
  user
}
```

to:

```prisma
enum UserRole {
  superadmin
  admin
  manager
  driver
  user
}
```

- [ ] **Step 2: Push the schema and regenerate the client**

Run: `npm run db:push`

Expected: Prisma reports the `User` table altered, then `Your database is now in sync with your Prisma schema.` followed by `Generated Prisma Client`. Adding a value to a MySQL enum is additive — no existing row changes.

If the database is unreachable, run `npm run db:generate` instead so the TypeScript client gains `UserRole.driver`, and note that `db:push` still has to run before the app is used against a real database.

- [ ] **Step 3: Verify the generated client exposes the value**

Run: `grep -c "driver" node_modules/.prisma/client/index.d.ts`

Expected: a count of 1 or more. If it prints `0`, `prisma generate` did not pick up the change — rerun `npm run db:generate`.

- [ ] **Step 4: Commit**

```bash
git add prisma/schema.prisma
git commit -m "feat: add driver value to UserRole enum"
```

---

## Task 2: Permission, role set, rank, and self-scope helper

**Files:**
- Modify: `lib/permissions.ts`
- Test: `lib/permissions.test.ts`

- [ ] **Step 1: Write the failing tests**

In `lib/permissions.test.ts`, change the import on line 1 to include the new helper:

```typescript
import { Permission, hasPermission, isAdmin, isManagerOrAdmin, canAssignRole, isSelfScopedRole } from "./permissions"
```

Then append these blocks to the end of the file:

```typescript
describe("driver role", () => {
  it("may check in outside the office geofence", () => {
    expect(hasPermission(UserRole.driver, Permission.ABSENSI_BYPASS_GEOFENCE)).toBe(true)
  })

  it("is the only non-superadmin role that may bypass the geofence", () => {
    expect(hasPermission(UserRole.user, Permission.ABSENSI_BYPASS_GEOFENCE)).toBe(false)
    expect(hasPermission(UserRole.manager, Permission.ABSENSI_BYPASS_GEOFENCE)).toBe(false)
    expect(hasPermission(UserRole.admin, Permission.ABSENSI_BYPASS_GEOFENCE)).toBe(false)
    expect(hasPermission(UserRole.superadmin, Permission.ABSENSI_BYPASS_GEOFENCE)).toBe(true)
  })

  it("otherwise has exactly the permissions of a regular user", () => {
    expect(hasPermission(UserRole.driver, Permission.ABSENSI_CREATE)).toBe(true)
    expect(hasPermission(UserRole.driver, Permission.ABSENSI_READ)).toBe(true)
    expect(hasPermission(UserRole.driver, Permission.REPORT_READ)).toBe(true)
    expect(hasPermission(UserRole.driver, Permission.REPORT_EXPORT)).toBe(false)
    expect(hasPermission(UserRole.driver, Permission.USER_READ)).toBe(false)
    expect(hasPermission(UserRole.driver, Permission.SETTINGS_READ)).toBe(false)
    expect(hasPermission(UserRole.driver, Permission.ABSENSI_MANAGE)).toBe(false)
  })

  it("is not an admin or a manager", () => {
    expect(isAdmin(UserRole.driver)).toBe(false)
    expect(isManagerOrAdmin(UserRole.driver)).toBe(false)
  })

  it("ranks with regular users, so admins may assign it", () => {
    expect(canAssignRole(UserRole.admin, UserRole.driver)).toBe(true)
    expect(canAssignRole(UserRole.superadmin, UserRole.driver)).toBe(true)
  })
})

describe("isSelfScopedRole", () => {
  it("returns true for the roles that may only read their own records", () => {
    expect(isSelfScopedRole(UserRole.user)).toBe(true)
    expect(isSelfScopedRole(UserRole.driver)).toBe(true)
  })

  it("returns false for roles with org-wide read access", () => {
    expect(isSelfScopedRole(UserRole.manager)).toBe(false)
    expect(isSelfScopedRole(UserRole.admin)).toBe(false)
    expect(isSelfScopedRole(UserRole.superadmin)).toBe(false)
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest lib/permissions.test.ts`

Expected: FAIL. The suite fails to compile with `Property 'ABSENSI_BYPASS_GEOFENCE' does not exist on type 'typeof Permission'` and `has no exported member named 'isSelfScopedRole'`.

- [ ] **Step 3: Implement**

In `lib/permissions.ts`, add the permission at the end of the `Permission` enum. Change:

```typescript
  // Settings
  SETTINGS_READ = 'settings:read',
  SETTINGS_UPDATE = 'settings:update'
}
```

to:

```typescript
  // Settings
  SETTINGS_READ = 'settings:read',
  SETTINGS_UPDATE = 'settings:update',

  // Field work — check in from outside the office geofence
  ABSENSI_BYPASS_GEOFENCE = 'absensi:bypass-geofence'
}
```

Then change the `rolePermissions` map. Replace:

```typescript
const rolePermissions: Record<UserRole, Permission[]> = {
  superadmin: Object.values(Permission),
  admin: Object.values(Permission).filter(p => p !== Permission.ABSENSI_MANAGE),
  manager: [
```

with:

```typescript
const rolePermissions: Record<UserRole, Permission[]> = {
  superadmin: Object.values(Permission),
  admin: Object.values(Permission).filter(
    p => p !== Permission.ABSENSI_MANAGE && p !== Permission.ABSENSI_BYPASS_GEOFENCE
  ),
  manager: [
```

and insert the `driver` entry between `manager` and `user`. Replace:

```typescript
    Permission.SETTINGS_READ
  ],
  user: [
```

with:

```typescript
    Permission.SETTINGS_READ
  ],
  // Field staff: identical to `user`, plus the geofence exemption. Their read
  // scope stays their own records only — see isSelfScopedRole below.
  driver: [
    Permission.ABSENSI_CREATE,
    Permission.ABSENSI_READ,
    Permission.REPORT_READ,
    Permission.ABSENSI_BYPASS_GEOFENCE
  ],
  user: [
```

Add `driver` to the rank map. Replace:

```typescript
const ROLE_RANK: Record<UserRole, number> = {
  [UserRole.user]: 0,
```

with:

```typescript
const ROLE_RANK: Record<UserRole, number> = {
  [UserRole.user]: 0,
  [UserRole.driver]: 0,
```

Finally, append the helper to the end of the file:

```typescript
/**
 * Roles whose data scope is their own attendance records only.
 *
 * `driver` shares `user`'s scope — it differs solely in being allowed to check
 * in from outside the office geofence. Call sites that used to test
 * `role === UserRole.user` must use this instead, otherwise a driver falls
 * through to the manager/admin branch and reads every employee's records.
 */
export function isSelfScopedRole(role: UserRole): boolean {
  return role === UserRole.user || role === UserRole.driver
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest lib/permissions.test.ts`
Expected: PASS, every test in the file green.

- [ ] **Step 5: Commit**

```bash
git add lib/permissions.ts lib/permissions.test.ts
git commit -m "feat: grant driver role a geofence bypass permission"
```

---

## Task 3: Exempt bypass-holders from the check-in geofence

**Files:**
- Modify: `app/api/attendance/checkin/services.ts` (`enforceGeofence`, end of file)
- Modify: `app/api/attendance/checkin/route.ts:23`
- Create: `app/api/attendance/checkin/geofence-bypass.test.ts`

The existing `app/api/attendance/checkin/services.test.ts` is left untouched: it mocks `@/lib/prisma` but not `@/lib/geofence`, and these tests need `validateGeofence` mocked. A separate file keeps the two mock setups from fighting.

- [ ] **Step 1: Write the failing test**

Create `app/api/attendance/checkin/geofence-bypass.test.ts`:

```typescript
// app/api/attendance/checkin/geofence-bypass.test.ts
import { UserRole } from "@prisma/client"
import { validateGeofence } from "@/lib/geofence"
import { enforceGeofence, HttpError } from "./services"

jest.mock("next-auth")
jest.mock("@/lib/prisma", () => ({ prisma: {} }))
jest.mock("@/lib/geofence", () => ({
  validateGeofence: jest.fn(),
}))

const mockedValidateGeofence = validateGeofence as jest.Mock

// Somewhere far outside any plausible office radius.
const farAway = {
  latitude: -6.914744,
  longitude: 107.60981,
  address: "Jl. Asia Afrika, Bandung",
  accuracy: 20,
}

const officeFence = {
  config: { center: { latitude: -6.2, longitude: 106.8 }, radius: 100, requireLocation: true },
}

describe("enforceGeofence", () => {
  afterEach(() => {
    jest.clearAllMocks()
  })

  it("lets a driver check in from outside the office without consulting the geofence", async () => {
    await expect(enforceGeofence(farAway, UserRole.driver)).resolves.toBeUndefined()
    expect(mockedValidateGeofence).not.toHaveBeenCalled()
  })

  it("still blocks a regular user at the same coordinates", async () => {
    mockedValidateGeofence.mockResolvedValue({
      ...officeFence,
      withinGeofence: false,
      distance: 120543,
    })

    await expect(enforceGeofence(farAway, UserRole.user)).rejects.toThrow(HttpError)
    await expect(enforceGeofence(farAway, UserRole.user)).rejects.toMatchObject({
      status: 403,
    })
  })

  it("lets a regular user through when they are inside the fence", async () => {
    mockedValidateGeofence.mockResolvedValue({
      ...officeFence,
      withinGeofence: true,
      distance: 12,
    })

    await expect(enforceGeofence(farAway, UserRole.user)).resolves.toBeUndefined()
  })

  it("does not surface the 'office not configured' error to a driver", async () => {
    // validateGeofence throws 500 when requireLocation is on but no office
    // coordinates exist. A driver must never reach that call.
    mockedValidateGeofence.mockRejectedValue(new HttpError("office not configured", 500))

    await expect(enforceGeofence(farAway, UserRole.driver)).resolves.toBeUndefined()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest app/api/attendance/checkin/geofence-bypass.test.ts`

Expected: FAIL. `enforceGeofence` currently takes one argument, so ts-jest reports `Expected 1 arguments, but got 2`.

- [ ] **Step 3: Implement the bypass**

In `app/api/attendance/checkin/services.ts`, extend the first import. Change:

```typescript
import { type AbsensiRecord, Prisma, AttendanceStatus } from "@prisma/client"
```

to:

```typescript
import { type AbsensiRecord, Prisma, AttendanceStatus, UserRole } from "@prisma/client"
```

Add the permissions import after the existing `@/lib/business-hours` import. Change:

```typescript
import { getBusinessHoursConfig, computeLateStatus } from "@/lib/business-hours"
```

to:

```typescript
import { getBusinessHoursConfig, computeLateStatus } from "@/lib/business-hours"
import { hasPermission, Permission } from "@/lib/permissions"
```

Then change the head of `enforceGeofence` at the end of the file. Replace:

```typescript
/**
 * Verify the user's location is inside the configured office geofence.
 * Throws 403 if outside. Returns silently when geofence isn't configured.
 */
export async function enforceGeofence(checkInData: CheckInData) {
  const result = await validateGeofence({
```

with:

```typescript
/**
 * Verify the user's location is inside the configured office geofence.
 * Throws 403 if outside. Returns silently when geofence isn't configured.
 *
 * Roles holding ABSENSI_BYPASS_GEOFENCE (driver) work in the field and are
 * exempt. The early return happens before validateGeofence so they also skip
 * its 500 when requireLocation is on but no office coordinates are set. Their
 * coordinates and address are still recorded on the attendance row.
 */
export async function enforceGeofence(checkInData: CheckInData, userRole: UserRole) {
  if (hasPermission(userRole, Permission.ABSENSI_BYPASS_GEOFENCE)) return

  const result = await validateGeofence({
```

Leave the rest of the function body unchanged.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest app/api/attendance/checkin/geofence-bypass.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Pass the role in from the route**

In `app/api/attendance/checkin/route.ts`, change line 23:

```typescript
  await enforceGeofence(body)
```

to:

```typescript
  await enforceGeofence(body, session.user.role)
```

`session.user.role` is already typed `UserRole` (see `types/next-auth.d.ts`), so no cast is needed.

- [ ] **Step 6: Verify no other caller used the old signature**

Run: `npm run type-check`

Expected: exits 0. If another file calls `enforceGeofence`, the compiler names it — fix those call sites the same way, passing the caller's role.

- [ ] **Step 7: Commit**

```bash
git add app/api/attendance/checkin/services.ts app/api/attendance/checkin/route.ts app/api/attendance/checkin/geofence-bypass.test.ts
git commit -m "feat: let drivers check in outside the office geofence"
```

---

## Task 4: Keep drivers scoped to their own report data

**Files:**
- Modify: `app/api/reports/route.ts:49`
- Test: `app/api/reports/scope.test.ts`

This is the security half of the feature. Without it a driver hits the manager/admin branch of `buildReportsWhereClause` and can read any employee's records by passing `?userId=`.

- [ ] **Step 1: Write the failing tests**

In `app/api/reports/scope.test.ts`, replace the first test:

```typescript
  it("pins a regular user to their own records, ignoring the params they pass", () => {
    const where = buildReportsWhereClause(
      { user: { id: "self", role: UserRole.user } },
      query,
    )
    expect(where.userId).toBe("self")
    expect(where.user).toBeUndefined()
  })
```

with:

```typescript
  it.each([UserRole.user, UserRole.driver])(
    "pins %s to their own records, ignoring the params they pass",
    (role) => {
      const where = buildReportsWhereClause(
        { user: { id: "self", role } },
        query,
      )
      expect(where.userId).toBe("self")
      expect(where.user).toBeUndefined()
    },
  )
```

- [ ] **Step 2: Run the tests to verify the driver case fails**

Run: `npx jest app/api/reports/scope.test.ts`

Expected: FAIL on `pins driver to their own records...` — received `"someone-else"`, expected `"self"`. The `user` case still passes.

- [ ] **Step 3: Implement**

In `app/api/reports/route.ts`, add this to the imports at the top of the file:

```typescript
import { isSelfScopedRole } from "@/lib/permissions"
```

Then change line 49:

```typescript
  if (session.user.role === UserRole.user) {
    // Regular users can only see their own data — ignore all userId/department params.
```

to:

```typescript
  if (isSelfScopedRole(session.user.role)) {
    // Regular users and drivers can only see their own data — ignore all
    // userId/department params.
```

If `UserRole` is now unused in that file, ESLint's `--max-warnings 0` will flag the import; drop it from the import list in that case.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest app/api/reports/scope.test.ts`
Expected: PASS, every case including both `user` and `driver`.

- [ ] **Step 5: Commit**

```bash
git add app/api/reports/route.ts app/api/reports/scope.test.ts
git commit -m "fix: scope driver report queries to their own records"
```

---

## Task 5: Accept `driver` at the user-management API boundary

**Files:**
- Modify: `lib/validation.ts:67,76`

Without this, an admin picking "Driver" in the user form gets a 400 from Zod.

- [ ] **Step 1: Check whether a test already pins the accepted role values**

Run: `grep -n "role" app/api/users/services.test.ts`

If a test asserts the set of accepted roles, add `"driver"` to that assertion first and watch it fail. If no such test exists, this task has no test of its own — the manual check in Task 7 Step 3 covers it.

- [ ] **Step 2: Edit both enums**

In `lib/validation.ts` line 67, change:

```typescript
  role: z.enum(["superadmin", "admin", "manager", "user"]).default("user"),
```

to:

```typescript
  role: z.enum(["superadmin", "admin", "manager", "driver", "user"]).default("user"),
```

and line 76, change:

```typescript
  role: z.enum(["superadmin", "admin", "manager", "user"]),
```

to:

```typescript
  role: z.enum(["superadmin", "admin", "manager", "driver", "user"]),
```

- [ ] **Step 3: Verify**

Run: `npm run type-check`
Expected: exits 0.

- [ ] **Step 4: Commit**

```bash
git add lib/validation.ts
git commit -m "feat: accept driver role in user create/update schemas"
```

---

## Task 6: Show the driver role in the UI

**Files:**
- Modify: `lib/role-config.ts`
- Modify: `components/layout/sidebar.tsx` (lines 175, 181, 187, 195, 207)
- Modify: `app/reports/hooks/use-reports.ts:122,218`
- Modify: `app/dashboard/kpi/page.tsx:86`

- [ ] **Step 1: Add the driver badge config**

In `lib/role-config.ts`, insert a `driver` entry between `manager` and `user`. Change:

```typescript
  manager: {
    label: "Manager",
    className: "bg-amber-500/15 text-amber-300 border border-amber-500/30",
    ring: "ring-2 ring-amber-500/40",
    fallback: "bg-amber-500/20 text-amber-300",
  },
  user: {
```

to:

```typescript
  manager: {
    label: "Manager",
    className: "bg-amber-500/15 text-amber-300 border border-amber-500/30",
    ring: "ring-2 ring-amber-500/40",
    fallback: "bg-amber-500/20 text-amber-300",
  },
  driver: {
    label: "Driver",
    className: "bg-sky-500/15 text-sky-300 border border-sky-500/30",
    ring: "ring-2 ring-sky-500/40",
    fallback: "bg-sky-500/20 text-sky-300",
  },
  user: {
```

Then add it to the options list. Change:

```typescript
export const ROLE_OPTIONS = [
  { value: "user", label: roleConfig.user.label },
  { value: "manager", label: roleConfig.manager.label },
```

to:

```typescript
export const ROLE_OPTIONS = [
  { value: "user", label: roleConfig.user.label },
  { value: "driver", label: roleConfig.driver.label },
  { value: "manager", label: roleConfig.manager.label },
```

`components/users/user-form-dialog.tsx` renders `ROLE_OPTIONS`, so the form picker now offers Driver with no further change.

- [ ] **Step 2: Open the user-level menus to drivers**

In `components/layout/sidebar.tsx`, five `navigationItems` entries — `/dashboard`, `/dashboard/kpi`, `/attendance`, `/reports`, `/profile` — each end in:

```typescript
      roles: [UserRole.superadmin, UserRole.admin, UserRole.manager, UserRole.user]
```

Change each of those five to:

```typescript
      roles: [UserRole.superadmin, UserRole.admin, UserRole.manager, UserRole.driver, UserRole.user]
```

Do **not** touch the entries for `/users`, `/settings`, `/activity-logs`, `/settings/api-keys`, `/superadmin/attendance`, or `/superadmin/export` — those stay admin/superadmin only.

- [ ] **Step 3: Hide the org-wide report filters from drivers**

In `app/reports/hooks/use-reports.ts`, add to the imports at the top of the file:

```typescript
import { isSelfScopedRole } from "@/lib/permissions"
```

Change line 122:

```typescript
    const isRegularUser = session.user.role === UserRole.user
```

to:

```typescript
    const isRegularUser = isSelfScopedRole(session.user.role)
```

and the `canFilterOthers` memo near line 218:

```typescript
  const canFilterOthers = useMemo(() =>
    !!session && session.user.role !== UserRole.user,
    [session]
  )
```

to:

```typescript
  const canFilterOthers = useMemo(() =>
    !!session && !isSelfScopedRole(session.user.role),
    [session]
  )
```

Keep the `UserRole` import — the `canExport` memo just above still references `UserRole.superadmin` and `UserRole.manager`.

- [ ] **Step 4: Pin the driver's own id on KPI queries**

In `app/dashboard/kpi/page.tsx`, add to the imports:

```typescript
import { isSelfScopedRole } from "@/lib/permissions"
```

Change line 86:

```typescript
      if (session.role === UserRole.user) {
```

to:

```typescript
      if (isSelfScopedRole(session.role)) {
```

- [ ] **Step 5: Verify types and lint**

Run: `npm run type-check`
Expected: exits 0.

Run: `npm run lint`
Expected: exits 0 with no warnings. If `UserRole` became unused in `app/dashboard/kpi/page.tsx`, remove it from that file's import.

- [ ] **Step 6: Commit**

```bash
git add lib/role-config.ts components/layout/sidebar.tsx app/reports/hooks/use-reports.ts app/dashboard/kpi/page.tsx
git commit -m "feat: surface the driver role in nav, badges, and report filters"
```

---

## Task 7: Seed a demo driver and verify end to end

**Files:**
- Modify: `prisma/seed.ts`

- [ ] **Step 1: Add the demo account**

In `prisma/seed.ts`, append a third entry to `demoUsers`. Change:

```typescript
    {
      email: 'superadmin@demo.com',
      password: hashedPassword,
      name: 'Super Admin',
      role: 'superadmin' as const,
      department: 'IT',
      position: 'Super Administrator',
      phone: '+62-811-0000-0000',
      isActive: true,
    },
  ]
```

to:

```typescript
    {
      email: 'superadmin@demo.com',
      password: hashedPassword,
      name: 'Super Admin',
      role: 'superadmin' as const,
      department: 'IT',
      position: 'Super Administrator',
      phone: '+62-811-0000-0000',
      isActive: true,
    },
    {
      email: 'driver@demo.com',
      password: hashedPassword,
      name: 'Driver Demo',
      role: 'driver' as const,
      department: 'Operations',
      position: 'Driver',
      phone: '+62-813-1111-2222',
      isActive: true,
    },
  ]
```

- [ ] **Step 2: Run the full automated suite**

Run: `npm test`

Expected: all suites pass, including `lib/permissions.test.ts`, `app/api/attendance/checkin/geofence-bypass.test.ts`, `app/api/attendance/checkin/services.test.ts`, and `app/api/reports/scope.test.ts`.

Run: `npm run lint`
Expected: exits 0 with no warnings.

Run: `npm run type-check`
Expected: exits 0.

- [ ] **Step 3: Manual verification against the running app**

Run: `npm run db:seed`

Expected: a line reading `✅ Created/Updated user: Driver Demo (driver@demo.com) - Role: driver`.

Run: `npm run dev` (port 3004). If routes 404 with Next's own error page, run `npm run clean` first — see CLAUDE.md.

Then check, in order:

1. Sign in as `superadmin@demo.com` / `password123`, open `/settings`, set the office coordinates to somewhere far from your real location, and turn `requireLocation` on. Open `/users`: the role picker lists **Driver**, and the Driver Demo row shows a sky badge.
2. Sign in as `driver@demo.com` / `password123`. The sidebar shows Dashboard, KPI, Absensi, Laporan, Profil — and none of Users, Settings, Activity Logs, API Keys, or the Superadmin items.
3. Check in from `/attendance`. Expected: `Check-in berhasil`, no 403, and the stored address/coordinates match your actual position.
4. Open `/reports` as the driver. Expected: only the driver's own records, no department or employee picker, no export button.
5. Sign in as a `user`-role account from the same location and check in. Expected: 403 with `Anda berada di luar area kantor (…m dari kantor). Check-in tidak diizinkan.`

- [ ] **Step 4: Commit**

```bash
git add prisma/seed.ts
git commit -m "chore: seed a demo driver account"
```

---

## Out of scope

Per the spec, this plan deliberately does not add: an "outside office" flag or badge on `AbsensiRecord`, per-driver work locations or radii, geofence checks on check-out (none exist today), or report-export access for drivers.

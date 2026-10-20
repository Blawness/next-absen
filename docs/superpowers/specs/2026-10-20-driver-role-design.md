# Role `driver` — Absen di Luar Wilayah Kantor

**Tanggal:** 2026-10-20
**Status:** Disetujui

## Masalah

Semua check-in melewati `enforceGeofence()` dan ditolak (403) bila berada di luar
radius kantor. Karyawan lapangan — driver — bekerja di luar kantor sepanjang hari
sehingga tidak pernah bisa melakukan check-in.

## Keputusan

Tambah role baru `driver` dengan kewenangan identik `user`, ditambah satu
pengecualian: check-in diizinkan dari lokasi mana pun.

Pengecualian diekspresikan sebagai **permission** (`ABSENSI_BYPASS_GEOFENCE`),
bukan pengecekan nama role, agar konsisten dengan `lib/permissions.ts` yang sudah
dipakai di seluruh service dan agar bisa diberikan ke role lain tanpa mengubah
logika check-in.

Tidak ada perubahan pada `AbsensiRecord`. Audit lokasi mengandalkan
`checkInLatitude` / `checkInLongitude` / `checkInAddress` yang sudah tersimpan
untuk setiap check-in.

## Perubahan

### 1. Schema — `prisma/schema.prisma`

Tambah `driver` ke `enum UserRole`. Penambahan nilai enum bersifat aditif di
MySQL, jadi `npm run db:push` tidak memengaruhi data yang ada.

### 2. Permission — `lib/permissions.ts`

- `Permission.ABSENSI_BYPASS_GEOFENCE = 'absensi:bypass-geofence'`
- `rolePermissions.driver = [ABSENSI_CREATE, ABSENSI_READ, REPORT_READ, ABSENSI_BYPASS_GEOFENCE]`
- `admin` dikecualikan dari permission baru: filter menjadi semua kecuali
  `ABSENSI_MANAGE` **dan** `ABSENSI_BYPASS_GEOFENCE`. `manager` dan `user` tidak
  berubah. `superadmin` tetap memperoleh semua permission via `Object.values()`.
- `ROLE_RANK.driver = 0` (setara `user`) → hanya pemegang `USER_CREATE`
  (admin/superadmin) yang bisa membuat atau menugaskan role ini.
- Helper baru `isSelfScopedRole(role)` → `true` untuk `user` dan `driver`.
  Dipakai menggantikan perbandingan `role === UserRole.user` (lihat §5).

### 3. Penegakan geofence — `app/api/attendance/checkin/services.ts`

`enforceGeofence(checkInData, userRole)` melakukan early-return bila
`hasPermission(userRole, ABSENSI_BYPASS_GEOFENCE)`. Return terjadi **sebelum**
`validateGeofence()` dipanggil, sehingga driver juga tidak terkena error 500
"lokasi kantor belum dikonfigurasi" ketika `requireLocation` aktif tanpa
koordinat kantor.

`app/api/attendance/checkin/route.ts` meneruskan `session.user.role`.

Yang tetap berlaku untuk driver:

- `validateLocationData()` — lat/long/accuracy wajib ada, `accuracy <= 5000`
- Koordinat dan alamat tetap disimpan di record
- Status `late` / `present` tetap dihitung dari business hours
- Batas satu record per hari (`@@unique([userId, date])`)

Check-out tidak memiliki pengecekan geofence, jadi tidak ada perubahan di sana.

### 4. Validasi input — `lib/validation.ts`

Tambah `"driver"` pada dua `z.enum([...])` role (skema create dan update user).

### 5. Scope data — perbaikan wajib

Empat lokasi memakai `role === UserRole.user` untuk menyatakan "hanya data
sendiri". Tanpa perubahan, `driver` jatuh ke cabang manager/admin:

| Lokasi | Dampak bila tidak diubah |
|---|---|
| `app/api/reports/route.ts:49` | **Driver bisa membaca record semua karyawan** |
| `app/reports/hooks/use-reports.ts:122` | Filter laporan muncul seolah driver punya akses luas |
| `app/reports/hooks/use-reports.ts:218` | Query daftar user ikut dijalankan |
| `app/dashboard/kpi/page.tsx:86` | Kontrol scope KPI ditampilkan |

Keempatnya memakai `isSelfScopedRole(session.user.role)`.

`app/api/kpi/[period]/services.ts` sudah aman: scope default-nya `"user"` untuk
role apa pun di luar admin/superadmin/manager. `/api/reports/export`,
`/api/users/*`, `/api/settings/*`, `/api/activity-logs`, dan rute superadmin
memakai allowlist role eksplisit, jadi driver otomatis tertolak.

### 6. UI

- `lib/role-config.ts`: entry `driver` (label "Driver", badge sky) dan satu item
  di `ROLE_OPTIONS` (urutan: user, driver, manager, admin, superadmin)
- `components/layout/sidebar.tsx`: `UserRole.driver` ditambahkan ke lima menu
  yang terbuka untuk `UserRole.user` — Dashboard, KPI, Absensi, Laporan, Profil.
  Menu Users / Settings / Activity Logs / API Keys / Superadmin tidak diubah.

### 7. Seed — `prisma/seed.ts`

Satu akun driver demo mengikuti pola akun demo yang ada.

## Tes

Ditulis sebelum implementasi (TDD):

- `lib/permissions.test.ts`
  - `driver` memiliki `ABSENSI_BYPASS_GEOFENCE`; `user`, `manager`, `admin` tidak
  - `driver` memiliki permission yang sama dengan `user` selain itu
  - `isSelfScopedRole` → true untuk `user` & `driver`, false untuk sisanya
  - `canAssignRole(manager, driver)` konsisten dengan rank 0
- `app/api/attendance/checkin/services.test.ts`
  - `enforceGeofence` lolos untuk `driver` pada koordinat jauh di luar radius
  - `enforceGeofence` tetap melempar 403 untuk `user` pada koordinat yang sama
  - `enforceGeofence` tidak melempar 500 untuk `driver` ketika lokasi kantor
    belum dikonfigurasi dan `requireLocation` aktif
- `app/api/reports/scope.test.ts`
  - `buildReportsWhereClause` mengunci `where.userId` ke id driver dan
    mengabaikan parameter `userId` / `department`

Verifikasi akhir: `npm test`, `npm run lint`, `npm run type-check`.

## Yang tidak dikerjakan

- Tidak ada field atau badge "Luar Kantor" di `AbsensiRecord` maupun laporan
- Tidak ada radius khusus atau daftar lokasi kerja per driver
- Tidak ada pengecekan geofence pada check-out (saat ini tidak ada)
- Role `driver` tidak mendapat akses export laporan

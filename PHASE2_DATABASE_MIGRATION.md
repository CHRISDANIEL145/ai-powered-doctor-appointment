# Phase 2 Database Migration & Index Guide

**Target Database:** MongoDB (`prescripto`)  
**Compatibility:** Works on **standalone MongoDB** as well as **replica sets** (does not require multi-document transactions).

---

## 1. Schema Changes (Backward-Compatible)

### `appointments` (`backend/models/appointmentModel.js`)
Added optional/defaulted fields—existing appointment documents remain valid without mandatory backfill:

| Field | Type | Default | Purpose |
|---|---|---|---|
| `cancelledBy` | `String` (`'patient' \| 'doctor' \| 'admin' \| null`) | `null` | Records which role cancelled the appointment |
| `cancelledAt` | `Date` | `null` | Timestamp of cancellation |
| `razorpayOrderId` | `String` | `null` | Binds the Razorpay order to the appointment |
| `razorpayPaymentId` | `String` | `null` | Stores verified Razorpay payment ID |
| `paidAt` | `Date` | `null` | Timestamp of verified payment |
| `idempotencyKey` | `String` | `null` | Enables safe booking retries per user |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Auto | Standard record timestamps |

### `doctors` (`backend/models/doctorModel.js`)
- Added `{ timestamps: true }` (`createdAt`, `updatedAt`).
- Standardized newly booked `slots_booked.<D_M_YYYY>` entries to canonical 24-hour `"HH:MM"` strings (e.g., `"14:30"`). Legacy 12-hour strings (e.g., `"02:30 PM"`) remain recognized during overlap checks and slot release via `getSlotTimeAliases()`.

---

## 2. Required Indexes

### `appointments` Collection
1. **`unique_active_doctor_slot`** (Partial Unique Index — **Critical for Concurrency**):
   ```js
   db.appointments.createIndex(
     { docId: 1, slotDate: 1, slotTime: 1 },
     { unique: true, partialFilterExpression: { cancelled: false }, name: "unique_active_doctor_slot" }
   )
   ```
2. **`unique_user_idempotency_key`** (Partial Unique Index):
   ```js
   db.appointments.createIndex(
     { userId: 1, idempotencyKey: 1 },
     { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } }, name: "unique_user_idempotency_key" }
   )
   ```
3. **Query Indexes**:
   - `{ userId: 1, date: -1 }`
   - `{ docId: 1, date: -1 }`
   - `{ date: -1 }`

### `doctors` Collection
- `{ speciality: 1, available: 1 }`
- Existing unique index on `{ email: 1 }`

---

## 3. Backup Requirements (Mandatory Before Migration)

Always take a full database backup before creating unique indexes on an existing database:

```powershell
# Example using MongoDB Database Tools (mongodump)
mongodump --uri="mongodb://localhost:27017/prescripto" --out="backups/prescripto-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
```

---

## 4. Migration Instructions (For Existing Non-Empty Databases)

If migrating an existing `prescripto` database that may contain pre-Phase-2 duplicate active bookings or 12-hour `slotTime` strings:

### Step 1: Check for Existing Duplicate Active Appointments
```js
// Run in mongosh against prescripto
db.appointments.aggregate([
  { $match: { cancelled: false } },
  { $group: {
      _id: { docId: "$docId", slotDate: "$slotDate", slotTime: "$slotTime" },
      count: { $sum: 1 },
      ids: { $push: "$_id" }
  }},
  { $match: { count: { $gt: 1 } } }
]);
```
Resolve or cancel any duplicate active records before creating the partial unique index (otherwise index creation will fail with `E11000`).

### Step 2: (Optional) Normalize Legacy 12-Hour `slotTime` Values
New code handles legacy `"hh:mm AM/PM"` entries in `slots_booked` gracefully, so rewriting existing documents is optional. If normalizing historical `appointments.slotTime`, convert `"02:30 PM"` -> `"14:30"` during a maintenance window after verifying no collisions.

### Step 3: Build Indexes
Mongoose automatically builds schema indexes when connected in development (`autoIndex: true`), or create them explicitly in `mongosh`:
```js
db.appointments.createIndex(
  { docId: 1, slotDate: 1, slotTime: 1 },
  { unique: true, partialFilterExpression: { cancelled: false }, name: "unique_active_doctor_slot" }
);
db.appointments.createIndex(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } }, name: "unique_user_idempotency_key" }
);
db.appointments.createIndex({ userId: 1, date: -1 });
db.appointments.createIndex({ docId: 1, date: -1 });
db.appointments.createIndex({ date: -1 });
db.doctors.createIndex({ speciality: 1, available: 1 });
```

### Step 4: Optional Local Single-Node Replica Set (Only If Multi-Document Transactions Are Needed Later)
Phase 2 atomic booking and cancellation work on **standalone MongoDB** without transactions. If future phases require multi-document transactions locally on Windows:
1. Back up existing `data/db` with `mongodump`.
2. Start `mongod` with `--replSet rs0` pointing to the existing `--dbpath`.
3. Run `rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] })` once in `mongosh` (this preserves existing database data).

---

## 5. Rollback Instructions

1. **Drop new indexes** (if rolling back to Phase 1 code):
   ```js
   db.appointments.dropIndex("unique_active_doctor_slot");
   db.appointments.dropIndex("unique_user_idempotency_key");
   db.appointments.dropIndex("userId_1_date_-1");
   db.appointments.dropIndex("docId_1_date_-1");
   db.appointments.dropIndex("date_-1");
   db.doctors.dropIndex("speciality_1_available_1");
   ```
2. **Switch Git branch back to baseline** (no destructive data migration is needed because all added fields are optional/nullable):
   ```powershell
   git checkout main
   ```
3. **Restore from `mongodump` backup** if reverting test or data state:
   ```powershell
   mongorestore --uri="mongodb://localhost:27017/prescripto" --drop "backups/<snapshot-folder>/prescripto"
   ```

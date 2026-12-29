# Phase 2 Changelog — Core Stabilization, Bug Fixes & Appointment Integrity

**Branch:** `phase-2/core-stabilization`  
**Base Commit:** `b984d29d8f1db0bd480f4c8cf7d9bfb2a113ca64` (`main`)

---

## Summary of Decisions

- **Stripe Payment Path Disabled (Frontend)**: `frontend/src/pages/MyAppointments.jsx` and `frontend/src/pages/Verify.jsx` previously called `/api/user/payment-stripe` and `/api/user/verifyStripe`, which do not exist in `backend/`. Per Phase 2 scope, rather than introducing a new payment provider, the broken Stripe checkout button is rendered as disabled (`Unavailable`) and `/verify` redirects cleanly to `/my-appointments` while preserving and hardening Razorpay.
- **No Unnecessary Rewrites**: Preserved the existing React frontends (`frontend/`, `admin/`), Express 5 + Mongoose backend (`backend/`), MongoDB schema conventions, and FastAPI AI service (`ai_service/`).

---

## Changed, Added, and Renamed Files

### Backend (`backend/`)

1. **`backend/middleware/authAdmin.js`** *(renamed from `backend/middleware/authadmin.js`)*
   - **Original Problem:** Lowercase filename `authadmin.js` mismatched `authAdmin.js` import in `adminRoute.js` (breaks on Linux); token check only verified `isAdmin === true` without explicit `role` claim.
   - **Implemented Correction:** Renamed to `authAdmin.js`, added `Bearer` header fallback, enforced `decoded.role === 'admin' && decoded.isAdmin === true`, attached `req.admin`, and ensured `401` (missing/invalid/expired) and `403` (wrong role).

2. **`backend/middleware/authDoctor.js`**
   - **Original Problem:** Returned HTTP `200` on missing/invalid tokens and lacked `role` and `ObjectId` validation, allowing cross-role patient tokens to pass signature verification.
   - **Implemented Correction:** Enforced `decoded.role === 'doctor'` and `mongoose.Types.ObjectId.isValid(decoded.id)`, returning `401` for missing/expired/invalid tokens and `403` for non-doctor tokens.

3. **`backend/middleware/authUser.js`**
   - **Original Problem:** Returned HTTP `200` on missing/invalid tokens and lacked `role` and `ObjectId` validation, allowing cross-role doctor tokens to pass signature verification.
   - **Implemented Correction:** Enforced `decoded.role === 'patient'` and `mongoose.Types.ObjectId.isValid(decoded.id)`, returning `401` for missing/expired/invalid tokens and `403` for non-patient tokens.

4. **`backend/middleware/multer.js`**
   - **Original Problem:** Stored files to non-existent relative `'backend/uploads/'` using `file.originalname` (path traversal risk), had no file size or MIME restrictions, and never cleaned up temporary files.
   - **Implemented Correction:** Switched temp storage to `path.join(os.tmpdir(), 'prescripto-uploads')` with `crypto.randomUUID()` filenames and MIME-derived extensions, enforced 5 MB max file size and image MIME allowlist (`jpeg`, `jpg`, `png`, `webp`), and added `validateImageSignature` (magic-byte check for JPEG/PNG/WebP) and `safeUnlink` cleanup helper.

5. **`backend/models/appointmentModel.js`**
   - **Original Problem:** No uniqueness constraint preventing concurrent double-booking, no idempotency key support, and no cancellation/payment audit fields or timestamps.
   - **Implemented Correction:** Added optional backward-compatible fields (`cancelledBy`, `cancelledAt`, `razorpayOrderId`, `razorpayPaymentId`, `paidAt`, `idempotencyKey`), `{ timestamps: true }`, partial unique index `unique_active_doctor_slot` on `{ docId: 1, slotDate: 1, slotTime: 1 }` (`partialFilterExpression: { cancelled: false }`), partial unique index `unique_user_idempotency_key`, and query indexes on `{ userId, date }`, `{ docId, date }`, `{ date }`.

6. **`backend/models/doctorModel.js`**
   - **Original Problem:** Lacked timestamps and specialty/availability index.
   - **Implemented Correction:** Added `{ timestamps: true }` and compound index `{ speciality: 1, available: 1 }`.

7. **`backend/services/appointmentService.js`** *(new)*
   - **Original Problem:** Booking and cancellation logic was duplicated and non-atomic across user, doctor, and admin controllers.
   - **Implemented Correction:** Created shared service providing:
     - `normalizeSlotTime`, `getSlotTimeAliases`, `validateBookingSlot` (calendar validation, clinic hours `10:00–20:30` in 30-min steps, past/expired slot rejection, 30-day advance limit).
     - `bookAppointmentAtomic`: idempotency check, atomic `doctorModel.findOneAndUpdate` reservation (`$nin: aliases` + `$addToSet`), `appointmentModel.create` backed by `unique_active_doctor_slot`, and safe compensation rollback that never deletes another active booking's slot.
     - `cancelAppointmentAtomic`: role/ownership validation, atomic `cancelled: false -> true` transition preventing double-cancellation, and safe `$pull` slot release only when no other active appointment holds the slot.

8. **`backend/controllers/adminController.js`**
   - **Original Problem:** `addDoctor` failed with `ReferenceError: name is not defined` (missing `req.body` destructuring), lacked field/image/duplicate checks, did not clean up temp files, `appointmentCancel` did not release `slots_booked`, `adminDashboard` loaded all collections into RAM, and `loginAdmin` lacked missing-field validation and `role: 'admin'`.
   - **Implemented Correction:** Added full validation + `safeUnlink` in `finally` for `addDoctor` (`400`/`409`/`201`), added `role: 'admin'` to `loginAdmin`, delegated `appointmentCancel` to `cancelAppointmentAtomic`, and replaced full-collection loads in `adminDashboard` with `Promise.all([countDocuments, ... , limit(5)])`.

9. **`backend/controllers/doctorController.js`**
   - **Original Problem:** `loginDoctor` lacked `role`/`expiresIn` and returned `200` on invalid credentials; `changeAvailability` assumed `req.doctor.docId` (crashing on admin calls); `appointmentCancel` did not release slots and returned wrong error text; `updateDoctorProfile` ignored `about`.
   - **Implemented Correction:** Added `role: 'doctor'` + `expiresIn` + `401` to `loginDoctor`; updated `changeAvailability` to support `req.admin` (`req.body.docId`) and `req.doctor` (self-only, returning `403` on cross-doctor `docId`); delegated `appointmentCancel` to `cancelAppointmentAtomic`; fixed `appointmentComplete` atomic update and error codes; enabled validated `about` updates in `updateDoctorProfile`.

10. **`backend/controllers/userController.js`**
    - **Original Problem:** `registerUser`/`loginUser` lacked `role`/`expiresIn`, `409`/`401` status codes, and email normalization; `updateProfile` crashed on invalid JSON and left temp files; `bookAppointment` had race conditions; `listAppointment` filtered out cancelled appointments; `paymentRazorpay`/`verifyRazorpay` lacked ownership checks, HMAC-SHA256 verification, amount/currency validation, and duplicate-verification prevention.
    - **Implemented Correction:** Added `role: 'patient'` + `expiresIn` + proper HTTP status codes; hardened `updateProfile` with `validateImageSignature` + `safeUnlink`; delegated booking/cancellation to `appointmentService.js`; returned full appointment history in `listAppointment`; implemented HMAC-SHA256 signature verification (`crypto.timingSafeEqual`), ownership checks, amount/currency checks, `razorpayOrderId` binding, and atomic `payment: false -> true` update in `verifyRazorpay`.

11. **`backend/controllers/aiController.js`**
    - **Original Problem:** Trusted client-supplied `req.body.userId` instead of authenticated `req.user.id`.
    - **Implemented Correction:** Derived `userId` strictly from `req.user.id` in `chatWithAI`, `analyzeSymptoms`, and `submitFeedback`.

12. **`backend/routes/adminRoute.js` & `backend/routes/userRoute.js`**
    - **Original Problem:** `adminRoute.js` imported `../middleware/authAdmin.js` while file was `authadmin.js`; `userRoute.js` ran `upload.single('image')` before `authUser` on `/update-profile`.
    - **Implemented Correction:** Fixed `authAdmin.js` casing and placed `authUser` before `upload.single('image')` in `userRoute.js`.

13. **`backend/app.js` & `backend/server.js`**
    - **Original Problem:** Express app was tightly coupled to `server.js` startup, lacking Multer JSON error handling and testability.
    - **Implemented Correction:** Extracted `createApp()` into `backend/app.js` with Multer/JSON error handling (`413` for oversized uploads, `400` for invalid uploads); updated `backend/server.js` to use `createApp()`.

14. **`backend/package.json` & `backend/tests/phase2.test.js`** *(new test)*
    - **Original Problem:** `axios` was an undeclared phantom dependency; `"test"` script was a stub failing with exit 1.
    - **Implemented Correction:** Added `axios` to `dependencies`, `supertest` and `mongodb-memory-server` to `devDependencies`, set `"test": "node --test tests/*.test.js"`, and added comprehensive integration/concurrency test suite.

15. **`backend/scripts/seed.js` & `backend/scripts/updateDoctorImages.js`**
    - **Original Problem:** `seed.js` unconditionally ran `deleteMany({})` on `doctors` and `users`; `updateDoctorImages.js` used invalid placeholder `_id` strings without confirmation or production guard.
    - **Implemented Correction:** Added `NODE_ENV === 'production'` rejection, sanitized target database display, `--confirm-destroy` / `--confirm` CLI flags, and `ObjectId.isValid` guards.

---

### Patient Frontend (`frontend/`)

16. **`frontend/src/pages/Appointment.jsx`**
    - **Original Problem:** Empty slot day caused `TypeError` on `docSlots[slotIndex][0].datetime`; `docSlots.length && ...` rendered `0`; `toLocaleTimeString` produced locale-dependent slot keys.
    - **Implemented Correction:** Generated deterministic canonical 24h `time` keys (`"10:00"`–`"20:30"`) with formatted 12h labels, filtered out empty days, added `isBooking` state + `Idempotency-Key` header, and surfaced backend error messages.

17. **`frontend/src/pages/MyAppointments.jsx`**
    - **Original Problem:** Off-by-one month bug (`months[Number(dateArray[1])]`); broken Stripe payment button calling missing backend endpoint; Razorpay verification omitted `razorpay_payment_id` and `razorpay_signature` explicitly and lacked loading/disabled guards.
    - **Implemented Correction:** Fixed month index (`Number(dateArray[1]) - 1`), formatted 24h times for display, disabled the broken Stripe button (`Unavailable`), forwarded full Razorpay signature payload (`razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`), and added `isLoading`/`busyId` guards.

18. **`frontend/src/pages/Verify.jsx`**
    - **Original Problem:** Comma operator bug `if (token, appointmentId, success)` and call to non-existent `/api/user/verifyStripe`.
    - **Implemented Correction:** Replaced with `if (token && appointmentId && success)` and redirected cleanly to `/my-appointments` with notice that Stripe is disabled.

19. **`frontend/src/context/AppContext.jsx`, `frontend/src/components/Navbar.jsx`, `frontend/src/pages/MyProfile.jsx`**
    - **Original Problem:** `Navbar.jsx` called `setToken(false)` on logout; `AppContext.jsx` left expired tokens in `localStorage`; `MyProfile.jsx` hid backend validation errors.
    - **Implemented Correction:** Standardized `setToken('')` + `setUserData(false)`, auto-cleared invalid `401`/`403` tokens, and surfaced `error.response?.data?.message`.

20. **`frontend/vite.config.js`, `frontend/package.json`, `frontend/src/tests/phase2.test.jsx`** *(new test)*
    - Added Vitest + jsdom configuration and UI workflow tests.

---

### Admin & Doctor Panel (`admin/`)

21. **`admin/src/context/AppContext.jsx`** *(renamed from `admin/src/context/Appcontext.jsx`)*
    - **Original Problem:** Lowercase filename `Appcontext.jsx` mismatched page imports (`AppContext`); off-by-one month bug in `slotDateFormat`; `calculateAge` returned `NaN` for `'Not Selected'`.
    - **Implemented Correction:** Standardized filename to `AppContext.jsx`, fixed month index (`Number(dateArray[1]) - 1`), added `formatSlotTime`, and guarded `calculateAge`.

22. **`admin/src/main.jsx` & `admin/src/App.jsx`**
    - **Original Problem:** `main.jsx` imported `./context/Appcontext.jsx`; `App.jsx` imported `./pages/Admin/*` (capital `A`) instead of `./pages/admin/*` and rendered a blank `<></>` on `/`.
    - **Implemented Correction:** Fixed exact case-sensitive imports and redirected `/` to `/admin-dashboard` or `/doctor-dashboard`.

23. **`admin/src/context/AdminContext.jsx`, `admin/src/context/DoctorContext.jsx`, `admin/src/pages/Login.jsx`**
    - **Original Problem:** `Login.jsx` lacked `try/catch`; contexts hid HTTP `4xx` error messages and didn't refresh `dashData` on admin cancellation or clear state on doctor logout.
    - **Implemented Correction:** Added `try/catch` to `Login.jsx`, surfaced `error.response?.data?.message`, refreshed dashboard on admin cancellation, and cleared doctor state on logout.

24. **`admin/src/pages/admin/AddDoctor.jsx`, `AllAppointments.jsx`, `Dashboard.jsx`**
    - **Original Problem:** `AddDoctor.jsx` omitted `"7 Year"` option and logged doctor password to browser console (`formData.forEach`); `AllAppointments.jsx` and `Dashboard.jsx` lacked optional chaining and 24h time formatting.
    - **Implemented Correction:** Added `"7 Year"`, removed password `console.log`, and added safe property access + `formatSlotTime`.

25. **`admin/src/pages/doctor/DoctorAppointments.jsx`, `DoctorDashboard.jsx`, `DoctorProfile.jsx`**
    - **Original Problem:** `DoctorAppointments.jsx` rendered 0-based `#` index; `DoctorProfile.jsx` coerced fees inconsistently and called `setIsEdit(false)` even on API failure.
    - **Implemented Correction:** Changed `#` to `index + 1`, formatted `slotTime`, and fixed `DoctorProfile.jsx` state handling.

26. **`admin/vite.config.js`, `admin/package.json`, `admin/src/tests/phase2.test.jsx`** *(new test)*
    - Added Vitest + jsdom configuration and admin UI workflow tests.

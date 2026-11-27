# Security Specification — SAGAR SETU Firestore Rules

## 1. Data Invariants
1. Every document ID must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
2. Users cannot self-assign `role: "admin"` during profile creation or escalate their own `role` on profile update.
3. Cargo documents must belong to `ownerId == request.auth.uid`, have positive `weightTonnes` and `volumeM3`, and cannot bypass `isHazardous` or be mutated into booked states by unauthenticated callers.
4. Vessel documents must belong to `operatorId == request.auth.uid`.
5. Voyage documents must reference an existing vessel owned by `operatorId == request.auth.uid`.
6. Booking documents can only be created by the voyage operator or admin, and only accepted/rejected by the cargo owner (`ownerId == request.auth.uid`) or updated for loading readiness by a port operator or admin.
7. Port records can only be updated by verified port operators or admins.
8. Terminal states (`Delivered`, `Completed`, `Rejected`, `Cancelled`) are locked against non-admin mutations.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/cargo/c1` -> Denied (`request.auth == null`).
2. User creating `/users/u1` with `{ role: "admin" }` -> Denied (privilege escalation blocked).
3. User updating `/users/u1` to change `role` from `"cargo_owner"` to `"vessel_operator"` -> Denied.
4. Cargo owner reading another user's `/users/other_uid` PII document -> Denied.
5. Unverified email user writing `/cargo/c1` -> Denied (`email_verified != true`).
6. Creating `/cargo/c1` with `ownerId: "someone_else"` -> Denied (identity spoofing).
7. Creating `/cargo/c1` with extra shadow field `{ isApprovedOverride: true }` -> Denied (`hasOnly` check).
8. Creating `/cargo/with_1500_char_invalid_id...` -> Denied (`isValidId` path guard).
9. Creating `/cargo/c1` with `weightTonnes: -50` -> Denied (numeric boundary check).
10. Updating `/bookings/b1` as an unrelated user -> Denied (not owner, operator, or port operator).
11. Updating `/bookings/b1` after `status == "Delivered"` -> Denied (terminal state lock).
12. Creating `/voyages/v1` referencing non-existent `vesselId: "fake_vessel"` -> Denied (`exists()` check).

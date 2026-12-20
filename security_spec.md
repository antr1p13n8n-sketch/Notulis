# Security Specification — Notula Firestore Rules

## 1. Data Invariants
1. A `UserProfile` at `/users/{userId}` can only be read or written by the verified authenticated user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. A `MeetingNote` at `/users/{userId}/meetings/{meetingId}` belongs strictly to `userId` (`ownerId == userId == request.auth.uid`) and must have `ownerId` and `createdAt` immutable after creation.
3. A `LocationReminder` at `/users/{userId}/locationReminders/{reminderId}` belongs strictly to `userId` (`ownerId == userId == request.auth.uid`), with `latitude` in `[-90, 90]`, `longitude` in `[-180, 180]`, `radiusMeters` in `[50, 50000]`, and `triggerOn` in `['arrive', 'leave']`.
4. All document IDs (`userId`, `meetingId`, `reminderId`) must match `^[a-zA-Z0-9_-]+$` and `size() <= 128`.
5. All `createdAt` and `updatedAt` fields must equal `request.time` on create, and `updatedAt` must equal `request.time` on update.
6. Every write enforces strict key allowlists (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update) to prevent shadow/ghost fields.

## 2. Dirty Dozen Attack Payloads (All Must Return PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/uid1/meetings/m1`.
2. Authenticated user `uid2` reading or listing `/users/uid1/meetings`.
3. Authenticated user with `email_verified == false` writing `/users/uid1`.
4. Spoofed `ownerId`: `uid1` creating `/users/uid1/meetings/m1` with `ownerId: "uid2"`.
5. Ghost field injection: `uid1` creating a `MeetingNote` with extra field `isAdmin: true`.
6. Path ID poisoning: `uid1` creating `/users/uid1/meetings/invalid id with spaces and $$$`.
7. Resource exhaustion: `uid1` writing `encryptedPayload` > 750,000 bytes or `title` > 160 chars.
8. Client timestamp forgery: `uid1` creating a meeting with `createdAt` set to a custom timestamp instead of `request.time`.
9. Immutable field tampering: `uid1` updating `ownerId` or `createdAt` on an existing `MeetingNote`.
10. Invalid geofence coordinates: `uid1` creating a `LocationReminder` with `latitude: 120` or `radiusMeters: 5`.
11. Invalid `triggerOn` enum: `uid1` creating a `LocationReminder` with `triggerOn: "delete"`.
12. Cross-user profile snooping: `uid2` reading `/users/uid1` containing user email PII.

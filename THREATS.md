# LOCKDOC: Threat Notes

These notes come from reading the code in the zip (`server.ts`, `server/security.ts`, `server/db.ts`, `server/realtime.ts` and the React client). I did not run the app, so everything below comes from the source, not from live tests. Line numbers are approximate.

The app stores files for a handful of users and promises five things: nobody gets a file they weren't given, revoke is instant, view and download are different permissions, only owners manage sharing, and the audit trail can't be quietly rewritten. The notes below go through who might attack that, what holds up, and what doesn't yet.

## Who we're worried about

1. **A curious signed-in user.** Has a valid account and tries other people's document IDs, tokens and endpoints. This is the case the whole app is built around.
2. **A recipient after revoke.** Was given access, lost it, and still has an old link, an old ID, or a tab left open.
3. **A "view-only" recipient** who wants a copy of the file.
4. **An owner who wants to cover their tracks**, or a user who thinks they can edit the log.
5. **Someone with no account**, poking at login, signup and the socket.
6. **Someone with access to the server or its disk.** Admin, a stolen backup, or a leaked container.

## What holds up

These are the parts I'm fairly happy with after reading the code.

- **One gate for documents.** `authorizeDocumentAccess` in `server/security.ts` is called by every document route (view, download, shares, delete, activity). It fetches the document, then either confirms ownership or looks up an *active* share row for that exact user. There's no per-route logic that could drift.
- **Revoke is instant because nothing is cached.** The share row is read from SQLite on every request. Revoking sets `revoked_at`, and the next request fails. Re-sharing creates a new row with a new token, so the old token stays dead. A partial unique index allows only one active share per document and user.
- **Share tokens are tied to a person.** `authorizeShareTokenAccess` checks that the token belongs to the logged-in user. Forwarding a link to someone else doesn't work. Tokens are 32 random bytes.
- **View vs download is checked on the server**, on both the ID routes and the token routes. A "view" share gets 403 on `/download`.
- **Owner-only management** is the `manage` mode. Non-owners are refused before the share lookup even runs. Activity has its own owner check.
- **Uploads are stored under random names** (`<uuid>.bin`) in `data/uploads`, and `resolveSafeUploadPath` rejects anything that isn't a plain `.bin` name inside that folder. Upload size is capped at 25 MB.
- **Inline viewing is restrained.** Only a short MIME allowlist is served inline, everything else becomes `text/plain` or an octet stream, with `nosniff` and a `sandbox` CSP. A hostile HTML upload shouldn't run in the app's origin.
- **Passwords and sessions.** scrypt with a per-user salt, constant-time compare, and a dummy hash run when the user doesn't exist, so login timing doesn't give away which IDs are real. Session tokens are stored only as SHA-256 hashes, last 24 hours, and can be revoked. Cookies are HttpOnly.
- **Fails closed on audit.** The view/download audit row is written *before* the file is streamed. If the insert throws, the request errors and no file goes out. There's no way to read a file without it being logged.
- **Realtime is scoped.** The socket is authenticated against the sessions table and events are sent per user ID, never broadcast. Logout closes that session's sockets.
- **Audit table can't be edited from the app.** SQLite triggers abort any `UPDATE` or `DELETE` on `audit_logs`, and the API answers 405 for those verbs.

## What doesn't hold up yet

Ordered roughly by how much it matters to the five promises.

### 1. The audit trail is append-only, but not tamper-evident
`audit_logs` has `prev_hash` and `entry_hash` columns, but `appendAuditLog` in `server/db.ts` writes empty strings for both and nothing ever computes them (I searched the whole repo). The only protection is the two triggers. Anyone with the database file can drop a trigger, edit a row, and nothing would show it. The same goes for `documents.sha256_hash`, which is stored as `''`, so there's no integrity record for uploaded files either.
**Fix:** compute `entry_hash = SHA-256(prev_hash + the row's fields)` inside the same transaction as the insert, and add a "verify chain" endpoint. Hash the file during upload and store it.

### 2. The audit trail drops real events
This one breaks G5's "exactly one entry per action".
- **On write:** `appendAuditLog` returns the previous row instead of inserting if the same actor did the same action on the same document within 5 seconds. Two real downloads close together become one record.
- **On read:** `buildOwnerScopedAuditRows` runs `deduplicateAuditRows`, whose key is actor + action + document + target + permission, with no timestamp. So if user-2 downloads the same file ten times over a week, the owner's Activity panel and Audit page show **one** download. That's the opposite of what an audit log is for.
**Fix:** delete both dedup steps. If double-click noise is a worry, handle it in the UI, not in the record.

### 3. Anyone can guess the demo accounts
Ten accounts are seeded as `user-N` with the password `Q!w2NNNN`, and the login page prints the user-1 one. The code splits the string (`['Q!w2','1111'].join('')`), but that only hides it from a casual grep. Under the "curious user" model, an attacker simply tries user-2 to user-10 with the same pattern and is in. Once in, they have whatever those accounts were given.
**Fix:** fine for a workflow demo, but never ship it. Gate seeding behind an env flag, generate random passwords, and drop the pattern.

### 4. Nothing slows down password guessing
`/api/auth/login` and `/api/auth/signup` have no rate limit, no lockout and no backoff. Failed logins aren't recorded either. The `red_flags` table exists in the schema but nothing writes to it, which matches the decision to drop that page, though it leaves brute-force attempts invisible.
**Fix:** per-IP and per-account throttling. Log failed attempts with timestamp and attempted ID only. If red flags ever come back, don't store the typed password; that table currently has an `attempted_password` column and it would hold real passwords people mistyped.

### 5. Open signup plus a full user directory
Anyone can create an account (user-11 to user-50) with no email verification. Every signed-in user can then call `/api/users` and `/api/messages/contacts` and get the name and email of everyone on the system. Sharing needs a picker, so some directory is needed, but this one is wide open and also makes spam in chat trivial (no rate limit on `POST /api/messages`).
**Fix:** require verification or an invite, return only what the picker needs, and rate-limit chat.

### 6. WebSocket hardening is thin
- The socket accepts the session token in the **URL query string** (`?token=`), which tends to end up in proxy logs and browser history. Prefer the cookie, or send the token in the first message.
- There's **no Origin check** on the upgrade. Today the cookie's SameSite attributes should stop a cross-site page from riding someone's session, but that's an accident of cookie settings, not a rule in the code.

### 7. Smaller things
- **403 vs 404 leaks existence.** Unknown ID returns 404, someone else's ID returns 403. With UUIDs that's low risk, but returning 404 for both is cleaner.
- **CSRF check skips requests with no `Origin` header.** Browsers send one on POST, so it's low risk, but it's a soft check.
- **Chat `documentId` is stored without checking** the sender can see that document. Harmless as stored, but worth validating before anything renders document names from it.
- **A stream already in flight survives a revoke.** The check happens when the request starts. A download that began a second earlier finishes. A copy already downloaded can't be taken back, which is true of every system like this.
- **A "download" is logged when streaming starts**, not when it completes. An aborted download still counts.
- **Where the owner sees a recipient's login time**, the code matches by session ID and falls back to "latest login before the access" when the ID is missing. In that fallback it could show a different session than the one actually used.
- **No upload quota per user**, so one account can fill the disk 25 MB at a time.
- **No general security headers** (CSP, HSTS, frame options) on the SPA pages. Only file responses get them.
- **Files sit unencrypted on disk**, and there's no backup story for the SQLite file.

## Quick map to the five guarantees

| Guarantee | Status | Notes |
|---|---|---|
| G1 No unauthorised access | Looks solid | Single server-side gate, tokens bound to user. Weak point is item 3, since a guessed account is a legitimate account. |
| G2 Revoke is immediate | Looks solid | Live DB lookup on every request, dead tokens stay dead. Only in-flight streams outlive a revoke. |
| G3 Permission levels | Looks solid | Checked on both ID and token routes. |
| G4 Owners only | Looks solid | `manage` mode, plus a separate owner check on activity. |
| G5 Audit trail | **Not met** | No hash chain (item 1) and events are dropped on write and read (item 2). |

## If I only had an afternoon

1. Remove both dedup steps in the audit code.
2. Compute and verify the hash chain.
3. Turn off the pattern passwords and the demo box outside of demo mode.
4. Add login/signup rate limiting and log failed attempts without the password.
5. Add an Origin check to the socket and stop accepting the token in the URL.

Items 1 and 2 are what stand between the app and its own G5 claim. The rest is cleanup that matters more the moment real people use it.

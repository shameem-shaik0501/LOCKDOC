# LOCKDOC: Build Prompts

LOCKDOC (earlier called TrustVault) is a secure document-sharing app. The wrong person cannot reach a file, every action leaves a record, and revoking access takes effect immediately.

These prompts replace the original scattered notes. They are written to be pasted in order, one section at a time, and each one stands on its own. Where the notes contradicted each other (admin/employee roles, the red theme, the Red Flag page), the later instruction won. Those changes are listed at the bottom.

---

## 1. Product brief

```text
Build LOCKDOC, a secure document-sharing web app (React + TypeScript frontend, Node/Express backend, SQLite).

Core idea: a user uploads a document, keeps it private by default, and chooses exactly who else can see it
and at what level. Every access decision is made on the server. Revoking access works instantly. Every
security-relevant action is written to an append-only audit trail.

There is ONE kind of account: "user". No admin role, no employee role. Whoever uploads a document is its
owner and has full control over that document and nothing else.

Users are identified as user-1, user-2, ... user-50, plus an email address.
```

## 2. Accounts and sessions

```text
Accounts
- Sign up and log in with a User ID (user-1 to user-50) or an email, plus a password.
- Sessions and password handling are server-side only. Hash passwords with scrypt and a per-user salt.
  Store only a hash of each session token. Sessions expire after 24 hours and can be revoked on logout.
- Auth cookie: HttpOnly, SameSite, and Secure when served over HTTPS.
- Seed ten demo users, user-1 to user-10, with emails user1@gmail.com to user10@gmail.com.
  Password pattern: "Q!w2" followed by the digit repeated four times (user-1 -> Q!w21111,
  user-9 -> Q!w29999, user-10 -> Q!w21010).
- New sign-ups can pick a free ID from user-11 to user-50, or get the next free one automatically.

Password rules (validate on the client AND the server):
- 8 to 32 characters
- at least one lowercase letter
- at least one uppercase letter
- at least one number
- at least one symbol
```

## 3. Login and Create Account screen

```text
Build a single entry screen with two modes: Sign In and Create Account.

- A looping full-bleed background video behind the whole screen.
- Glass-morphism cards, kept see-through so the video shows through.
- Sign In: User ID or email, password, submit button.
- Create Account: name, email, optional User ID (placeholder "Auto"), password with live rule checklist.
- Show one demo box for user-1 only (ID and password), with a "Fill user-1" button, and this line:
  "This is a sample to demonstrate the workflow".
- Do not show any admin or employee demo accounts. There are none.
- Clear inline errors. A generic "Invalid credentials" for any failed sign-in, never revealing which part was wrong.
```

## 4. Authorization rules (the hard gate)

```text
Enforce these on the server for every request. Hiding a button is not access control.

G1  No unauthorised access. A user cannot reach a document that is not shared with them, whether by changing an
    id or URL, calling the API directly, or any client-side trick. Authorise on every access.
G2  Revoke means revoked. After the owner revokes, every path is refused straight away: the document id, a direct
    download link, a share token, anything that worked a minute ago.
G3  Permission levels hold. "View" cannot download. "Download" can view and download. Only the owner can change sharing.
G4  Owners only. Only the owner can share, change permissions, revoke, delete, or read a document's activity.
    Naming someone else's document id must be refused.
G5  The audit trail is complete and tamper-evident. Each action above writes exactly one entry (actor, action,
    document, timestamp). Entries cannot be edited or removed through the app.

Implementation notes:
- One authorisation function (document id + user + mode: view | download | manage) used by every route.
- Look up the current share row on every request. No caching of permissions.
- A share token is bound to its recipient and dies the moment its share is revoked.
- Files live on disk under random names, outside the web root. Validate that the resolved path stays inside the upload folder.
- Inline viewing only for an allowlist of safe MIME types, with nosniff and a sandboxing CSP.
```

## 5. My Documents

```text
Two lists in the main workspace:

Owned by me
- File name, size, upload date, number of people with access.
- Buttons: View, Download, Share, Activity, Delete.

Shared with me
- File name, owner (user ID), date shared.
- A permission badge: "View" or "View & Download".
- Only the actions I am allowed. View only shows View. Download access shows both.
- If access is revoked while the page is open, the row disappears without a refresh.
```

## 6. Upload and sharing (owner only)

```text
Upload
- "+ Upload Document" opens a modal: choose a file (max 25 MB), optional description, and optionally pick
  recipients and a permission for each right away.
- Private by default. If nobody is picked, only the owner can see it.
- Uploading writes an "upload" entry immediately, so the file's Activity panel is never empty.

Sharing drawer (owner only)
- List every user (user-1 to user-50) with a checkbox and a permission selector: View / Download.
- Change a permission in place. Revoke with one click, effective instantly.
- Show current and past shares for the document, with timestamps.
- Every file has an Activity button, available from the moment it is uploaded.
```

## 7. Activity (per document)

```text
Each document has an Activity drawer, visible to its owner only.
It lists who viewed or downloaded it, with user ID, action, and exact date and time, newest first.
It also shows shares, permission changes, and revokes for that document.
Every repeated view or download is its own row. Never collapse repeats.
```

## 8. Audit trail

```text
Build an Audit Trail page.

Recorded actions: signup, login, logout, upload, share, permission change, revoke, view, download, delete.
Each entry stores: who (user ID + email), what, which document, target user if any, and when (ISO timestamp).

Rules
- Append-only. Enforce it in the database (triggers that reject UPDATE and DELETE) and at the API
  (PUT/PATCH/DELETE on audit routes return 405).
- Chain the entries: each row stores the hash of the previous row and its own hash, computed over
  its contents, so any edit or gap is detectable. Add a "verify chain" check that reports the first broken row.
- One action, one entry. No dedupe, no suppression window.
- Filters: by document, by action, free-text search.

Visibility (privacy-scoped, not global)
- A user sees only entries on documents they own, plus their own account events.
- Scenario: user-1 signs in and opens a file that user-2 shared. user-2 can see that user-1 opened that file,
  the time, and the login time that session started. Nobody else can see user-1's login.
  If user-1 then opens a file shared by user-3, user-3 sees that access, and user-2 does not.
- In short: each owner sees only what happened to their own documents.
```

## 9. Real-time sync

```text
Use an authenticated WebSocket for live updates.
- Authenticate the socket with the session; reject unauthenticated upgrades. Check the Origin header.
- Index sockets by user. Never broadcast globally. Send an event only to the people who are allowed to know.
- Events:
  - documents changed -> the owner and affected recipients (share, revoke, delete, upload)
  - audit changed -> the document owner only
  - chat message -> sender and recipient only
- On logout or session revoke, close that user's socket.
- The UI updates without a reload: a newly shared file appears, a revoked one disappears, the owner's
  Activity and Audit views gain rows as they happen.
```

## 10. Chat and access requests

```text
Add a chat panel to the workspace.
- One-to-one messages between any two users, delivered live.
- A contact list (user-1 to user-50) with the last message preview.
- From a document the user cannot access, a "Request access" action opens a chat to the owner with the document attached to the message.
- Messages are visible only to the sender and the recipient. Cap message length at 1,000 characters.
```

## 11. Visual design

```text
Name: LOCKDOC. Dark, calm, security-focused. One interface for every user.

Colours
- Background        #0F172A  (ink navy)
- Surface / cards   #1E293B  (charcoal), rendered as glass on the entry screen
- Primary accent    #10B981  (emerald): buttons, active states, "Active/Encrypted" badges
- Text              #F9F8F6  (soft cream)
- Secondary         #64748B  (slate): icons, labels, metadata
- Restricted badge  amber / muted gold

Type: Inter. H1 28px semibold, H2 20px semibold, body 16px regular, metadata 14px medium in slate.

Components
- Primary button: emerald fill, cream label, 6px radius.
- Document card: charcoal surface, 8px radius, slate icon, cream title, slate date.
- Glass cards: translucent fill, backdrop blur, 1px soft border.
- Layout: 12-column grid, 1440px max, 1200px content width, 24/16/8px spacing.
- Sidebar: Dashboard, Documents, Sharing, Activity, Audit Trail, Chat.
- Table columns: File name, Access status, Permission (View / Download / Owner), Activity.

Motion
- Page change: slide in from the right, 350ms ease-out.
- Modals, badges, alerts: fade in and out, 250ms linear.
```

## 12. Acceptance checklist

```text
Test as an ordinary signed-in user and confirm every item.

[ ] Another user's document id returns 403/404 on view, download, shares, and activity.
[ ] A "View" share cannot download (403), including through a share token.
[ ] After revoke, the old document id, the old share token, and an open page all stop working at once.
[ ] A non-owner cannot share, change a permission, revoke, delete, or open Activity.
[ ] Every action in the audit list produces exactly one row. Ten downloads produce ten rows.
[ ] UPDATE/DELETE on the audit table fails. The API returns 405. The chain check passes on clean data and fails after a direct edit.
[ ] user-1 opening user-2's file shows in user-2's trail only, never in user-3's.
[ ] A new share appears on the recipient's screen, and a revoke removes it, with no refresh.
[ ] Password rules reject each missing class on the client and the server.
```

---

## What changed from the original notes

- **Roles:** the first version had Employee (emp-1 to emp-50) and Admin (admin-1, admin-2). It is now one "user" role, with IDs user-1 to user-50. The document owner takes the place of the admin.
- **Name and colour:** TrustVault became LOCKDOC. The red background was dropped for the navy/emerald palette above. The very first "no blue" rule no longer applies.
- **Red Flag page:** dropped. Failed-login monitoring was explicitly marked "no need". If you want it back, store the attempted ID and timestamp only, never the typed password.
- **Demo accounts:** only user-1 is shown on the login screen. The admin demo is gone.
- **Audit trail:** this section now adds the hash chain and the "no dedupe" rule. The first draft only asked for "tamper-evident" without saying how.

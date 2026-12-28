# SecureAgent User Guide

Give your AI agents access to Gmail while keeping full control over what they can read, send, and delete.

---

## How It Works

SecureAgent sits between your AI agent and the Gmail API. Instead of handing your agent a real Google token (which gives it full access), you configure the agent to talk to SecureAgent's proxy endpoint using a **proxy key**. SecureAgent validates every request against your access rules, then fetches the real Google token behind the scenes.

```
┌────────────┐       Proxy Key        ┌──────────────┐    Real Google Token    ┌──────────────┐
│  AI Agent   │ ─────────────────────► │  SecureAgent  │ ─────────────────────► │  Gmail API   │
│ (Claude,    │   GET /gmail/v1/...    │    Proxy      │   GET /gmail/v1/...    │              │
│  GPT, etc.) │ ◄───────────────────── │               │ ◄───────────────────── │              │
└────────────┘   Filtered Response     └──────────────┘   Full Response         └──────────────┘
```

Your agent never sees or touches your real Google credentials.

---

## Quick Start (5 minutes)

### Step 1: Create Your Account

1. Go to **[fgac.ai]** (e.g., `https://fgac.ai`).
2. Click **"Get Started"**.
3. Sign in with the **Google account** whose Gmail you want agents to access.
   - This grants SecureAgent permission to read/manage Gmail on your behalf via Clerk's OAuth integration.
   - Your Google tokens are managed by Clerk — SecureAgent never stores them.

### Step 2: Create an API Key

1. From the **Dashboard**, click **"Create New Key"**.
2. Enter a descriptive label (e.g., `Claude Personal Agent`, `GPT Work Assistant`).
3. Under **Email Access**, check the email(s) this key should access:
   - Your own email is always available (green **"You"** badge).
   - Delegated emails appear with an indigo **"Delegated"** badge (see [Delegation](#delegation-access-to-other-peoples-email) below).
4. Click **"Create Key"**.
5. **Copy the key** — it looks like `sk_proxy_YOUR_KEY_HERE`.

> [!IMPORTANT]
> Save your key somewhere secure. It will be visible on the dashboard, but treat it like a password.

### Step 3: Configure Your AI Agent

Point your agent at the SecureAgent proxy instead of `googleapis.com`. Replace the base URL and use your proxy key as the Bearer token.

> **Note:** Each Google SDK uses a different parameter name to override the API base URL. Python uses `api_endpoint` (which replaces `rootUrl + servicePath`, so you must include `/gmail/v1`). Node.js uses `rootUrl` (which only replaces the domain — the SDK appends `/gmail/v1/` automatically).

#### Python (Google API Client)

```python
from googleapiclient.discovery import build
from google.oauth2.credentials import Credentials

# Your SecureAgent proxy key (NOT a Google token)
PROXY_KEY = "sk_proxy_YOUR_KEY_HERE"

# Create a credential object with your proxy key
creds = Credentials(token=PROXY_KEY)

# Build the Gmail service, pointing at SecureAgent instead of Google.
# api_endpoint replaces rootUrl + servicePath, so include "/gmail/v1".
service = build(
    "gmail",
    "v1",
    credentials=creds,
    client_options={"api_endpoint": "https://gmail.fgac.ai/gmail/v1"}
)

# Use the Gmail API normally
results = service.users().messages().list(userId="me", maxResults=5).execute()
messages = results.get("messages", [])
for msg in messages:
    print(f"Message ID: {msg['id']}")
```

#### Node.js (Google APIs)

```javascript
const { google } = require("googleapis");

const PROXY_KEY = "sk_proxy_YOUR_KEY_HERE";

const auth = new google.auth.OAuth2();
auth.setCredentials({ access_token: PROXY_KEY });

// rootUrl replaces only the domain. The SDK appends /gmail/v1/ automatically.
const gmail = google.gmail({
  version: "v1",
  auth,
  rootUrl: "https://gmail.fgac.ai/",
});

const res = await gmail.users.messages.list({ userId: "me", maxResults: 5 });
console.log(res.data.messages);
```

#### cURL / Any HTTP Client

```bash
curl -H "Authorization: Bearer sk_proxy_YOUR_KEY_HERE" \
  "https://gmail.fgac.ai/gmail/v1/users/me/messages?maxResults=5"
```

#### Claude / LLM Tool Use

If your LLM supports tool use or function calling, configure the Gmail tool to use:
- **Base URL**: `https://gmail.fgac.ai/gmail/v1`
- **Auth Header**: `Authorization: Bearer sk_proxy_...`
- **Gmail user**: `me` (resolves to your email) or a specific email address

#### Ready-Made Agent Skills
We provide specific skill definitions for popular AI agents to handle configuration automatically. Download these from `https://fgac.ai/setup`.
- **Claude Code**: Workspace tool instructions. Place in `.claude/skills/fgac/SKILL.md`.
- **Claude Cowork**: Load directly into Claude Desktop.
- **Open Claw**: Add to your `skills/fgac/` folder with the `openclaw.json` configuration.

---

## Access Rules

Access rules let you control what your agent can do. Create them in the **"Access Rules"** section of the dashboard.

### Rule Types

| Rule Type | What It Does | Example |
|-----------|-------------|---------|
| **Read Blacklist** | Blocks agent from reading emails matching a pattern | `*2FA*` blocks all emails containing "2FA" |
| **Send Whitelist** | Only allows sending to addresses that match a pattern in full | `*@yourcompany.com` limits sending to company emails |
| **Label Blacklist** | Blocks agent from reading emails that have specific Gmail labels | `Highly-Confidential` blocks reading tagged emails |
| **Label Whitelist** | Only allows reading emails that have specific Gmail labels | `AI-Allowed` restricts reading to tagged emails only |
| **Sheets access** | Per-spreadsheet Read Only / Read & Write / Blocked, granted by picking the sheet in the Google Picker | Expose one budget spreadsheet, keep the rest of Drive invisible |
| **Docs access** | Per-document Read Only / Read & Write / Blocked, granted by picking the doc in the Google Picker. Read & Write on a doc permits full-document editing (the Docs API has no finer write granularity) | Let an agent append meeting notes to one running doc |
| **Slides access** | Per-presentation Read Only / Read & Write / Blocked, granted by picking the deck in the Google Picker. Read & Write on a presentation permits full-deck editing via the Slides `batchUpdate` API (add/remove slides, shapes, text) | Let an agent draft the weekly update deck from a template presentation |

### Built-In Safeguards

These are always active — no configuration needed:

- **Permanent deletion is blocked**: `DELETE` requests to trash/emptyTrash endpoints are denied.
- **Send requires a whitelist**: If any `send_whitelist` rules exist, sending is only allowed to matching addresses. If no send rules exist, **all sending is denied by default**.
- **Every recipient must be readable**: FGAC checks every To, Cc and Bcc address (including `Resent-` headers). Addresses it cannot parse — quoted local parts, IP-literal domains, non-ASCII addresses — refuse the whole send rather than being skipped, even when the other recipients are whitelisted. Even "Send to Anyone" cannot send to those forms.
- **Don't want to whitelist one address at a time?** The Default Profile's Gmail Rules card offers a one-click **"Enable sending to anyone"** button, which creates a `Send to Anyone` rule (pattern `*`). Send denials also include a one-click approval link for the same grant, alongside the per-recipient link. Delete the rule to return to deny-by-default.
- **Missed the link in the chat?** If your agent asks for the same access again and you have not opened the link, FGAC emails it to your sign-up address from support@fgac.ai (subject starts with `Your agent has asked N times to …`). One email per request, one per agent turn even when the agent asked for several files at once, at most three a day, and you can reply to that email if you intentionally do not want the agent to have that access. FGAC never sends mail through your own Google account — the reminder comes from FGAC's own support mailbox, sent through FGAC itself.
- **Your agent keeps naming an account it cannot use?** A scheduled task that passes an `account` your profile does not include is refused every run, and there is no approval link for it (only you can add an account to a profile). After the third such refusal in a day, FGAC emails you once from support@fgac.ai naming the account the task passes and the accounts the profile can use, with the two fixes: change the task to use a listed account (or no `account` at all), or sign in as that other account and delegate it to you. One email per account per profile, ever; it counts toward the same three-a-day limit.

### Quick Add: 2FA Block

Click **"+ Quick Add 2FA Block"** to instantly create a rule that blocks your agent from reading emails containing 2FA verification codes, password reset links, and security notifications.

### Creating a Custom Rule

1. Click **"Create Custom Rule"**.
2. Fill in:
   - **Rule Name**: A descriptive label (e.g., `Block Sensitive Emails`)
   - **Service**: `gmail`
   - **Action Type**: `read_blacklist` or `send_whitelist`
   - **Match Pattern**: The text to match against email content (for read rules) or recipient addresses (for send rules). `*` is a wildcard: `*@acme.com` covers every address at that domain, and `*` on its own matches everything. A send pattern must match the **whole** address: `bob@example.com` allows only that address, and `*@acme.com` does not cover subdomains (add `*@*.acme.com`). A read pattern matches anywhere in the message. Full regular expressions also work if you need them.
   - **Target Email** (optional): Scope the rule to a specific email. Leave blank to apply globally.
3. Click **"Create Rule"**.

### Rule Scope

- **Global rules** (not assigned to any key) apply to **all** API keys.
- **Key-specific rules** (assigned to one or more keys) only apply to those keys.

---

### Google Drive access by folder (beta)

Accounts in the Drive beta scope Google Drive by folder instead of exposing
files one at a time. On an agent profile, **Enable full Drive access** asks
Google once for the Drive permission; the profile page then shows your Drive as
a tree (My Drive, Shared with me, Shared drives) with three quick options:

- **Read everything** (default) — the agent can read any file you can.
- **Read & write everything** — it can also edit; protect sensitive folders below.
- **Only files I allow** — nothing is visible until you allow it.

Any folder or file can be set to **Read**, **Write** or **Block**, or left on
**Inherit**, which takes the setting of the nearest folder above it. Opening a
folder shows that chain as a breadcrumb; searching finds folders and files
anywhere in your Drive with their path. Blocked files are invisible to the
agent, reads included. Settings you made earlier through the Picker or an
approval link keep working as per-file settings. **Show only items with a setting** lists every one
of them under its folders, including files the agent created, and names any your
Google account can no longer open.

---

## Delegation: Access to Other People's Email

Delegation lets one user grant another user's AI agents access to their Gmail. This is useful when:
- A user wants an assistant (another person) to manage their email via an AI agent.
- A team lead wants to let a colleague's agent monitor their inbox.

### How Delegation Works

Each person signs up with their own Google account. The **owner** grants the **delegate** permission to create API keys that can access the owner's Gmail. Clerk manages all token refresh — the delegate never sees the owner's Google credentials.

```
Owner (user_a@example.com)              Delegate (user_b@example.com)
       │                                      │
       │  "I delegate to kenyesh2"            │
       ├──────────────────────────────────────►│
       │                                      │
       │                              Creates API key with
       │                              access to BOTH emails
       │                                      │
       │                              Agent uses key to access
       │                              user_a@example.com's Gmail
       │                              (proxy fetches owner's token)
```

### Setting Up a Delegation

**As the Owner** (the person whose email will be accessed):

1. Sign in to SecureAgent with your Google account.
2. Go to the **Dashboard**.
3. In the **"Delegation Management"** section, click **"Delegate Access"**.
4. Enter the delegate's email address (they **must** already have a SecureAgent account).
5. Click **"Grant"**.
6. The delegation is **active immediately** — no approval step needed from the delegate.

**The one-click way (your own second Gmail account, or anyone else's)** —
since 2026-09-21 you do not have to walk the other person (or yourself)
through the steps above:

1. On **Accounts**, click **+ Add account**. The dialog shows a link of the
   form `https://fgac.ai/dashboard/accounts?delegate_to=…` — it names *your*
   account as the one that should receive the mailbox.
2. Open that link **signed in to FGAC as the account you want to add**. For
   your own second Gmail, click **Switch account now** in the dialog (it signs
   you out and brings you back to the link, where you sign in with the other
   Google account); for someone else, send them the link — they sign up with
   that Google account if they haven't, then open it.
3. The Accounts page asks *"Attach \<that mailbox\> to \<your account\>?"*
   and, after a confirm step that names the mailbox and how to revoke, grants
   the delegation in one click. The mailbox appears on your Accounts page and
   in your Default Profile automatically.

> [!TIP]
> **You never need a second FGAC account for a second Gmail.** If you end up
> with one anyway, FGAC notices: signing in as the new account right after the
> old one in the same browser shows *"You were signed in as … a moment ago —
> is that also you?"* — the newer account gets the one-click attach, the older one a *Switch to … and attach it here* button that takes you through the same confirm as the other account; and opening the first
> account's approval link while signed in as the second offers to attach the
> second mailbox to the first before you switch back. Both name the other
> account masked (e.g. `k•••••h@example.com`) and never write anything without
> the confirm step.

**As the Delegate** (the person whose agent will access the owner's email):

1. Sign in to SecureAgent with your own Google account.
2. Go to the **Dashboard**.
3. Under **"Accessible Gmail Accounts"**, you'll see:
   - Your own email (green **"You"** badge)
   - The delegated email (indigo **"Delegated"** badge)
4. **Your Default Profile picks up the delegated mailbox automatically** — agents
   connected on the Default Profile can read it immediately, with the same
   read-only default posture as your own mailbox (no sending, no Sheets,
   Docs, or Slides, until you add rules).
5. For a **custom** API key/profile, mailbox access stays opt-in: check both
   emails under **"Email Access"** when creating the key.
6. Either way, one key serves both inboxes — no separate key per mailbox.

> [!NOTE]
> Revoking the delegation removes the mailbox from the Default Profile (and
> every other profile) immediately.

### Targeting a Specific Email in API Calls

When your key has access to multiple emails, specify which inbox to access in the Gmail API path. **You do not need separate API keys for separate emails.** A single proxy key will handle multiple delegated accounts as long as you specify the target email instead of `"me"`.

```bash
# Access your own email
curl -H "Authorization: Bearer $KEY" \
  "$PROXY/gmail/v1/users/user_b@example.com/messages"

# Access a delegated email
curl -H "Authorization: Bearer $KEY" \
  "$PROXY/gmail/v1/users/user_a@example.com/messages"

# "me" always resolves to YOUR email (the key owner's)
curl -H "Authorization: Bearer $KEY" \
  "$PROXY/gmail/v1/users/me/messages"
```

### Revoking a Delegation

The **owner** can revoke a delegation at any time:

1. Go to the **Dashboard**.
2. In **"Delegation Management"**, find the delegation.
3. Click **"Revoke"** and confirm.
4. Access is cut off **immediately** — the delegate's keys can no longer access the owner's email.

> [!NOTE]
> Revoking a delegation does not delete the delegate's API keys. The keys still work for the delegate's own email — only access to the specific delegated email is revoked.

---

## Managing API Keys

### Viewing Your Keys

All your API keys are listed in the **"API Keys"** section. Each key shows:
- **Label**: The name you gave it.
- **Key value**: The `sk_proxy_...` string your agent uses.
- **Email badges**: Which email accounts the key can access.

### Rotating a Key

On a profile's page, click **"Rotate key"** → **"Confirm rotate"** to issue a new `sk_proxy_...` value for that profile. Everything attached to the profile stays: connected agents (MCP connections keep working without re-approval), mailboxes, rules, and Drive settings. What stops working immediately: the old key value, any service-account credentials JSON built on it (download the new one from the confirmation panel), and any temporary API keys an agent minted under the profile. The new key is shown once. Use this if you suspect a key has been compromised.

### Revoking a Key

Click **"Revoke"** to permanently disable a key. Revoked keys return `401 Unauthorized` on every request.

---

## Troubleshooting

| Error | Cause | Fix |
|-------|-------|-----|
| `401 Missing or invalid Authorization header` | No `Bearer` token in request | Add `Authorization: Bearer sk_proxy_...` header |
| `401 Invalid API Key` | Key doesn't exist | Check for typos in the key value |
| `401 This API key has been revoked` | Key was revoked | Create a new key or roll the existing one |
| `403 This API key does not have access to 'email'` | Key wasn't granted access to that email | Edit the key's email access on the dashboard |
| `403 Access to 'email' has been revoked or is not delegated` | Delegation was revoked by owner | Ask the owner to re-delegate |
| `403 FGAC read rule '<name>' blocked this message` | A read rule matched (the error names the rule) | Adjust that rule on the dashboard |
| `403 Unauthorized email address` | No send whitelist matches the recipient | Add a send whitelist rule |
| `403 Could not fetch Google access token` | The email owner needs to reconnect Google | Sign out and sign back in with Google |

---

## Privacy and your data

The full statement is the [Privacy Policy](https://fgac.ai/privacy); the short
version, verified against the code on 2026-10-03:

- **Google permissions.** Sign-in asks for your basic profile, `gmail.modify`
  and `drive.file` (files you pick in the Picker or that an agent creates). The
  full `drive` permission is requested only when a Drive-beta account clicks
  **Enable full Drive access** on a profile.
- **Nothing from your mail or files is stored.** Content passes through FGAC in
  memory while a call is in flight. The database holds your account email, the
  profiles, keys, rules, delegations and connections you create, and ledgers of
  request metadata (never bodies, subjects or attachments). Drive file metadata
  for the folder model is cached in server memory for 10 minutes.
- **Tokens live in Clerk**, never in FGAC's database, and never reach an agent.
- **Analytics** (PostHog) record usage events, errors and session replays of
  fgac.ai pages (inputs masked, replays kept 30 days).
- **Deleting your account** revokes every key and delegation immediately; the
  inert account record stays unless you ask support@fgac.ai to erase it.

---

## Data Model Reference

| Concept | Description |
|---------|-------------|
| **User** | A person who signed up with their Google account |
| **Proxy Key** | A `sk_proxy_...` token your agent uses instead of a real Google token |
| **Key Email Access** | Links a key to one or more email addresses it can access |
| **Email Delegation** | Owner grants a delegate permission to create keys accessing the owner's email |
| **Access Rule** | A pattern-based filter applied to reads (blacklist) or sends (whitelist) |
| **Key Rule Assignment** | Links a rule to a specific key (unassigned rules are global) |

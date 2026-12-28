# Send whitelist: match whole recipient addresses (v1)

## Finding

Reported privately to support on 2026-12-18; confirmed against the code.

1. `checkSendWhitelist` ran the read-rule matcher, an unanchored substring test
   with `.` and `+` unescaped, so an entry for one address also admitted longer
   addresses containing it. All send paths shared it (MCP and REST).
2. Found while verifying: `gmail_send` checked its whole `to` string as one
   recipient, so a list holding one allowed address passed for all of them.
   Anchoring alone does not fix this for `*@domain` patterns.

## Exposure (production, read-only, 2026-12-25)

130 send rules: 81 one-click approvals (already anchored and escaped), 45 "send
to anyone", 4 bare addresses held by 3 users. No `*@domain` rule is stored.
Exploiting it needs an agent already steered by an attacker, plus an address
that contains the allowed one.

## Change

- `compileRecipientPattern`: globs are literal except `*`; stored regexes stay
  regexes; both must match the whole address.
- The report suggested escaping everything except `*`. That would break all 81
  approval rules, which are stored as `^name@company\.com$`.
- `gmail_send` parses `to` as the header it becomes and checks every address.
- Read rules are untouched. Anchoring them would switch content blocking off.

## Behaviour changes

- `*@acme.com` no longer covers `mail.acme.com.example` or other suffixes.
- An owner's unanchored regex now has to match the whole address (none stored).
- `gmail_send` refuses unreadable recipients, as raw sends already do.

## Validation

`scripts/test-send-whitelist.ts`. Preview QA pending: this branch is unpushed,
because the repository is public and production is still affected.

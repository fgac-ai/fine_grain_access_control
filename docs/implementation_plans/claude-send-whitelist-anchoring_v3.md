# Send whitelist: v3, after an adversarial review of v2 (local only)

The review found no input that reaches a recipient the whitelist does not name.
It did find gaps and regressions, fixed here.

| Finding | Change |
| --- | --- |
| A quote inside a comment hid text from the raw-send ambiguity check (also on main) | One left-to-right scan tracks quotes and comments together; anything unclosed is refused |
| `.+@acme.com` and `bob.*@acme.com` stopped matching | `.*` and `.+` are wildcards again; the dot in the domain stays literal |
| Approvals stored for a list or a named address stopped matching (1 of 130 production rules) | Read as the addresses they name, each still matched in full |
| Unreadable recipients offered a "send to anyone" link that could not help | No link; the message asks for plain addresses |
| `Jane (Sales) <a>`, `a <a>` and `.xn--` domains refused by `gmail_send` | Accepted. A name holding a different address is refused |
| Slow parsing of long hostile input | Linear scan; whitespace collapsed first |
| Resumable uploads decoded headers as Latin-1, hiding a full-width at-sign (also on main) | Decoded as UTF-8 like the other send paths |

## Known limits

- A stored draft could be edited between FGAC's check and Gmail's send. Same on
  main; closing it means sending the checked copy instead of the draft.
- An owner's own regex must now match the whole address. No stored rule is
  affected (130 checked by shape, read-only).
- How Gmail itself reads malformed headers was not measured. FGAC refuses them.

## Checks

A one-off run of 200,000 generated pairs (88,217 allowed) found none that the
old matcher refused; the suite keeps a 10,000-pair version. Python's parser read
every header `gmail_send` would send as exactly the addresses checked.

## Live QA (local build, real mail between the two QA accounts)

- `3b025a6`: send whitelist A1-A6, plus look-alike, list, display-name, Bcc,
  approval, draft and REST cases all pass. No refused message was delivered.
- `ff22485`: A1-A3 and nine checks of the changed paths pass, including a
  resumable upload with a full-width at-sign. A4-A6 were not repeated.
- One `get_my_permissions` call hung for over 2.5 minutes on the dev server and
  answered in 7.5 s on retry. The server log shows no error; cause unknown.
- Not run on a Vercel preview, because the branch is unpushed.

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

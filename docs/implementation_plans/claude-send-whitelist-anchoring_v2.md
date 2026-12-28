# Send whitelist: v2, ready for final review (local only)

v1's finding and exposure figures stand. Not pushed: the repository is public
and production is still affected.

## Changes since v1

- `gmail_send` mails a To header rebuilt from the addresses it checked. v1
  checked the parsed addresses but still sent the caller's text, so a string
  FGAC and Gmail read differently could have reached another recipient. For
  one-click approvals that would have been a new opening, because the old code
  only accepted the exact address.
- Raw sends (MCP, REST, drafts) refuse an address that spaces or comments could
  join to its neighbour (`bob@example.com .other.example`).
- A pattern starting with `.*` still needs at least one character there; v1 was
  slightly wider than the old matcher.

## How we checked it opens nothing new

- About 70,000 generated pattern/address pairs that the new matcher allows were
  all allowed by the old one (in the unit suite). One deliberate exception: a
  literal `+` in a bare address, which the old code misread, now matches itself.
- 400,000 generated `to` strings: every header FGAC would send was read by
  Python's `getaddresses` as exactly the addresses checked.
- Long hostile inputs parse in milliseconds.

## Behaviour changes

- A send entry must match the whole address; `*@acme.com` excludes subdomains.
- `gmail_send` refuses non-ASCII addresses and quoted local parts, even under
  "send to anyone", as raw sends already do. Unsafe display names are dropped.
- Raw sends refuse addresses separated only by spaces, or a bare name followed
  by a bare address (`Jane jane@example.com`). Neither is valid syntax.

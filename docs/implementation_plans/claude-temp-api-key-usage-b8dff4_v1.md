# Temporary-key usage telemetry: `endpoint` + `gmail_format` on `proxy_request` (v1)

PR #212. Branch `claude/temp-api-key-usage-b8dff4`.

## Finding that prompted it (production, 2026-10-06 → 11-25, internal accounts excluded)

- 3,299 temporary keys were minted by about 67 people, about 30–38 people a week. That
  number held flat while mints per week rose from about 200 to about 690.
- About 682K proxy requests used temporary keys. Gmail GET was 83% of them, Gmail POST
  87K, Sheets about 15K, Drive about 9.5K (6.8 GB uploaded).
- Since 11-01 temporary-key requests number about 450K, against about 175K MCP tool calls.
- Mint purposes: `bulk_calls` 45%, `other` 18%, upload / download / send_attachment
  about 13% each.
- Gmail GET responses: 49% under 2 KB, 34% at 2–20 KB, 0.5% over 2 MB.
- Usage is concentrated: the top person made 38% of requests, the top four 74%.
- In the 10 minutes before a mint, agents mostly call `gmail_read`, `gmail_list`, and
  raw thread and message GETs.

So temporary keys became the bulk-processing lane, not the large-file lane. Without an
endpoint field, the split between list, get and modify could only be inferred.

## Change

- `proxy_request.endpoint` is `METHOD templateGoogleApiPath(path)`, the same shape as
  `$mcp_tool_call.raw_api_endpoint`.
- `proxy_request.gmail_format` is recorded from the allow-list full / metadata / minimal / raw.
  Any other value is dropped.
- Docs: analytics.md event table, monitoring §7.34 (9) readout, QA capability 24 A11.

## Validation

- Unit: `scripts/test-google-api-policy.ts` has 6 new cases. rest-proxy-policy and
  temporary-api-keys pass, and `tsc --noEmit` is clean.
- Preview `f51bjpt00` (commit 828d3d9): a qa-env-runner ran capability 23 A1 + 24 A11 on
  hosted MCP. Result: PASS. The orchestrator re-queried PostHog and saw 5 rows:
  - `GET gmail/v1/users/me/messages`, no format
  - `…/messages/{id}`, `metadata`
  - `…/messages/{id}`, `full`
  - `…/messages/{id}`, an address passed as format, which recorded no format (Google 400)
  - `GET drive/v3/files`

  No ids, addresses or query strings appeared.
- Not exercised: the Sheets `{range}` template on the proxy path. Unit tests already
  cover the template.

## After deploy

Run monitoring §7.34 (9) over one week of production. It answers inbox triage vs whole-mailbox
export vs bulk labelling. That answer feeds the pricing-unit question, since the Free tier's
≤ 50 requests/mo sits 3+ orders of magnitude below the top users.

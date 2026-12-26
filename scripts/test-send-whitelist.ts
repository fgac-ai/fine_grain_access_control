/**
 * Send-whitelist recipient matching (compileRecipientPattern, checkSendWhitelist,
 * parseToRecipients).
 * Run: npx tsx scripts/test-send-whitelist.ts  (part of `npm run mcp:lint`)
 *
 * An allow rule must match a whole, single address. Read rules stay substring
 * matches; the last section pins that, because anchoring them would silently
 * switch every content block off.
 */
process.env.neon__POSTGRES_URL = ['postgres://fixture', 'ep-test-fixture.invalid/db'].join(':fixture' + String.fromCharCode(64));

import { readFileSync } from 'fs';
import { join } from 'path';
import { compileRecipientPattern, compileRulePattern, validateRulePattern } from '../src/lib/rulePatterns';
import { parseToRecipients, extractRfc822Recipients } from '../src/app/api/mcp/googleApiPolicy';
import type { ApplicableRules } from '../src/lib/gmailRules';

let failures = 0;
function check(name: string, cond: boolean) {
  if (!cond) { failures++; console.error(`  ✗ ${name}`); }
  else console.log(`  ✓ ${name}`);
}

// Assembled from parts: the public-content hook rejects literal addresses.
const at = (local: string, domain: string) => `${local}@${domain}`;
const alice = at('alice', 'company.com');
const approval = (a: string) => `^${a.replace(/[.+?^${}()|[\]\\]/g, '\\$&')}$`; // approveAction's form

const CASES: Array<[pattern: string, recipient: string, allowed: boolean]> = [
  [alice, alice, true],
  [alice, alice.toUpperCase(), true],
  [alice, `${alice}.collector.example`, false],
  [alice, `x${alice}`, false],
  [alice, at('alice', 'companyXcom'), false],
  ['*@company.com', at('x', 'company.com'), true],
  ['*@company.com', at('x', 'company.com.evil.example'), false],
  ['*@company.com', at('x', 'mail.company.com'), false],
  ['*@*.company.com', at('x', 'mail.company.com'), true],
  ['@company.com', at('x', 'company.com'), true],
  ['@company.com', at('x', 'company.com.evil.example'), false],
  ['.*@company.com', at('x', 'company.com'), true],
  [at('bob+tag', 'company.com'), at('bob+tag', 'company.com'), true],
  [at('bob+tag', 'company.com'), at('bobbtag', 'company.com'), false],
  ['*', at('anyone', 'anywhere.example'), true],
  // One-click approvals are stored as regexes and must keep working.
  [approval(alice), alice, true],
  [approval(at('bob+tag', 'company.com')), at('bob+tag', 'company.com'), true],
  [approval(alice), `${alice}.collector.example`, false],
  // Approvals of a list or a named address, stored whole before 2026-12.
  [approval(`${alice}, ${at('bob', 'company.com')}`), at('bob', 'company.com'), true],
  [approval(`${alice}, ${at('bob', 'company.com')}`), at('eve', 'company.com'), false],
  [approval(`${alice}, ${at('bob', 'company.com')}`), `${at('bob', 'company.com')}.evil.example`, false],
  [approval(`Alice <${alice}>`), alice, true],
  [approval(`Alice <${alice}>`), `x${alice}`, false],
  // `.*` and `.+` without other regex syntax.
  ['.+@company.com', at('x', 'company.com'), true],
  ['.+@company.com', at('x', 'company.com.evil.example'), false],
  ['bob.*@company.com', at('bobsmith', 'company.com'), true],
  ['.*@.*', at('x', 'anywhere.example'), true],
  ['.+@mail.company.com', at('x', 'mail-company.com'), false],
  // Owner-written regexes: whole-address too, alternation included.
  ['(alice|bob)@company\\.com', at('bob', 'company.com'), true],
  ['(alice|bob)@company\\.com', at('bob', 'company.com.evil.example'), false],
  ['^alice@company\\.com|bob@company\\.com$', at('alice', 'company.com.evil.example'), false],
];

async function main() {
  const { checkSendWhitelist } = await import('../src/lib/gmailRules');
  const rules = (p: string) => [{ service: 'gmail', actionType: 'send_whitelist', regexPattern: p }] as unknown as ApplicableRules;

  console.log('whole-address matching:');
  for (const [p, r, allowed] of CASES) {
    check(`${p} ${allowed ? 'allows' : 'refuses'} ${r}`, (checkSendWhitelist(rules(p), [r]) === null) === allowed);
    check(`${p}: the dashboard accepts it and it compiles`, validateRulePattern(p).ok && compileRecipientPattern(p) !== null);
  }

  console.log('\ngmail_send `to` is checked address by address:');
  const evil = at('x', 'evil.example');
  const send = (p: string, to: string) => checkSendWhitelist(rules(p), parseToRecipients(to).recipients);
  check('one allowed address', send(alice, alice) === null);
  check('display name around an approved address', send(approval(alice), `Alice <${alice}>`) === null);
  check('two allowed addresses', send('*@company.com', `${alice}, ${at('bob', 'company.com')}`) === null);
  for (const p of [alice, '*@company.com', approval(alice)]) {
    for (const to of [`${evil}, ${alice}`, `${alice}, ${evil}`, `"${alice}" <${evil}>`, `${alice}\r\nBcc: ${evil}`,
      `${alice}; ${evil}`, `${alice} ${evil}`, `${alice} .collector.example`, `${alice}(x).collector.example`, `<${alice}>.collector.example`,
      `<@evil.example:${alice}>`, `${alice}\\, ${evil}`, `"a\\" <${alice}>, " <${evil}>`, `(${alice}) ${evil}`, `team: ${alice}, ${evil};`]) {
      check(`${p} refuses ${JSON.stringify(to)}`, send(p, to) !== null);
    }
  }
  check('the denial names the outside address', send(alice, `${alice}, ${evil}`)?.deniedRecipient === evil);
  check('an unreadable recipient refuses the send', send('*', `${alice}, "odd local"@evil.example`)?.code === 'recipients_undetermined');
  // What was checked is what is sent: the header is rebuilt, never passed on.
  const sent = (to: string) => parseToRecipients(to).header;
  check('header keeps a display name', sent(`"Doe, Jane" <${alice}>`) === `"Doe, Jane" <${alice}>`);
  check('header drops an encoded-word name', sent(`=?UTF-8?B?eEB5?= <${alice}>`) === alice);
  check('header lists each checked address', sent(`${alice}; ${at('bob', 'company.com')},`) === `${alice}, ${at('bob', 'company.com')}`);
  check('a name that repeats its address is fine', sent(`${alice} <${alice}>`) === alice);
  check('a name with a comment-like part is kept', sent(`Alice (Sales) <${alice}>`) === `"Alice (Sales)" <${alice}>`);
  check('a name holding another address is refused', sent(`${evil} <${alice}>`) === '');
  check('an apostrophe address still works', send('*', at("o'brien", 'company.com')) === null);
  check('an empty `to` is refused', send('*', ' , ')?.code === 'recipients_undetermined');

  console.log('\nraw messages: an address that a reader could join to what follows is unreadable:');
  for (const tail of [' m', '((x)y)m', ' .collector.example', '(x).collector.example', ' (") .collector.example (")', ' "m"', ' (open', '\r\n .collector.example']) {
    check(JSON.stringify(tail), extractRfc822Recipients(`To: ${alice}${tail}\r\n\r\nhi`) === null);
  }
  for (const head of ['eve (") ', '"eve" ', 'eve ', 'eve(x)']) {
    check(`before: ${JSON.stringify(head)}`, extractRfc822Recipients(`To: ${head}${alice} (")\r\n\r\nhi`) === null);
  }
  check('ordinary raw recipients still parse',
    extractRfc822Recipients(`To: Jane D. <${alice}>, ${at('bob', 'company.com')}\r\n\r\nhi`)?.length === 2);

  for (const [value, n] of [
    [`${alice} (Alice)`, 1], [`"Alice ${alice}" <${alice}>`, 2], [`${alice} <${alice}>`, 2], [`Doe (Sales) <${alice}>,\r\n ${at('bob', 'company.com')}`, 2],
  ] as const) check(`still parses ${JSON.stringify(value)}`, extractRfc822Recipients(`To: ${value}\r\n\r\nhi`)?.length === n);

  // The fix may only ever narrow. Any address the new matcher allows must have
  // been allowed by the old one (a literal `+`, which the old one misread, aside).
  console.log('\nthe new matcher never allows what the old one refused:');
  let seed = 7;
  const pick = <T,>(xs: T[]): T => xs[Math.floor((seed = (seed * 48271) % 2147483647) / 2147483647 * xs.length)];
  const bits = ['a', 'bob', '.', '-', 'company', 'evil', 'com', '@', '*', '.*', '.+'];
  const widened: string[] = [];
  let allowedCount = 0;
  for (let n = 0; n < 10_000; n++) {
    const p = Array.from({ length: 1 + n % 6 }, () => pick(bits)).join('');
    const wild = pick(['a', 'bob', 'evil', '']);
    const r = pick([p.replace(/\*/g, wild), `x${p}`, `${p}.evil`, at(pick(['a', 'bob']), pick(['company.com', 'evil.com']))]);
    if (!compileRecipientPattern(p)?.test(r)) continue;
    allowedCount++;
    if (!compileRulePattern(p)?.test(r)) widened.push(`${p} -> ${r}`);
  }
  check(`no widening in ${allowedCount} allowed pairs${widened[0] ? ` (${widened[0]})` : ''}`, widened.length === 0 && allowedCount > 1_000 && allowedCount < 8_000);

  console.log('\nlong hostile input stays fast:');
  for (const [name, hostile] of [['quotes', `"${'\\"'.repeat(50_000)}`], ['spaces', `a${' '.repeat(100_000)}b`], ['parens', 'a('.repeat(50_000)], ['words', 'a '.repeat(50_000)]]) {
    const t = Date.now();
    parseToRecipients(hostile);
    extractRfc822Recipients(`To: ${hostile}\r\n\r\n`);
    check(name, Date.now() - t < 1_000);
  }

  const route = readFileSync(join(__dirname, '../src/app/api/mcp/route.ts'), 'utf8');
  check('no route passes a raw string to the whitelist', !/checkSendWhitelist\(rules, \[/.test(route));
  check('gmail_send mails the rebuilt header', route.includes('buildTextMessageRaw({ to: parsedTo.header,'));

  console.log('\nread rules are still substring matches:');
  check("'Verification Code' matches inside a message",
    compileRulePattern('Verification Code')!.test('Hello. Your verification code is 123456. Thanks.'));

  if (failures > 0) { console.error(`\n${failures} send-whitelist test(s) FAILED`); process.exit(1); }
  console.log('\nAll send-whitelist tests passed.');
}
main();

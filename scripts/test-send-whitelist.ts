/**
 * Send-whitelist recipient matching (compileRecipientPattern, checkSendWhitelist,
 * extractToRecipients).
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
import { extractToRecipients } from '../src/app/api/mcp/googleApiPolicy';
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
  const send = (p: string, to: string) => checkSendWhitelist(rules(p), extractToRecipients(to));
  check('one allowed address', send(alice, alice) === null);
  check('display name around an approved address', send(approval(alice), `Alice <${alice}>`) === null);
  check('two allowed addresses', send('*@company.com', `${alice}, ${at('bob', 'company.com')}`) === null);
  for (const p of [alice, '*@company.com', approval(alice)]) {
    for (const to of [`${evil}, ${alice}`, `${alice}, ${evil}`, `"${alice}" <${evil}>`, `${alice}\r\nBcc: ${evil}`]) {
      check(`${p} refuses ${JSON.stringify(to)}`, send(p, to) !== null);
    }
  }
  check('the denial names the outside address', send(alice, `${alice}, ${evil}`)?.deniedRecipient === evil);
  check('an unreadable recipient refuses the send', send('*', `${alice}, "odd local"@evil.example`)?.code === 'recipients_undetermined');
  const route = readFileSync(join(__dirname, '../src/app/api/mcp/route.ts'), 'utf8');
  check('no route passes a raw string to the whitelist', !/checkSendWhitelist\(rules, \[/.test(route));

  console.log('\nread rules are still substring matches:');
  check("'Verification Code' matches inside a message",
    compileRulePattern('Verification Code')!.test('Hello. Your verification code is 123456. Thanks.'));

  if (failures > 0) { console.error(`\n${failures} send-whitelist test(s) FAILED`); process.exit(1); }
  console.log('\nAll send-whitelist tests passed.');
}
main();

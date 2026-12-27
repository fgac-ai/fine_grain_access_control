/**
 * The sign-in page only ever returns to this site. Run: npx tsx scripts/test-sign-in-return.ts
 */
import { signInReturnUrl, signInStep } from '../src/lib/signInReturn';

const O = 'https://fgac.example';
const HOME = `${O}/dashboard`;
let failures = 0;
function check(input: string | null, want: string) {
  const got = signInReturnUrl(input, O);
  if (got !== want) { failures++; console.error(`  ✗ ${input} → ${got}, wanted ${want}`); } else console.log(`  ✓ ${input}`);
}
const approve = `${O}/dashboard/approve?a=sheets_write&k=1&r=x%2By&s=abc`;
check(null, HOME);
check(approve, approve);
check('/dashboard/accounts?x=1', `${O}/dashboard/accounts?x=1`);
for (const bad of ['https://evil.example/', '//evil.example/x', '/\\evil.example', '\\\\evil.example', 'javascript:alert(1)', 'data:text/html,x',
  'https://fgac.example.evil.example/', 'https://fgac.example@evil.example/', 'https://a:b@fgac.example/', 'http://fgac.example/', 'https://fgac.example:444/',
  '\t//evil.example', '/sign-in?redirect_url=x', '//', 'https://']) check(bad, HOME);
// A same-site path that starts with // stays on the site only as an absolute URL.
check(`${O}//evil.example`, `${O}//evil.example`);
const step = new URL(signInStep('/sign-in/sso-callback', approve, O));
if (step.searchParams.get('redirect_url') !== approve) { failures++; console.error('  ✗ step keeps the whole destination'); }
if (failures) process.exit(1);
console.log('All sign-in-return tests passed.');

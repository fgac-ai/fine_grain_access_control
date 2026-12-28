import { and, eq, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { accessRules, keyRuleAssignments, proxyKeys, users } from '@/db/schema';
import { driveTreeFlagOn } from '@/lib/featureFlags';
import { DRIVE_FULL_SCOPE, liveTokenScopes } from '@/lib/googleTokenScopes';
import { accessFromActionType, isAgentCreatedRule, settingsFromRules, DRIVE_SERVICE } from '@/lib/driveTreeAccess';

/** Has this user set up folder-based Drive access on any profile? Then a missing full Drive scope was lost, not never granted. */
export async function usesDriveTree(userId: string): Promise<boolean> {
  const key = await db.select({ id: proxyKeys.id }).from(proxyKeys)
    .where(and(eq(proxyKeys.userId, userId), isNotNull(proxyKeys.driveDefault))).limit(1);
  if (key.length > 0) return true;
  const rules = await db.select().from(accessRules)
    .where(and(eq(accessRules.userId, userId), eq(accessRules.service, DRIVE_SERVICE)));
  return rules.some(r => !isAgentCreatedRule(r));
}

/**
 * Does this ONE profile use the Drive tree model: a quick option saved, or any
 * drive-service setting applying to the key? Then the MCP route refuses every
 * Drive call on it while the full scope is missing, whatever `drive.file`
 * still covers. The approve page asks the same question, so it never says
 * "Approved" for a call that will be refused.
 */
export async function driveTreeConfigured(userId: string, proxyKeyId: string): Promise<boolean> {
  const [key] = await db.select({ driveDefault: proxyKeys.driveDefault }).from(proxyKeys).where(eq(proxyKeys.id, proxyKeyId)).limit(1);
  if (key?.driveDefault) return true;
  const rows = await db.select({ rule: accessRules, keyId: keyRuleAssignments.proxyKeyId }).from(accessRules)
    .leftJoin(keyRuleAssignments, eq(keyRuleAssignments.accessRuleId, accessRules.id))
    .where(and(eq(accessRules.userId, userId), eq(accessRules.service, DRIVE_SERVICE)));
  return settingsFromRules(rows.filter(r => r.keyId === null || r.keyId === proxyKeyId).map(r => r.rule)).size > 0;
}

/**
 * Would the agent on this profile be refused because Google dropped the full
 * Drive permission? False when the scopes cannot be read: an unanswered check
 * must not block an approval.
 */
export async function driveRestoreRequired(
  owner: { id: string; clerkUserId: string; email: string }, proxyKeyId: string, getToken: () => Promise<string | null>,
): Promise<boolean> {
  if (!await driveTreeFlagOn(owner) || !await driveTreeConfigured(owner.id, proxyKeyId)) return false;
  const token = await getToken();
  const scopes = token ? await liveTokenScopes(token) : null;
  return scopes !== null && !scopes.includes(DRIVE_FULL_SCOPE);
}

/**
 * The user's own Drive-card setting on this exact file, when it allows less
 * than `need`. That setting outranks per-file rules (decidingSettings), so an
 * approval that leaves it in place would change nothing. `read` can be raised
 * by an approval; `block` never is (lifting one stays a dashboard act). Folder
 * settings are ignored: approvals are about files. Null without the flag,
 * where these settings decide nothing.
 */
export async function lowerDriveSetting(userId: string, keyId: string, fileId: string, need: 'read' | 'write'): Promise<'read' | 'block' | null> {
  const rows = await db.select({ rule: accessRules, keyId: keyRuleAssignments.proxyKeyId }).from(accessRules)
    .leftJoin(keyRuleAssignments, eq(keyRuleAssignments.accessRuleId, accessRules.id))
    .where(and(eq(accessRules.userId, userId), eq(accessRules.service, DRIVE_SERVICE), eq(accessRules.targetResourceId, fileId)));
  const here = rows.filter(r => (r.keyId === null || r.keyId === keyId) && !isAgentCreatedRule(r.rule));
  const access = here.map(r => accessFromActionType(r.rule.actionType));
  const lower = access.includes('block') ? 'block'
    : access.length > 0 && need === 'write' && !access.includes('write') && here.every(r => r.rule.targetKind === 'file') ? 'read'
    : null;
  if (!lower) return null;
  const [owner] = await db.select({ clerkUserId: users.clerkUserId, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  return owner && await driveTreeFlagOn(owner) ? lower : null;
}

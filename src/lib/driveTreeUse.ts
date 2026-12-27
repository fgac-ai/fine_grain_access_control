import { and, eq, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { accessRules, keyRuleAssignments, proxyKeys, users } from '@/db/schema';
import { driveTreeFlagOn } from '@/lib/featureFlags';
import { accessFromActionType, isAgentCreatedRule, DRIVE_SERVICE } from '@/lib/driveTreeAccess';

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

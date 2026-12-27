import { and, eq, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { accessRules, keyRuleAssignments, proxyKeys } from '@/db/schema';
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
 * Does the user's own Drive-card setting on this exact file allow less than
 * `need`? That setting outranks per-file rules (decidingSettings), so an
 * approval that leaves it in place would change nothing.
 */
export async function driveSettingBelow(userId: string, keyId: string, fileId: string, need: 'read' | 'write'): Promise<boolean> {
  const rows = await db.select({ rule: accessRules, keyId: keyRuleAssignments.proxyKeyId }).from(accessRules)
    .leftJoin(keyRuleAssignments, eq(keyRuleAssignments.accessRuleId, accessRules.id))
    .where(and(eq(accessRules.userId, userId), eq(accessRules.service, DRIVE_SERVICE), eq(accessRules.targetResourceId, fileId)));
  const access = rows
    .filter(r => (r.keyId === null || r.keyId === keyId) && !isAgentCreatedRule(r.rule))
    .map(r => accessFromActionType(r.rule.actionType));
  if (access.length === 0) return false;
  return access.includes('block') || (need === 'write' && !access.includes('write'));
}

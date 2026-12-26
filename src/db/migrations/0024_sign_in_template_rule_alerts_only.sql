-- Move stored "Block Sign In Alerts" template rows from the bare word
-- 'sign-in' (seeded since 2026-09-04, and by 0023) to the phrase pattern new
-- template clicks seed (applyRecommendedSecurityRules).
--
-- Content rules read whole decoded bodies, and ordinary mail says "sign-in"
-- too: a product newsletter ("backup sign-in options"), a card issuer's fraud
-- tips ("Sign-In & Security"). Those were refused as sign-in alerts. The new
-- pattern needs alert wording around the word ("new sign-in", "sign-in
-- attempt", "sign-in to your"), across line wraps too, and still blocks sign-in
-- links, codes and one-time login URLs.
--
-- Scoped to rows the template wrote: exact name, exact old pattern. This file
-- re-runs on every build, so an owner who wants the bare word back should
-- rename the rule: a pre-2027-01-31 row with the template name and 'sign-in'
-- is moved again. Rules created after that date are never touched.
UPDATE "access_rules"
SET "regex_pattern" = '(new|unusual|suspicious|unrecognized|unknown|unexpected|recent|failed|blocked|prevented|successful|device|one-time)\s+sign-in|sign-in\s+(attempt|alert|activity|notification|detected|details|verification|was\s|from\s|on\s|to\s+your|link|code|request)|sign-in\S+(token|ticket|code|key|\w{20}|[\da-f]{8}-[\da-f]{4}-)', "updated_at" = now()
WHERE "service" = 'gmail'
  AND "action_type" = 'read_blacklist'
  AND "rule_name" = 'Block Sign In Alerts'
  AND "regex_pattern" = 'sign-in'
  AND "created_at" < '2027-01-31';

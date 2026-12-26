-- Move stored "Block Sign In Alerts" template rows from the bare word
-- 'sign-in' (seeded since 2026-09-04, and by 0023) to the phrase pattern new
-- template clicks seed (applyRecommendedSecurityRules).
--
-- Content rules read whole decoded bodies, and ordinary mail says "sign-in"
-- too: a product newsletter ("backup sign-in options"), a card issuer's fraud
-- tips ("Sign-In & Security"). Those were refused as sign-in alerts. The new
-- pattern needs alert wording around the word ("new sign-in", "sign-in
-- attempt", "sign-in to your"), and still blocks sign-in links and codes.
--
-- Scoped to rows the template wrote: exact name, exact old pattern. This file
-- re-runs on every build, so an owner who wants the bare word back should
-- rename the rule: a pre-2027-01-31 row with the template name and 'sign-in'
-- is moved again. Rules created after that date are never touched.
UPDATE "access_rules"
SET "regex_pattern" = '(new|unusual|suspicious|unrecognized|unknown|unexpected|recent|failed|blocked|prevented|successful) sign-in|sign-in (attempt|alert|activity|notification|detected|details|was |from |on |to your|link|code|request)|sign-in\S+(token|code|key)', "updated_at" = now()
WHERE "service" = 'gmail'
  AND "action_type" = 'read_blacklist'
  AND "rule_name" = 'Block Sign In Alerts'
  AND "regex_pattern" = 'sign-in'
  AND "created_at" < '2027-01-31';

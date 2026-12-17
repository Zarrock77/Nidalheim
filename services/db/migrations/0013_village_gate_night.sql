INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT NULL::uuid, 'nidalheim', 'ragnvald', 'gunnar', NULL, $$De nuit, la grande porte reste fermée : fais-la fermer à la tombée de la nuit et rouvrir au lever du jour.$$, 'seed'
WHERE NOT EXISTS (
  SELECT 1 FROM "village_instructions"
  WHERE "user_id" IS NULL AND "village_id" = 'nidalheim' AND "text" = $$De nuit, la grande porte reste fermée : fais-la fermer à la tombée de la nuit et rouvrir au lever du jour.$$
);
--> statement-breakpoint
INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT s."user_id", 'nidalheim', 'ragnvald', 'gunnar', NULL, $$De nuit, la grande porte reste fermée : fais-la fermer à la tombée de la nuit et rouvrir au lever du jour.$$, 'seed'
FROM "village_state" s
WHERE s."village_id" = 'nidalheim' AND NOT EXISTS (
  SELECT 1 FROM "village_instructions" i
  WHERE i."user_id" = s."user_id" AND i."village_id" = 'nidalheim' AND i."text" = $$De nuit, la grande porte reste fermée : fais-la fermer à la tombée de la nuit et rouvrir au lever du jour.$$
);

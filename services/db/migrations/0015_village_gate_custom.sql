DELETE FROM "village_instructions"
WHERE "village_id" = 'nidalheim' AND "issued_by" = 'ragnvald' AND "text" = $$De nuit, la grande porte reste fermée : fais-la fermer à la tombée de la nuit et rouvrir au lever du jour.$$;
--> statement-breakpoint
INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT NULL::uuid, 'nidalheim', 'gunnar', NULL, 'guard', $$La grande porte reste fermée : on ne l'ouvre que pour laisser passer quelqu'un qu'on a autorisé à entrer ou à sortir, et on la referme derrière lui.$$, 'seed'
WHERE NOT EXISTS (
  SELECT 1 FROM "village_instructions"
  WHERE "user_id" IS NULL AND "village_id" = 'nidalheim' AND "issued_by" = 'gunnar' AND "text" LIKE 'La grande porte reste fermée%'
);
--> statement-breakpoint
INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT s."user_id", 'nidalheim', 'gunnar', NULL, 'guard', t."text", 'seed'
FROM "village_state" s
CROSS JOIN (
  SELECT "text" FROM "village_instructions"
  WHERE "user_id" IS NULL AND "village_id" = 'nidalheim' AND "issued_by" = 'gunnar' AND "text" LIKE 'La grande porte reste fermée%'
) t
WHERE s."village_id" = 'nidalheim' AND NOT EXISTS (
  SELECT 1 FROM "village_instructions" i
  WHERE i."user_id" = s."user_id" AND i."village_id" = 'nidalheim' AND i."text" = t."text"
);
--> statement-breakpoint
UPDATE "npcs" SET "voice_id" = v."voice_id", "updated_at" = now()
FROM (VALUES
  ('knut', 'fbc431c6-7d79-4ef5-b1bb-aab9f579c690'),
  ('ulf', '5def377d-908b-4540-8bd7-3c968fcae351'),
  ('leif', 'ce74c4da-4aee-435d-bc6d-81d1a9367e12'),
  ('torvald', '93c98a2b-7d15-4f7b-8236-294b1e02b1c0'),
  ('ivar', 'd9f4af15-c402-4f50-bbda-d8823d028d6a'),
  ('sten', '8f1e9d27-96ff-405e-9213-7432a784ac0b')
) AS v("id", "voice_id")
WHERE "npcs"."id" = v."id";

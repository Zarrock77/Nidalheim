INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT NULL::uuid, 'nidalheim', 'gunnar', NULL, 'guard', $$Un inconnu qui n'a pas fait ses preuves ne touche pas la grande porte : dès qu'il s'y colle, même fermée, saisis-le et écarte-le de la porte. S'il entre malgré tout dans le village, poursuis-le, saisis-le et remets-le dehors.$$, 'seed'
WHERE NOT EXISTS (
  SELECT 1 FROM "village_instructions"
  WHERE "user_id" IS NULL AND "village_id" = 'nidalheim' AND "text" = $$Un inconnu qui n'a pas fait ses preuves ne touche pas la grande porte : dès qu'il s'y colle, même fermée, saisis-le et écarte-le de la porte. S'il entre malgré tout dans le village, poursuis-le, saisis-le et remets-le dehors.$$
);
--> statement-breakpoint
INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT s."user_id", 'nidalheim', 'gunnar', NULL, 'guard', $$Un inconnu qui n'a pas fait ses preuves ne touche pas la grande porte : dès qu'il s'y colle, même fermée, saisis-le et écarte-le de la porte. S'il entre malgré tout dans le village, poursuis-le, saisis-le et remets-le dehors.$$, 'seed'
FROM "village_state" s
WHERE s."village_id" = 'nidalheim' AND NOT EXISTS (
  SELECT 1 FROM "village_instructions" i
  WHERE i."user_id" = s."user_id" AND i."village_id" = 'nidalheim' AND i."text" = $$Un inconnu qui n'a pas fait ses preuves ne touche pas la grande porte : dès qu'il s'y colle, même fermée, saisis-le et écarte-le de la porte. S'il entre malgré tout dans le village, poursuis-le, saisis-le et remets-le dehors.$$
);

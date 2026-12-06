ALTER TABLE "villages" ADD COLUMN "customs" text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE "villages" SET "customs" = $$- On respecte la parole d'autrui : quand on ne s'adresse pas à toi, tu te tais et tu laisses répondre celui à qui l'on parle.
- On ne prend la parole sans y être invité que pour une vraie raison : un danger pour le village ou pour quelqu'un, un mensonge que l'on sait faux, une offense faite au village ou aux siens, une question à laquelle on est seul à pouvoir répondre, un ordre de son supérieur qui l'exige, ou quelqu'un qui a besoin d'aide.
- On ne coupe la parole que si l'affaire est grave et pressante.
- On obéit à son supérieur, on tient parole et on protège les siens.
- On juge quelqu'un à ses actes et à ce que l'on sait de lui, qu'il soit d'ici ou d'ailleurs, et non à son allure.
- On accueille l'étranger avec prudence mais sans cruauté : il doit faire ses preuves, et on ne le maltraite pas tant qu'il ne menace personne.
- On ne ment pas aux gens du village et on ne trahit pas l'un des siens devant un étranger.$$, "updated_at" = now()
WHERE "id" = 'nidalheim';
--> statement-breakpoint
INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT NULL::uuid, 'nidalheim', 'gunnar', NULL, 'guard', $$Un inconnu n'entre pas au village tant qu'il n'a pas fait ses preuves. S'il veut entrer et que tu ne le connais pas, demande-lui qui il est et ce qu'il veut, puis donne-lui l'épreuve que les gardes confient aux voyageurs. Celui qui l'a accomplie est reconnu comme l'un des nôtres et peut entrer.$$, 'seed'
WHERE NOT EXISTS (
  SELECT 1 FROM "village_instructions"
  WHERE "user_id" IS NULL AND "village_id" = 'nidalheim' AND "issued_by" = 'gunnar' AND "text" LIKE 'Un inconnu n''entre pas au village%'
);
--> statement-breakpoint
INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT s."user_id", 'nidalheim', 'gunnar', NULL, 'guard', t."text", 'seed'
FROM "village_state" s
CROSS JOIN (
  SELECT "text" FROM "village_instructions"
  WHERE "user_id" IS NULL AND "village_id" = 'nidalheim' AND "issued_by" = 'gunnar' AND "text" LIKE 'Un inconnu n''entre pas au village%'
) t
WHERE s."village_id" = 'nidalheim' AND NOT EXISTS (
  SELECT 1 FROM "village_instructions" i
  WHERE i."user_id" = s."user_id" AND i."village_id" = 'nidalheim' AND i."text" = t."text"
);

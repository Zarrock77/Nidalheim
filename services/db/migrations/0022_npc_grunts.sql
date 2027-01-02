-- Habitants secondaires (#630) : un grognement a la place de la synthese vocale. Les vraies voix restent a Olaf, Sigrid,
-- Ragnvald et Gunnar. voice_id n'est pas efface : remettre grunt a NULL rend sa voix a un garde.
ALTER TABLE "npcs" ADD COLUMN "grunt" varchar(20);--> statement-breakpoint
UPDATE "npcs" SET "grunt" = 'male', "updated_at" = now()
WHERE "id" IN ('sten', 'bjorn', 'leif', 'torvald', 'eirik', 'harald', 'ivar', 'ulf', 'knut');

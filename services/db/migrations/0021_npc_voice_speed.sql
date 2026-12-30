ALTER TABLE "npcs" ADD COLUMN "voice_speed" real DEFAULT 1 NOT NULL;--> statement-breakpoint
-- Debit habituel de chacun, d apres sa fiche (0012) : Gunnar parle vite, Bjorn lentement, Ragnvald pese ses mots.
UPDATE "npcs" SET "voice_speed" = v."voice_speed", "updated_at" = now()
FROM (VALUES
  ('ragnvald', 0.88), ('gunnar', 1.15), ('olaf', 0.92), ('sten', 1.1), ('bjorn', 0.82), ('leif', 1.12), ('torvald', 0.95),
  ('eirik', 0.9), ('harald', 1.08), ('ivar', 1.05), ('ulf', 0.93), ('knut', 1.05), ('sigrid', 0.92)
) AS v("id", "voice_speed")
WHERE "npcs"."id" = v."id";

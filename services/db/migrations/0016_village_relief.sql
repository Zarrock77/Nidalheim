UPDATE "villages" SET "customs" = replace("customs", $$- On ne coupe la parole$$, $$- On ne redit pas ce qu'un autre vient de dire ou de demander : on laisse répondre celui à qui l'on s'est adressé, et l'on ne parle que si l'on a quelque chose de neuf à apporter.
- On ne coupe la parole$$), "updated_at" = now()
WHERE "id" = 'nidalheim' AND "customs" NOT LIKE '%On ne redit pas%';
--> statement-breakpoint
UPDATE "village_assignments" SET "to_hour" = 12
WHERE "village_id" = 'nidalheim' AND "npc_id" = 'ulf' AND "place" = 'gate_winch' AND "source" = 'seed' AND "from_hour" = 6 AND "to_hour" = 13;
--> statement-breakpoint
UPDATE "village_assignments" SET "from_hour" = 12
WHERE "village_id" = 'nidalheim' AND "npc_id" = 'knut' AND "place" = 'gate_winch' AND "source" = 'seed' AND "from_hour" = 13 AND "to_hour" = 20;

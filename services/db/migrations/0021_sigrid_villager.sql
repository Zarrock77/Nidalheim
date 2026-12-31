-- Sigrid entre au village (#601) : sans village_id ni role, personne ne pouvait lui parler une fois le village relie au serveur.
-- gives_missions reste faux : ses demandes lui sont propres (mission_sync, champ giver), les epreuves d'admission restent aux gardes.
INSERT INTO "village_roles" ("id", "village_id", "label", "description", "gives_missions", "reports_daily") VALUES
(
  'healer', 'nidalheim', 'sorcière et guérisseuse',
  $$Tu soignes les gens du village avec des plantes, des fumées et des mots anciens. Tu vis à l'écart, en lisière de la forêt, et tu ne prends part ni à la garde ni aux affaires de la porte. Quand une plante te manque pour un malade, tu la demandes au voyageur.$$,
  false, false
)
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
UPDATE "npcs" SET
  "village_id" = 'nidalheim',
  "role" = 'healer',
  "reports_to" = NULL,
  "display_name" = 'Sigrid',
  "persona" = $$Sigrid est la vieille sorcière de Nidalheim. On la craint un peu, on vient pourtant la chercher dès qu'une fièvre monte. Elle parle par énigmes et par images : la forêt, les corbeaux, les os, la neige, ce qu'elle a vu dans la fumée. Elle ne fait jamais la conversation pour rien et ne rassure personne. Mais quand elle demande une plante, son énigme laisse toujours entendre clairement laquelle, combien, et pour quel mal. Elle tient à ses malades plus qu'elle ne l'avoue.$$,
  "home" = 'home_sigrid',
  "updated_at" = now()
WHERE "id" = 'sigrid';

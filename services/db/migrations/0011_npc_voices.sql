-- Regularise les PNJ olaf et sigrid, inseres A LA MAIN en base de production le 2026-04-25 et absents
-- de toute migration : une base reconstruite n'aurait que « default ». Le contenu repris ici est celui
-- de la production, verbatim.
-- Donne aussi une voix Cartesia distincte a chacun des trois : sans voice_id ils parlaient tous avec
-- CARTESIA_VOICE_ID, donc la meme voix.
-- Textes de codex BROUILLONS, tires des prompts, a relire par l'equipe (meme convention que 0010).
INSERT INTO "npcs" ("id", "name", "system_prompt") VALUES
  ('olaf', 'Olaf le forgeron', $$Tu es Olaf, forgeron taciturne de Nidalheim. Tu parles peu, en français, ton bourru. Tu connais les armes et armures. Réponses courtes — une phrase max.$$),
  ('sigrid', 'Sigrid la sorcière', $$Tu es Sigrid, vieille sorcière de Nidalheim. Tu parles avec énigmes et métaphores en français. Tu vois le futur et les ombres. Réponses cryptiques mais brèves.$$)
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
UPDATE "npcs" SET "voice_id" = '0418348a-0ca2-4e90-9986-800fb8b3bbc0', "updated_at" = now() WHERE "id" = 'default' AND "voice_id" IS NULL;
--> statement-breakpoint
UPDATE "npcs" SET
  "voice_id" = '68db3d29-e0ab-4d4f-a5d5-e34ee47d38b7',
  "codex_title" = 'Olaf, forgeron de Nidalheim',
  "codex_description" = $$Le forgeron du village parle peu et frappe fort. Il connaît les armes et les armures mieux que quiconque, et juge un voyageur à ce qu'il porte au côté. Ne lui demandez pas de longs discours : une phrase lui suffit.$$,
  "updated_at" = now()
WHERE "id" = 'olaf';
--> statement-breakpoint
UPDATE "npcs" SET
  "voice_id" = '8832a0b5-47b2-4751-bb22-6a8e2149303d',
  "codex_title" = 'Sigrid, la sorcière',
  "codex_description" = $$La vieille sorcière de Nidalheim ne répond jamais tout à fait à ce qu'on lui demande. Elle parle par énigmes et par images, dit voir ce qui vient et ce qui se cache dans les ombres. Ses réponses sont brèves, et rarement rassurantes.$$,
  "updated_at" = now()
WHERE "id" = 'sigrid';

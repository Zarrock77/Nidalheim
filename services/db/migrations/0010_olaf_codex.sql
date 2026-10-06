-- Fiche du glossaire pour Olaf (le PNJ « default » EST Olaf, voir 0005_olaf_identity).
-- Texte BROUILLON, tiré de son prompt (gardien du village, vieux guerrier viking, bourru mais juste, fier et
-- protecteur, bref avec de l'humour, se souvient du joueur). A relire par l'equipe : le passe d'Olaf, son
-- apparence et le fait qu'il confie des epreuves n'y figurent pas, faute de source validee.
UPDATE "npcs" SET
  "codex_title" = 'Olaf, gardien du village',
  "codex_description" = $$Vieux guerrier viking, Olaf veille sur le village de Nidalheim. Bourru mais juste, il est fier de son village et prêt à le défendre. Il n'est pas homme à faire de longs discours : quelques mots, un peu d'humour, et il n'oublie rien de ce qu'on lui a dit.$$,
  "updated_at" = now()
WHERE "id" = 'default';

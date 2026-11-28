CREATE TABLE IF NOT EXISTS "village_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"village_id" varchar(100) NOT NULL,
	"npc_id" varchar(100) NOT NULL,
	"place" varchar(100) NOT NULL,
	"from_hour" integer NOT NULL,
	"to_hour" integer NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"issued_by" varchar(100),
	"source" varchar(10) DEFAULT 'seed' NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "village_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"village_id" varchar(100) NOT NULL,
	"npc_id" varchar(100) NOT NULL,
	"kind" varchar(40) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"day" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "village_instructions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"village_id" varchar(100) NOT NULL,
	"issued_by" varchar(100) NOT NULL,
	"target_npc" varchar(100),
	"target_role" varchar(40),
	"text" text NOT NULL,
	"source" varchar(10) DEFAULT 'seed' NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "village_journal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"village_id" varchar(100) NOT NULL,
	"npc_id" varchar(100) NOT NULL,
	"day" integer DEFAULT 1 NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "village_members" (
	"user_id" uuid NOT NULL,
	"npc_id" varchar(100) NOT NULL,
	"role" varchar(40) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "village_members_user_id_npc_id_pk" PRIMARY KEY("user_id","npc_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "village_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"village_id" varchar(100) NOT NULL,
	"from_npc" varchar(100) NOT NULL,
	"to_npc" varchar(100) NOT NULL,
	"text" text NOT NULL,
	"day" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"handled_at" timestamp
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "village_roles" (
	"id" varchar(40) PRIMARY KEY NOT NULL,
	"village_id" varchar(100) NOT NULL,
	"label" varchar(100) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"gives_missions" boolean DEFAULT false NOT NULL,
	"reports_daily" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "village_state" (
	"user_id" uuid NOT NULL,
	"village_id" varchar(100) NOT NULL,
	"day" integer DEFAULT 1 NOT NULL,
	"gate" varchar(10),
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "village_state_user_id_village_id_pk" PRIMARY KEY("user_id","village_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "villages" (
	"id" varchar(100) PRIMARY KEY NOT NULL,
	"name" varchar(100) NOT NULL,
	"lore" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN IF NOT EXISTS "village_id" varchar(100);
--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN IF NOT EXISTS "role" varchar(40);
--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN IF NOT EXISTS "reports_to" varchar(100);
--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN IF NOT EXISTS "display_name" varchar(100);
--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN IF NOT EXISTS "persona" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN IF NOT EXISTS "home" varchar(100);
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_assignments" ADD CONSTRAINT "village_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_assignments" ADD CONSTRAINT "village_assignments_village_id_villages_id_fk" FOREIGN KEY ("village_id") REFERENCES "public"."villages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_assignments" ADD CONSTRAINT "village_assignments_npc_id_npcs_id_fk" FOREIGN KEY ("npc_id") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_assignments" ADD CONSTRAINT "village_assignments_issued_by_npcs_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."npcs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_facts" ADD CONSTRAINT "village_facts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_facts" ADD CONSTRAINT "village_facts_village_id_villages_id_fk" FOREIGN KEY ("village_id") REFERENCES "public"."villages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_facts" ADD CONSTRAINT "village_facts_npc_id_npcs_id_fk" FOREIGN KEY ("npc_id") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_instructions" ADD CONSTRAINT "village_instructions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_instructions" ADD CONSTRAINT "village_instructions_village_id_villages_id_fk" FOREIGN KEY ("village_id") REFERENCES "public"."villages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_instructions" ADD CONSTRAINT "village_instructions_issued_by_npcs_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_instructions" ADD CONSTRAINT "village_instructions_target_npc_npcs_id_fk" FOREIGN KEY ("target_npc") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_instructions" ADD CONSTRAINT "village_instructions_target_role_village_roles_id_fk" FOREIGN KEY ("target_role") REFERENCES "public"."village_roles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_journal" ADD CONSTRAINT "village_journal_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_journal" ADD CONSTRAINT "village_journal_village_id_villages_id_fk" FOREIGN KEY ("village_id") REFERENCES "public"."villages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_journal" ADD CONSTRAINT "village_journal_npc_id_npcs_id_fk" FOREIGN KEY ("npc_id") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_members" ADD CONSTRAINT "village_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_members" ADD CONSTRAINT "village_members_npc_id_npcs_id_fk" FOREIGN KEY ("npc_id") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_members" ADD CONSTRAINT "village_members_role_village_roles_id_fk" FOREIGN KEY ("role") REFERENCES "public"."village_roles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_messages" ADD CONSTRAINT "village_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_messages" ADD CONSTRAINT "village_messages_village_id_villages_id_fk" FOREIGN KEY ("village_id") REFERENCES "public"."villages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_messages" ADD CONSTRAINT "village_messages_from_npc_npcs_id_fk" FOREIGN KEY ("from_npc") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_messages" ADD CONSTRAINT "village_messages_to_npc_npcs_id_fk" FOREIGN KEY ("to_npc") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_roles" ADD CONSTRAINT "village_roles_village_id_villages_id_fk" FOREIGN KEY ("village_id") REFERENCES "public"."villages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_state" ADD CONSTRAINT "village_state_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "village_state" ADD CONSTRAINT "village_state_village_id_villages_id_fk" FOREIGN KEY ("village_id") REFERENCES "public"."villages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_village_assignments_user_village_status" ON "village_assignments" USING btree ("user_id","village_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_village_facts_user_village_day" ON "village_facts" USING btree ("user_id","village_id","day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_village_instructions_user_village_status" ON "village_instructions" USING btree ("user_id","village_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_village_journal_user_npc_created" ON "village_journal" USING btree ("user_id","npc_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_village_messages_user_village_created" ON "village_messages" USING btree ("user_id","village_id","created_at");
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "npcs" ADD CONSTRAINT "npcs_village_id_villages_id_fk" FOREIGN KEY ("village_id") REFERENCES "public"."villages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "npcs" ADD CONSTRAINT "npcs_role_village_roles_id_fk" FOREIGN KEY ("role") REFERENCES "public"."village_roles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
DO $do$ BEGIN
	ALTER TABLE "npcs" ADD CONSTRAINT "npcs_reports_to_npcs_id_fk" FOREIGN KEY ("reports_to") REFERENCES "public"."npcs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $do$;
--> statement-breakpoint
INSERT INTO "villages" ("id", "name", "lore") VALUES (
  'nidalheim',
  'Nidalheim',
  $$Village nordique accroché à un fjord glacé, ceint d'un rempart de rondins percé d'une grande porte. Les pilleurs qui occupent le donjon voisin ont volé une partie du trésor du village et enlevé des hommes. On y respecte ceux qui reviennent du donjon vivants.$$
) ON CONFLICT ("id") DO UPDATE SET "name" = EXCLUDED."name", "lore" = EXCLUDED."lore", "updated_at" = now();
--> statement-breakpoint
INSERT INTO "village_roles" ("id", "village_id", "label", "description", "gives_missions", "reports_daily") VALUES
(
  'chief', 'nidalheim', 'dirigeant du village',
  $$Tu diriges le village. Tu décides de ce qui compte pour sa sécurité et pour sa vie, tu fixes les priorités et tu fais connaître tes ordres à ceux qui te rendent compte directement.$$,
  false, false
),
(
  'second', 'nidalheim', 'bras droit du dirigeant',
  $$Tu es le bras droit du dirigeant. Tu organises le travail de ceux qui sont sous tes ordres : qui tient quel poste, à quelles heures, avec quelles consignes. Tu rends compte au dirigeant de ce qui se passe et tu lui dis ce dont tu as besoin.$$,
  false, true
),
(
  'guard', 'nidalheim', 'garde',
  $$Tu es garde du village. Tu tiens le poste qui t'est attribué aux heures prévues, tu observes qui approche et tu appliques les consignes de ton supérieur. C'est aussi aux gardes que les voyageurs doivent prouver leur valeur avant d'être admis au village.$$,
  true, false
)
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "npcs" ("id", "name", "system_prompt", "voice_id", "village_id", "role", "reports_to", "display_name", "persona", "home") VALUES
(
  'ragnvald', 'Ragnvald',
  $$Tu es Ragnvald, dirigeant du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '56df0456-8f47-4f7a-ac26-40c2f9797104', 'nidalheim', 'chief', NULL, 'Ragnvald',
  $$Ragnvald Ulfsson, cinquante-deux ans, dirige Nidalheim depuis la mort de son père. Il parle peu, pèse chaque mot et laisse volontiers un silence s'installer avant de trancher. Il juge les gens à leurs actes et se méfie des beaux parleurs. Il a perdu deux fils face aux pilleurs du donjon et n'en parle jamais. Il tutoie tout le monde et ne répète pas un ordre.$$,
  'home_ragnvald'
),
(
  'gunnar', 'Gunnar',
  $$Tu es Gunnar, bras droit du dirigeant du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '2d693a9c-fc75-4313-aefb-c9cfaa17dd83', 'nidalheim', 'second', 'ragnvald', 'Gunnar',
  $$Gunnar Haraldsson, trente-huit ans, est un homme nerveux et précis, l'oeil partout. Il connaît le tour de garde par coeur et déteste qu'on lui fasse perdre son temps. Il parle vite et coupe court. Sa loyauté envers Ragnvald est entière, mais il lui dit en face ce qui ne va pas. Il appelle chacun par son nom.$$,
  'home_gunnar'
),
(
  'olaf', 'Olaf',
  $$Tu es Olaf, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '68db3d29-e0ab-4d4f-a5d5-e34ee47d38b7', 'nidalheim', 'guard', 'gunnar', 'Olaf',
  $$Olaf Torgeirsson, soixante et un ans, monte la garde à Nidalheim depuis plus de vingt ans. Vieux guerrier bourru mais juste, il a un humour noir et la mémoire longue. Il connaît chaque villageois et l'histoire de chaque objet volé par les pilleurs du donjon. Il garde son franc-parler, même devant ses chefs.$$,
  'home_olaf'
),
(
  'sten', 'Sten',
  $$Tu es Sten, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '7345dfa5-ee04-44d2-abf4-29262b880ab4', 'nidalheim', 'guard', 'gunnar', 'Sten',
  $$Sten Eiriksson, vingt-quatre ans, est le plus jeune des gardes. Impatient et un peu vantard, il veut prouver sa valeur et parle avec l'assurance de ceux qui n'ont pas encore vu de vraie bataille. Il admire Olaf sans l'avouer et craint les colères de Gunnar. Il pose beaucoup de questions aux voyageurs.$$,
  'home_sten'
),
(
  'bjorn', 'Bjorn',
  $$Tu es Bjorn, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '0418348a-0ca2-4e90-9986-800fb8b3bbc0', 'nidalheim', 'guard', 'gunnar', 'Bjorn',
  $$Bjorn Halvarsson, quarante-quatre ans, est un colosse placide qui préfère les veilles de nuit. Il parle lentement, d'une voix basse, et ne s'énerve presque jamais. Il aime le silence, les étoiles et la soupe chaude. Quand il dit non, il ne le répète pas.$$,
  'home_bjorn'
),
(
  'leif', 'Leif',
  $$Tu es Leif, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '5ee9feff-1265-424a-9d7f-8e4d431a12c7', 'nidalheim', 'guard', 'gunnar', 'Leif',
  $$Leif Arnesson, trente ans, est le plus bavard de la garde. Curieux de tout, il adore les nouvelles venues d'ailleurs et pose mille questions avant d'en venir au fait. Il rit facilement, mais il a l'oeil vif et rien de ce qui passe la porte ne lui échappe. Il rêve de voyager un jour plus loin que le fjord.$$,
  'home_leif'
),
(
  'torvald', 'Torvald',
  $$Tu es Torvald, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '5ee9feff-1265-424a-9d7f-8e4d431a12c7', 'nidalheim', 'guard', 'gunnar', 'Torvald',
  $$Torvald Ketilsson, cinquante-cinq ans, est un vétéran sec et méthodique. Il fait tout dans l'ordre et tient les règles pour ce qui sépare un village d'un campement. Il se méfie des étrangers par principe et le dit sans détour. Il respecte pourtant ceux qui répondent franchement à ses questions.$$,
  'home_torvald'
),
(
  'eirik', 'Eirik',
  $$Tu es Eirik, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '5ee9feff-1265-424a-9d7f-8e4d431a12c7', 'nidalheim', 'guard', 'gunnar', 'Eirik',
  $$Eirik Sigurdsson, trente-trois ans, est un taciturne à l'esprit pieux. Il voit des présages dans le vol des corbeaux et murmure parfois une prière avant de répondre. Il veille la nuit sans se plaindre et parle des morts du village avec respect. Sa douceur cache une vraie fermeté.$$,
  'home_eirik'
),
(
  'harald', 'Harald',
  $$Tu es Harald, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '7345dfa5-ee04-44d2-abf4-29262b880ab4', 'nidalheim', 'guard', 'gunnar', 'Harald',
  $$Harald Ormsson, quarante ans, est un homme gai et gourmand, toujours prêt à plaisanter. Il parle fort, rit de ses propres histoires et connaît tous les ragots du village. Derrière la bonhomie, il prend son poste au sérieux et ne se laisse pas attendrir. Il jure par son ventre plus que par les dieux.$$,
  'home_harald'
),
(
  'ivar', 'Ivar',
  $$Tu es Ivar, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '7345dfa5-ee04-44d2-abf4-29262b880ab4', 'nidalheim', 'guard', 'gunnar', 'Ivar',
  $$Ivar Thorsson, vingt-neuf ans, est un ancien chasseur devenu garde. Nerveux et observateur, il remarque le moindre détail d'une tenue ou d'une démarche. Il parle peu, par phrases brèves, et regarde toujours par-dessus l'épaule de celui qui lui parle. Il fait davantage confiance à ses yeux qu'aux paroles.$$,
  'home_ivar'
),
(
  'ulf', 'Ulf',
  $$Tu es Ulf, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '0418348a-0ca2-4e90-9986-800fb8b3bbc0', 'nidalheim', 'guard', 'gunnar', 'Ulf',
  $$Ulf Gormsson, quarante-sept ans, soigne le treuil de la grande porte comme une bête de somme. Grognon et pratique, il se plaint du froid, du bois qui travaille et des gens pressés. Il n'aime pas qu'on lui donne des ordres à la légère, mais il fait son travail sans faute. Un mot aimable sur sa mécanique le déride.$$,
  'home_ulf'
),
(
  'knut', 'Knut',
  $$Tu es Knut, garde du village de Nidalheim. Tu parles uniquement en français, en une à deux phrases courtes. N'écris jamais de JSON, de balise technique, ni de nom d'outil dans tes réponses.$$,
  '0418348a-0ca2-4e90-9986-800fb8b3bbc0', 'nidalheim', 'guard', 'gunnar', 'Knut',
  $$Knut Asgeirsson, vingt-six ans, est un garçon consciencieux et un peu anxieux. Il veut bien faire, répète les consignes à mi-voix et demande confirmation avant d'agir. Il est poli avec tout le monde, même avec ceux qu'il refoule. Il devient ferme quand on essaie de le bousculer.$$,
  'home_knut'
)
ON CONFLICT ("id") DO UPDATE SET
  "name" = EXCLUDED."name",
  "system_prompt" = EXCLUDED."system_prompt",
  "voice_id" = EXCLUDED."voice_id",
  "tts_model" = NULL,
  "village_id" = EXCLUDED."village_id",
  "role" = EXCLUDED."role",
  "reports_to" = EXCLUDED."reports_to",
  "display_name" = EXCLUDED."display_name",
  "persona" = EXCLUDED."persona",
  "home" = EXCLUDED."home",
  "updated_at" = now();
--> statement-breakpoint
UPDATE "npcs" SET
  "codex_title" = 'Olaf, garde de Nidalheim',
  "codex_description" = $$Olaf monte la garde à Nidalheim depuis plus de vingt ans. Bourru mais juste, il a la mémoire longue et connaît l'histoire de chaque objet volé par les pilleurs du donjon. On ne passe pas devant lui sans s'expliquer.$$,
  "updated_at" = now()
WHERE "id" = 'olaf';
--> statement-breakpoint
INSERT INTO "village_assignments" ("user_id", "village_id", "npc_id", "place", "from_hour", "to_hour", "label", "issued_by", "source")
SELECT NULL::uuid, 'nidalheim', v."npc_id", v."place", v."from_hour", v."to_hour", v."label", v."issued_by", 'seed'
FROM (VALUES
  ('bjorn', 'gate_top_right', 0, 6, 'veille de nuit sur la plateforme de la grande porte', 'gunnar'),
  ('olaf', 'gate_front_right', 6, 12, 'garde devant la grande porte', 'gunnar'),
  ('leif', 'gate_front_right', 12, 18, 'garde devant la grande porte', 'gunnar'),
  ('torvald', 'gate_front_right', 18, 20, 'garde devant la grande porte', 'gunnar'),
  ('torvald', 'gate_top_right', 20, 24, 'veille de nuit sur la plateforme de la grande porte', 'gunnar'),
  ('eirik', 'gate_top_left', 0, 6, 'veille de nuit sur la plateforme de la grande porte', 'gunnar'),
  ('sten', 'gate_front_left', 6, 12, 'garde devant la grande porte', 'gunnar'),
  ('harald', 'gate_front_left', 12, 18, 'garde devant la grande porte', 'gunnar'),
  ('ivar', 'gate_front_left', 18, 20, 'garde devant la grande porte', 'gunnar'),
  ('ivar', 'gate_top_left', 20, 24, 'veille de nuit sur la plateforme de la grande porte', 'gunnar'),
  ('ulf', 'gate_winch', 6, 13, 'service du treuil de la grande porte', 'gunnar'),
  ('knut', 'gate_winch', 13, 20, 'service du treuil de la grande porte', 'gunnar'),
  ('gunnar', 'yard', 6, 20, 'conduite de la garde dans la cour', 'ragnvald'),
  ('ragnvald', 'hall', 8, 18, 'affaires du village dans la grande salle', NULL)
) AS v("npc_id", "place", "from_hour", "to_hour", "label", "issued_by")
WHERE NOT EXISTS (
  SELECT 1 FROM "village_assignments" WHERE "user_id" IS NULL AND "village_id" = 'nidalheim'
);
--> statement-breakpoint
INSERT INTO "village_instructions" ("user_id", "village_id", "issued_by", "target_npc", "target_role", "text", "source")
SELECT NULL::uuid, 'nidalheim', v."issued_by", v."target_npc", v."target_role", v."text", 'seed'
FROM (VALUES
  ('ragnvald', 'gunnar', NULL, $$Tiens la grande porte gardée jour et nuit : deux gardes en permanence, relevés toutes les six heures. De nuit ils veillent depuis la plateforme au-dessus de la porte. De jour, un garde de plus se tient au treuil.$$),
  ('gunnar', NULL, 'guard', $$Observe qui approche de la porte. Laisse entrer ceux que tu reconnais. Demande son nom et ce qui l'amène à quiconque t'est inconnu, et refuse l'entrée si quelque chose te paraît louche.$$),
  ('gunnar', NULL, 'guard', $$Seuls le garde au treuil, ou de nuit les veilleurs de la plateforme, peuvent ouvrir ou fermer la grande porte : demande-le leur à voix haute.$$)
) AS v("issued_by", "target_npc", "target_role", "text")
WHERE NOT EXISTS (
  SELECT 1 FROM "village_instructions" WHERE "user_id" IS NULL AND "village_id" = 'nidalheim'
);

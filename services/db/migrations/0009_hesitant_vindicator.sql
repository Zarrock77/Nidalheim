CREATE TABLE "npc_discoveries" (
	"user_id" uuid NOT NULL,
	"npc_id" varchar(100) NOT NULL,
	"first_met_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "npc_discoveries_user_id_npc_id_pk" PRIMARY KEY("user_id","npc_id")
);
--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN "codex_title" varchar(120);--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN "codex_description" text;--> statement-breakpoint
ALTER TABLE "npc_discoveries" ADD CONSTRAINT "npc_discoveries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "npc_discoveries" ADD CONSTRAINT "npc_discoveries_npc_id_npcs_id_fk" FOREIGN KEY ("npc_id") REFERENCES "public"."npcs"("id") ON DELETE cascade ON UPDATE no action;
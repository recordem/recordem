-- Search without accents ("reuniao" finds "reunião"): 'simple' after unaccent. No stemming, as calls mix languages.
CREATE EXTENSION IF NOT EXISTS unaccent;--> statement-breakpoint
CREATE TEXT SEARCH CONFIGURATION recordem (COPY = simple);--> statement-breakpoint
ALTER TEXT SEARCH CONFIGURATION recordem ALTER MAPPING FOR hword, hword_part, word WITH unaccent, simple;--> statement-breakpoint
CREATE TABLE "chat_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"workspace_id" text NOT NULL,
	"owner" text NOT NULL,
	"question" text NOT NULL,
	"answer" text,
	"failed" boolean DEFAULT false NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"during_ms" integer,
	"model" text,
	"usage" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chats" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"owner" text NOT NULL,
	"meeting_id" uuid,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "dictations_search";--> statement-breakpoint
DROP INDEX "transcripts_search";--> statement-breakpoint
ALTER TABLE "chat_turns" ADD CONSTRAINT "chat_turns_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_turns_chat" ON "chat_turns" USING btree ("chat_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_turns_owner" ON "chat_turns" USING btree ("workspace_id","owner","created_at");--> statement-breakpoint
CREATE INDEX "chats_owner_updated" ON "chats" USING btree ("workspace_id","owner","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "chats_meeting" ON "chats" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX "dictations_search" ON "dictations" USING gin (to_tsvector('recordem', "text"));--> statement-breakpoint
CREATE INDEX "transcripts_search" ON "transcripts" USING gin (jsonb_to_tsvector('recordem', jsonb_path_query_array("segments", '$[*].text'), '["string"]'));
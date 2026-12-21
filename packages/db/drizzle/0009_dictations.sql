CREATE TABLE "dictations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"owner" text NOT NULL,
	"client" text,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"text" text NOT NULL,
	"language" text,
	"model" text,
	"app" text,
	"audio_key" text,
	"audio_type" text,
	"audio_bytes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "dictations_owner_started" ON "dictations" USING btree ("workspace_id","owner","started_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "dictations_search" ON "dictations" USING gin (to_tsvector('simple', "text"));
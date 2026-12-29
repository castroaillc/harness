CREATE TABLE "llm_connection" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"base_url" text,
	"encrypted_api_key" text,
	"model" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "llm_connection" ADD CONSTRAINT "llm_connection_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_connection_user_id_idx" ON "llm_connection" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "llm_connection_one_default_idx" ON "llm_connection" USING btree ("user_id") WHERE "llm_connection"."is_default";
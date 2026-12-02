CREATE TABLE "actions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"position_id" uuid NOT NULL,
	"type" text NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"mark_px" numeric NOT NULL,
	"target" numeric NOT NULL,
	"held_before" numeric NOT NULL,
	"held_after" numeric NOT NULL,
	"cloid" text,
	"fill_px" numeric,
	"fill_sz" numeric,
	"fee_usd" numeric DEFAULT 0 NOT NULL,
	"builder_fee_usd" numeric DEFAULT 0 NOT NULL,
	"batch_id" integer
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_address" text NOT NULL,
	"agent_address" text,
	"enc_private_key" "bytea",
	"key_version" integer,
	"name" text,
	"valid_until" timestamp with time zone,
	"status" text DEFAULT 'requested' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "batches" (
	"id" serial PRIMARY KEY NOT NULL,
	"from_action" bigint NOT NULL,
	"to_action" bigint NOT NULL,
	"count" integer NOT NULL,
	"root" text NOT NULL,
	"json" text NOT NULL,
	"paper" boolean NOT NULL,
	"tx_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"anchored_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "engine_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_address" text NOT NULL,
	"action" text NOT NULL,
	"coin" text NOT NULL,
	"payload" jsonb NOT NULL,
	"chain_id" integer NOT NULL,
	"signature" text NOT NULL,
	"nonce" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"error" text,
	"position_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_address" text NOT NULL,
	"coin" text NOT NULL,
	"dex" text NOT NULL,
	"kind" text NOT NULL,
	"strike" numeric NOT NULL,
	"expiry" timestamp with time zone NOT NULL,
	"budget_usd" numeric NOT NULL,
	"q" numeric NOT NULL,
	"q_initial" numeric NOT NULL,
	"sigma_used" numeric NOT NULL,
	"vol_source" text NOT NULL,
	"shrinks" smallint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'opening' NOT NULL,
	"close_reason" text,
	"loss_usd" numeric DEFAULT 0 NOT NULL,
	"pnl_usd" numeric DEFAULT 0 NOT NULL,
	"fees_usd" numeric DEFAULT 0 NOT NULL,
	"funding_usd" numeric DEFAULT 0 NOT NULL,
	"intent_sig" text,
	"intent_nonce" text,
	"opened_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"held" numeric DEFAULT 0 NOT NULL,
	"cash_usd" numeric DEFAULT 0 NOT NULL,
	"last_mark" numeric,
	"leverage" integer DEFAULT 1 NOT NULL,
	"margin_usd" numeric DEFAULT 0 NOT NULL,
	"stop_px" numeric,
	"stop_cloid" text,
	"funding_at" bigint DEFAULT 0 NOT NULL,
	"paper" boolean DEFAULT true NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"address" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vol_marks" (
	"coin" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"sigma" numeric NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "vol_marks_coin_ts_pk" PRIMARY KEY("coin","ts")
);
--> statement-breakpoint
CREATE TABLE "vol_surfaces" (
	"coin" text PRIMARY KEY NOT NULL,
	"surface" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actions_position" ON "actions" USING btree ("position_id");--> statement-breakpoint
CREATE INDEX "actions_unbatched" ON "actions" USING btree ("id") WHERE batch_id is null;--> statement-breakpoint
CREATE UNIQUE INDEX "actions_cloid" ON "actions" USING btree ("cloid");--> statement-breakpoint
CREATE INDEX "agents_user" ON "agents" USING btree ("user_address");--> statement-breakpoint
CREATE UNIQUE INDEX "agents_open_request" ON "agents" USING btree ("user_address") WHERE status in ('requested','pending');--> statement-breakpoint
CREATE UNIQUE INDEX "intents_nonce" ON "intents" USING btree ("user_address","nonce");--> statement-breakpoint
CREATE INDEX "intents_new" ON "intents" USING btree ("created_at") WHERE status = 'new';--> statement-breakpoint
CREATE INDEX "positions_user" ON "positions" USING btree ("user_address","status");--> statement-breakpoint
CREATE UNIQUE INDEX "positions_one_open" ON "positions" USING btree ("user_address","coin","paper") WHERE status <> 'closed';
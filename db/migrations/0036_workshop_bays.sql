CREATE TABLE "bay_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_order_id" uuid NOT NULL,
	"bay_id" uuid NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"end_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT (nullif(current_setting('app.user_id', true), ''))::uuid NOT NULL,
	CONSTRAINT "bay_assignments_ended_together" CHECK (("bay_assignments"."ended_at" IS NULL AND "bay_assignments"."ended_by" IS NULL AND "bay_assignments"."end_reason" IS NULL)
        OR ("bay_assignments"."ended_at" IS NOT NULL AND "bay_assignments"."ended_by" IS NOT NULL AND btrim("bay_assignments"."end_reason") <> ''))
);
--> statement-breakpoint
CREATE TABLE "workshop_bays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"col" integer NOT NULL,
	"row" integer NOT NULL,
	"col_span" integer DEFAULT 1 NOT NULL,
	"row_span" integer DEFAULT 1 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT (nullif(current_setting('app.user_id', true), ''))::uuid NOT NULL,
	CONSTRAINT "workshop_bays_code_unique" UNIQUE("code"),
	CONSTRAINT "workshop_bays_kind" CHECK (kind IN ('LIFT', 'BAY')),
	CONSTRAINT "workshop_bays_code" CHECK (btrim("workshop_bays"."code") <> '' AND btrim("workshop_bays"."name") <> ''),
	CONSTRAINT "workshop_bays_cell" CHECK ("workshop_bays"."col" >= 1 AND "workshop_bays"."row" >= 1 AND "workshop_bays"."col_span" BETWEEN 1 AND 4 AND "workshop_bays"."row_span" BETWEEN 1 AND 4)
);
--> statement-breakpoint
ALTER TABLE "bay_assignments" ADD CONSTRAINT "bay_assignments_job_order_id_job_orders_id_fk" FOREIGN KEY ("job_order_id") REFERENCES "public"."job_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bay_assignments" ADD CONSTRAINT "bay_assignments_bay_id_workshop_bays_id_fk" FOREIGN KEY ("bay_id") REFERENCES "public"."workshop_bays"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bay_assignments" ADD CONSTRAINT "bay_assignments_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bay_assignments" ADD CONSTRAINT "bay_assignments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workshop_bays" ADD CONSTRAINT "workshop_bays_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bay_assignments_one_car_per_bay" ON "bay_assignments" USING btree ("bay_id") WHERE "bay_assignments"."ended_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "bay_assignments_one_bay_per_car" ON "bay_assignments" USING btree ("job_order_id") WHERE "bay_assignments"."ended_at" IS NULL;
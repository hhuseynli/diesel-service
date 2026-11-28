CREATE TABLE "mechanic_pay_schemes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"monthly_salary" numeric(14, 2),
	"commission_rate" numeric(5, 2),
	"effective_from" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT (nullif(current_setting('app.user_id', true), ''))::uuid NOT NULL,
	CONSTRAINT "mechanic_pay_schemes_one_per_day" UNIQUE("user_id","effective_from"),
	CONSTRAINT "mechanic_pay_schemes_kind" CHECK (kind IN ('SALARY', 'SALARY_COMMISSION', 'COMMISSION')),
	CONSTRAINT "mechanic_pay_schemes_salary" CHECK (("mechanic_pay_schemes"."kind" IN ('SALARY', 'SALARY_COMMISSION')) = ("mechanic_pay_schemes"."monthly_salary" IS NOT NULL)
        AND ("mechanic_pay_schemes"."monthly_salary" IS NULL OR "mechanic_pay_schemes"."monthly_salary" > 0)),
	CONSTRAINT "mechanic_pay_schemes_rate" CHECK (("mechanic_pay_schemes"."kind" IN ('SALARY_COMMISSION', 'COMMISSION')) = ("mechanic_pay_schemes"."commission_rate" IS NOT NULL)
        AND ("mechanic_pay_schemes"."commission_rate" IS NULL OR ("mechanic_pay_schemes"."commission_rate" > 0 AND "mechanic_pay_schemes"."commission_rate" <= 100)))
);
--> statement-breakpoint
CREATE TABLE "service_mechanics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"planned_service_id" uuid NOT NULL,
	"mechanic_id" uuid NOT NULL,
	"share" numeric(5, 2),
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"end_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT (nullif(current_setting('app.user_id', true), ''))::uuid NOT NULL,
	CONSTRAINT "service_mechanics_share" CHECK ("service_mechanics"."share" IS NULL OR ("service_mechanics"."share" > 0 AND "service_mechanics"."share" <= 100)),
	CONSTRAINT "service_mechanics_ended_together" CHECK (("service_mechanics"."ended_at" IS NULL AND "service_mechanics"."ended_by" IS NULL AND "service_mechanics"."end_reason" IS NULL)
        OR ("service_mechanics"."ended_at" IS NOT NULL AND "service_mechanics"."ended_by" IS NOT NULL AND btrim("service_mechanics"."end_reason") <> ''))
);
--> statement-breakpoint
ALTER TABLE "mechanic_pay_schemes" ADD CONSTRAINT "mechanic_pay_schemes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mechanic_pay_schemes" ADD CONSTRAINT "mechanic_pay_schemes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_mechanics" ADD CONSTRAINT "service_mechanics_planned_service_id_planned_services_id_fk" FOREIGN KEY ("planned_service_id") REFERENCES "public"."planned_services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_mechanics" ADD CONSTRAINT "service_mechanics_mechanic_id_users_id_fk" FOREIGN KEY ("mechanic_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_mechanics" ADD CONSTRAINT "service_mechanics_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_mechanics" ADD CONSTRAINT "service_mechanics_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "service_mechanics_one_active" ON "service_mechanics" USING btree ("planned_service_id","mechanic_id") WHERE "service_mechanics"."ended_at" IS NULL;
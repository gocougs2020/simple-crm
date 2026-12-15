CREATE TABLE "contract_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"read_started_at" timestamp with time zone,
	"error" text,
	"client_id" uuid,
	"product_line" text,
	"name" text,
	"signed_on" date,
	"starts_on" date,
	"ends_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"confidence" text,
	"reason" text,
	"contract_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_contracts" ADD COLUMN "signed_on" date;--> statement-breakpoint
ALTER TABLE "contract_imports" ADD CONSTRAINT "contract_imports_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_imports" ADD CONSTRAINT "contract_imports_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_imports" ADD CONSTRAINT "contract_imports_contract_id_client_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."client_contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_imports" ADD CONSTRAINT "contract_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_imports_file_idx" ON "contract_imports" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "contract_imports_status_idx" ON "contract_imports" USING btree ("status","created_at");
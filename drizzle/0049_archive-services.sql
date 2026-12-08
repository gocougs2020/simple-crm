ALTER TABLE "product_descriptions" ALTER COLUMN "description" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "product_descriptions" ADD COLUMN "archived_at" timestamp with time zone;
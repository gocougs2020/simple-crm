ALTER TABLE "files" ADD COLUMN "project_comment_id" uuid;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_project_comment_id_project_comments_id_fk" FOREIGN KEY ("project_comment_id") REFERENCES "public"."project_comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "files_project_comment_idx" ON "files" USING btree ("project_comment_id");
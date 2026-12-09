CREATE INDEX "activities_user_idx" ON "activities" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "people_email_lower_idx" ON "people" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "synced_emails_person_private_idx" ON "synced_emails" USING btree ("person_id","sent_at") WHERE "synced_emails"."status" = 'private';--> statement-breakpoint
CREATE INDEX "synced_emails_org_private_idx" ON "synced_emails" USING btree ("organization_id","sent_at") WHERE "synced_emails"."status" = 'private';--> statement-breakpoint
CREATE INDEX "synced_emails_client_private_idx" ON "synced_emails" USING btree ("client_id","sent_at") WHERE "synced_emails"."status" = 'private';
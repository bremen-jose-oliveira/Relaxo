ALTER TABLE `app_settings` ADD `ask_sleep_context` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `app_settings` ADD `ask_nap_extension` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `app_settings` ADD `prompt_pending_sleep_context` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `app_settings` ADD `show_day_context_chips` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `app_settings` ADD `show_calm_nudges` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `app_settings` ADD `show_sleep_prediction` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `app_settings` ADD `pending_sleep_context_event_id` text;

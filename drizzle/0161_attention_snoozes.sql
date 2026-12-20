CREATE TABLE IF NOT EXISTS `attention_snoozes` (
  `task_id` text PRIMARY KEY NOT NULL REFERENCES `tasks`(`id`) ON DELETE CASCADE,
  `snoozed_at` text NOT NULL,
  `until_at` text,
  `signal_count` integer NOT NULL
);

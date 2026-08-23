CREATE TABLE `audit_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`restaurant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`user_email` text NOT NULL,
	`event_type` text NOT NULL,
	`schema_version` integer NOT NULL,
	`revision` integer NOT NULL,
	`state_bytes` integer NOT NULL,
	`occurred_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "audit_events_version_positive" CHECK("audit_events"."schema_version" > 0),
	CONSTRAINT "audit_events_revision_positive" CHECK("audit_events"."revision" > 0),
	CONSTRAINT "audit_events_size_nonnegative" CHECK("audit_events"."state_bytes" >= 0)
);
--> statement-breakpoint
CREATE INDEX `audit_events_scope_time_idx` ON `audit_events` (`restaurant_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `audit_events_user_time_idx` ON `audit_events` (`user_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `audit_events_type_time_idx` ON `audit_events` (`event_type`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `restaurant_states` (
	`restaurant_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text,
	`owner_email` text,
	`last_actor_user_id` text NOT NULL,
	`last_actor_email` text NOT NULL,
	`schema_version` integer NOT NULL,
	`state_json` text NOT NULL,
	`state_bytes` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "restaurant_states_version_positive" CHECK("restaurant_states"."schema_version" > 0),
	CONSTRAINT "restaurant_states_revision_positive" CHECK("restaurant_states"."revision" > 0),
	CONSTRAINT "restaurant_states_size_nonnegative" CHECK("restaurant_states"."state_bytes" >= 0),
	CONSTRAINT "restaurant_states_json_valid" CHECK(json_valid("restaurant_states"."state_json"))
);
--> statement-breakpoint
CREATE INDEX `restaurant_states_actor_updated_idx` ON `restaurant_states` (`last_actor_user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `restaurant_states_updated_idx` ON `restaurant_states` (`updated_at`);--> statement-breakpoint
CREATE TRIGGER `restaurant_states_audit_insert`
AFTER INSERT ON `restaurant_states`
FOR EACH ROW
BEGIN
	INSERT INTO `audit_events` (
		`restaurant_id`,
		`user_id`,
		`user_email`,
		`event_type`,
		`schema_version`,
		`revision`,
		`state_bytes`
	) VALUES (
		NEW.`restaurant_id`,
		NEW.`last_actor_user_id`,
		NEW.`last_actor_email`,
		'state_initialized',
		NEW.`schema_version`,
		NEW.`revision`,
		NEW.`state_bytes`
	);
END;--> statement-breakpoint
CREATE TRIGGER `restaurant_states_audit_update`
AFTER UPDATE OF `schema_version`, `state_json`, `state_bytes` ON `restaurant_states`
FOR EACH ROW
BEGIN
	INSERT INTO `audit_events` (
		`restaurant_id`,
		`user_id`,
		`user_email`,
		`event_type`,
		`schema_version`,
		`revision`,
		`state_bytes`
	) VALUES (
		NEW.`restaurant_id`,
		NEW.`last_actor_user_id`,
		NEW.`last_actor_email`,
		'state_updated',
		NEW.`schema_version`,
		NEW.`revision`,
		NEW.`state_bytes`
	);
END;--> statement-breakpoint
CREATE TRIGGER `restaurant_states_audit_owner_claim`
AFTER UPDATE OF `owner_user_id`, `owner_email` ON `restaurant_states`
FOR EACH ROW
WHEN OLD.`owner_user_id` IS NULL AND NEW.`owner_user_id` IS NOT NULL
BEGIN
	INSERT INTO `audit_events` (
		`restaurant_id`,
		`user_id`,
		`user_email`,
		`event_type`,
		`schema_version`,
		`revision`,
		`state_bytes`
	) VALUES (
		NEW.`restaurant_id`,
		NEW.`last_actor_user_id`,
		NEW.`last_actor_email`,
		'ownership_claimed',
		NEW.`schema_version`,
		NEW.`revision`,
		NEW.`state_bytes`
	);
END;--> statement-breakpoint
CREATE TRIGGER `audit_events_prevent_update`
BEFORE UPDATE ON `audit_events`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'audit_events are immutable');
END;--> statement-breakpoint
CREATE TRIGGER `audit_events_prevent_delete`
BEFORE DELETE ON `audit_events`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'audit_events are immutable');
END;

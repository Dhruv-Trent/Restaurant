ALTER TABLE `audit_events` ADD `client_event_id` text;--> statement-breakpoint
ALTER TABLE `audit_events` ADD `action` text;--> statement-breakpoint
ALTER TABLE `audit_events` ADD `detail` text;--> statement-breakpoint
CREATE INDEX `audit_events_client_event_idx` ON `audit_events` (`restaurant_id`,`client_event_id`);--> statement-breakpoint
CREATE TRIGGER `restaurant_states_operational_audit_update`
AFTER UPDATE OF `state_json` ON `restaurant_states`
FOR EACH ROW
BEGIN
	INSERT INTO `audit_events` (
		`restaurant_id`, `user_id`, `user_email`, `event_type`, `client_event_id`,
		`action`, `detail`, `schema_version`, `revision`, `state_bytes`
	)
	SELECT
		NEW.`restaurant_id`, NEW.`last_actor_user_id`, NEW.`last_actor_email`, 'operation',
		json_extract(new_event.value, '$.id'), json_extract(new_event.value, '$.action'),
		json_extract(new_event.value, '$.detail'), NEW.`schema_version`, NEW.`revision`,
		NEW.`state_bytes`
	FROM json_each(json_extract(NEW.`state_json`, '$.audit')) AS new_event
	WHERE NOT EXISTS (
		SELECT 1 FROM json_each(json_extract(OLD.`state_json`, '$.audit')) AS old_event
		WHERE json_extract(old_event.value, '$.id') = json_extract(new_event.value, '$.id')
	);
END;

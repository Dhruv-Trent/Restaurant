CREATE TABLE `order_archives` (
	`restaurant_id` text NOT NULL,
	`order_id` text NOT NULL,
	`order_number` text NOT NULL,
	`closed_at` text,
	`order_json` text NOT NULL,
	`tickets_json` text NOT NULL,
	`archived_by_user_id` text NOT NULL,
	`archived_by_email` text NOT NULL,
	`archived_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`restaurant_id`, `order_id`),
	CONSTRAINT "order_archives_order_json_valid" CHECK(json_valid("order_archives"."order_json")),
	CONSTRAINT "order_archives_tickets_json_valid" CHECK(json_valid("order_archives"."tickets_json"))
);
--> statement-breakpoint
CREATE INDEX `order_archives_scope_closed_idx` ON `order_archives` (`restaurant_id`,`closed_at`);--> statement-breakpoint
CREATE TABLE `stock_transaction_archives` (
	`restaurant_id` text NOT NULL,
	`transaction_id` text NOT NULL,
	`inventory_id` text NOT NULL,
	`transaction_json` text NOT NULL,
	`archived_by_user_id` text NOT NULL,
	`archived_by_email` text NOT NULL,
	`archived_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`restaurant_id`, `transaction_id`),
	CONSTRAINT "stock_transaction_archives_json_valid" CHECK(json_valid("stock_transaction_archives"."transaction_json"))
);
--> statement-breakpoint
CREATE INDEX `stock_transaction_archives_scope_time_idx` ON `stock_transaction_archives` (`restaurant_id`,`archived_at`);
--> statement-breakpoint
CREATE TRIGGER `order_archives_prevent_update`
BEFORE UPDATE ON `order_archives`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'order archives are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `order_archives_prevent_delete`
BEFORE DELETE ON `order_archives`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'order archives are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `stock_transaction_archives_prevent_update`
BEFORE UPDATE ON `stock_transaction_archives`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'stock transaction archives are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `stock_transaction_archives_prevent_delete`
BEFORE DELETE ON `stock_transaction_archives`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'stock transaction archives are immutable');
END;

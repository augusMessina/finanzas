CREATE TABLE `asset_prices` (
	`asset_id` integer NOT NULL,
	`date` text NOT NULL,
	`price` real NOT NULL,
	`manual` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`asset_id`, `date`),
	FOREIGN KEY (`asset_id`) REFERENCES `manual_assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `asset_trades` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`asset_id` integer NOT NULL,
	`date` text NOT NULL,
	`units_micro` integer NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `manual_assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `asset_trades_asset_date` ON `asset_trades` (`asset_id`,`date`);--> statement-breakpoint
ALTER TABLE `manual_assets` ADD `isin` text;--> statement-breakpoint
ALTER TABLE `manual_assets` ADD `price_symbol` text;--> statement-breakpoint
ALTER TABLE `manual_assets` ADD `price_checked_at` text;--> statement-breakpoint
ALTER TABLE `manual_assets` ADD `price_error` text;
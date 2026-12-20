CREATE TABLE `fx_rates` (
	`currency` text NOT NULL,
	`date` text NOT NULL,
	`rate` real NOT NULL,
	PRIMARY KEY(`currency`, `date`)
);
--> statement-breakpoint
ALTER TABLE `asset_prices` ADD `currency` text DEFAULT 'EUR' NOT NULL;
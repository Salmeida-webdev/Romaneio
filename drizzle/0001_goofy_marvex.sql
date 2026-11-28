CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_by` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_inventory_lots` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`lot_code` text NOT NULL,
	`expiry_date` text NOT NULL,
	`received_at` text NOT NULL,
	`quantity_on_hand` integer DEFAULT 0 NOT NULL,
	`quantity_reserved` integer DEFAULT 0 NOT NULL,
	`unit_cost_cents` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "lots_quantity_nonnegative" CHECK("__new_inventory_lots"."quantity_on_hand" >= 0),
	CONSTRAINT "lots_reserve_within_stock" CHECK("__new_inventory_lots"."quantity_reserved" >= 0 AND "__new_inventory_lots"."quantity_reserved" <= "__new_inventory_lots"."quantity_on_hand")
);
--> statement-breakpoint
INSERT INTO `__new_inventory_lots`("id", "product_id", "warehouse_id", "lot_code", "expiry_date", "received_at", "quantity_on_hand", "quantity_reserved", "unit_cost_cents") SELECT "id", "product_id", "warehouse_id", "lot_code", "expiry_date", "received_at", "quantity_on_hand", "quantity_reserved", "unit_cost_cents" FROM `inventory_lots`;--> statement-breakpoint
DROP TABLE `inventory_lots`;--> statement-breakpoint
ALTER TABLE `__new_inventory_lots` RENAME TO `inventory_lots`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `lots_fefo_idx` ON `inventory_lots` (`product_id`,`expiry_date`);--> statement-breakpoint
CREATE INDEX `lots_warehouse_idx` ON `inventory_lots` (`warehouse_id`);
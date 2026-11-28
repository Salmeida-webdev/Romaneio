CREATE TABLE `price_list_items` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`price_table` text NOT NULL,
	`price_cents` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `price_list_product_table_unique` ON `price_list_items` (`product_id`,`price_table`);--> statement-breakpoint
CREATE INDEX `price_list_name_idx` ON `price_list_items` (`price_table`);
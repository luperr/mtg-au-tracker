ALTER TABLE "card_listings" ADD COLUMN "variant_id" bigint;--> statement-breakpoint
ALTER TABLE "card_listings" ADD COLUMN "stock_qty" integer;--> statement-breakpoint
ALTER TABLE "store_prices" ADD COLUMN "variant_id" bigint;--> statement-breakpoint
ALTER TABLE "store_prices" ADD COLUMN "stock_qty" integer;
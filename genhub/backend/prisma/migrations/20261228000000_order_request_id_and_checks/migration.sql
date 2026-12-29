-- One block, because Prisma does not run a migration in a transaction: a failure must not
-- leave half of it applied. BEGIN/COMMIT would do that too, but hides the real error.
DO $$
DECLARE
    slugs TEXT;
BEGIN
    -- AlterTable
    ALTER TABLE "orders" ADD COLUMN "clientRequestId" TEXT;

    -- CreateIndex
    CREATE UNIQUE INDEX "orders_storeId_clientRequestId_key" ON "orders"("storeId", "clientRequestId");

    -- The old index let several system roles (storeId NULL) share a slug, and the demo
    -- seed adds a new set on every restart. Keep the oldest of each and move its users.
    -- Copies with different permissions are left to a person: merging would change what users can do.
    SELECT string_agg("slug", ', ') INTO slugs FROM (
        SELECT "slug" FROM (
            SELECT "roles"."id", "slug", "storeId", array_agg("permissionId" ORDER BY "permissionId") AS "permissions"
            FROM "roles" LEFT JOIN "role_permissions" ON "roleId" = "roles"."id"
            GROUP BY "roles"."id"
        ) AS role
        GROUP BY "slug", "storeId"
        HAVING count(DISTINCT "permissions") > 1
    ) AS conflict;
    IF slugs IS NOT NULL THEN
        RAISE EXCEPTION 'Duplicate roles have different permissions: %. Give the copies of each role the same role_permissions, then migrate again.', slugs;
    END IF;

    WITH ranked AS (
        SELECT "id", first_value("id") OVER (PARTITION BY "slug", "storeId" ORDER BY "createdAt", "id") AS "keepId"
        FROM "roles"
    )
    UPDATE "users" SET "roleId" = ranked."keepId"
    FROM ranked
    WHERE "users"."roleId" = ranked."id" AND ranked."id" <> ranked."keepId";

    WITH ranked AS (
        SELECT "id", first_value("id") OVER (PARTITION BY "slug", "storeId" ORDER BY "createdAt", "id") AS "keepId"
        FROM "roles"
    )
    DELETE FROM "roles" USING ranked
    WHERE "roles"."id" = ranked."id" AND ranked."id" <> ranked."keepId";

    -- NULL counts as a value here: one stock row per product without variants, one system role per slug.
    DROP INDEX "roles_slug_storeId_key";
    CREATE UNIQUE INDEX "roles_slug_storeId_key" ON "roles"("slug", "storeId") NULLS NOT DISTINCT;

    DROP INDEX "inventory_storeId_productId_variantId_key";
    CREATE UNIQUE INDEX "inventory_storeId_productId_variantId_key" ON "inventory"("storeId", "productId", "variantId") NULLS NOT DISTINCT;

    -- Checks
    ALTER TABLE "inventory"
        ADD CONSTRAINT "inventory_quantity_check" CHECK ("quantity" >= 0),
        ADD CONSTRAINT "inventory_reservedQuantity_check" CHECK ("reservedQuantity" >= 0);

    ALTER TABLE "products"
        ADD CONSTRAINT "products_price_check" CHECK ("price" >= 0),
        ADD CONSTRAINT "products_comparePrice_check" CHECK ("comparePrice" >= 0),
        ADD CONSTRAINT "products_costPrice_check" CHECK ("costPrice" >= 0);

    ALTER TABLE "product_variants"
        ADD CONSTRAINT "product_variants_price_check" CHECK ("price" >= 0),
        ADD CONSTRAINT "product_variants_comparePrice_check" CHECK ("comparePrice" >= 0),
        ADD CONSTRAINT "product_variants_costPrice_check" CHECK ("costPrice" >= 0);

    ALTER TABLE "orders"
        ADD CONSTRAINT "orders_subtotal_check" CHECK ("subtotal" >= 0),
        ADD CONSTRAINT "orders_discountAmount_check" CHECK ("discountAmount" >= 0),
        ADD CONSTRAINT "orders_shippingFee_check" CHECK ("shippingFee" >= 0),
        ADD CONSTRAINT "orders_totalAmount_check" CHECK ("totalAmount" >= 0),
        ADD CONSTRAINT "orders_paidAmount_check" CHECK ("paidAmount" >= 0);

    ALTER TABLE "order_items"
        ADD CONSTRAINT "order_items_quantity_check" CHECK ("quantity" > 0),
        ADD CONSTRAINT "order_items_unitPrice_check" CHECK ("unitPrice" >= 0),
        ADD CONSTRAINT "order_items_unitCost_check" CHECK ("unitCost" >= 0),
        ADD CONSTRAINT "order_items_discountAmount_check" CHECK ("discountAmount" >= 0),
        ADD CONSTRAINT "order_items_lineTotal_check" CHECK ("lineTotal" >= 0),
        ADD CONSTRAINT "order_items_returnedQuantity_check" CHECK ("returnedQuantity" BETWEEN 0 AND "quantity");

    ALTER TABLE "payments"
        ADD CONSTRAINT "payments_amount_check" CHECK ("amount" >= 0);
END $$;

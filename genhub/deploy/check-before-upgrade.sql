-- Chỉ đọc. Liệt kê các dòng làm migration 20261228000000_order_request_id_and_checks dừng lại.
-- Điều kiện chép từ chính file migration đó. "(0 rows)" nghĩa là nâng cấp được.
BEGIN TRANSACTION READ ONLY;

SELECT 'inventory: số âm' AS "vấn đề", "id"::text AS "id",
       format('quantity=%s reservedQuantity=%s', "quantity", "reservedQuantity") AS "chi tiết"
FROM "inventory" WHERE "quantity" < 0 OR "reservedQuantity" < 0
UNION ALL
SELECT 'inventory: trùng dòng tồn kho', string_agg("id"::text, ', '),
       format('productId=%s variantId=%s quantity=%s', "productId", "variantId", string_agg("quantity"::text, ', '))
FROM "inventory" GROUP BY "storeId", "productId", "variantId" HAVING count(*) > 1
UNION ALL
SELECT 'products: số âm', "id"::text, format('price=%s comparePrice=%s costPrice=%s', "price", "comparePrice", "costPrice")
FROM "products" WHERE "price" < 0 OR "comparePrice" < 0 OR "costPrice" < 0
UNION ALL
SELECT 'product_variants: số âm', "id"::text, format('price=%s comparePrice=%s costPrice=%s', "price", "comparePrice", "costPrice")
FROM "product_variants" WHERE "price" < 0 OR "comparePrice" < 0 OR "costPrice" < 0
UNION ALL
SELECT 'orders: số âm', "id"::text,
       format('subtotal=%s discountAmount=%s shippingFee=%s totalAmount=%s paidAmount=%s', "subtotal", "discountAmount", "shippingFee", "totalAmount", "paidAmount")
FROM "orders" WHERE "subtotal" < 0 OR "discountAmount" < 0 OR "shippingFee" < 0 OR "totalAmount" < 0 OR "paidAmount" < 0
UNION ALL
SELECT 'order_items: số sai', "id"::text,
       format('quantity=%s returnedQuantity=%s unitPrice=%s unitCost=%s discountAmount=%s lineTotal=%s', "quantity", "returnedQuantity", "unitPrice", "unitCost", "discountAmount", "lineTotal")
FROM "order_items" WHERE "quantity" <= 0 OR "unitPrice" < 0 OR "unitCost" < 0 OR "discountAmount" < 0 OR "lineTotal" < 0
   OR "returnedQuantity" < 0 OR "returnedQuantity" > "quantity"
UNION ALL
SELECT 'payments: số âm', "id"::text, format('amount=%s', "amount")
FROM "payments" WHERE "amount" < 0
UNION ALL
SELECT 'roles: trùng tên nhưng khác quyền', string_agg("id"::text, ', '), format('slug=%s storeId=%s', "slug", "storeId")
FROM (
    SELECT "roles"."id", "slug", "storeId", array_agg("permissionId" ORDER BY "permissionId") AS "permissions"
    FROM "roles" LEFT JOIN "role_permissions" ON "roleId" = "roles"."id"
    GROUP BY "roles"."id"
) AS role GROUP BY "slug", "storeId" HAVING count(DISTINCT "permissions") > 1;

ROLLBACK;

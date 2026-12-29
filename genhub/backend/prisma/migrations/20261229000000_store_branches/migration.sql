ALTER TABLE "stores" ADD COLUMN "parentStoreId" TEXT;

CREATE INDEX "stores_parentStoreId_idx" ON "stores"("parentStoreId");

ALTER TABLE "stores" ADD CONSTRAINT "stores_parentStoreId_fkey"
  FOREIGN KEY ("parentStoreId") REFERENCES "stores"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

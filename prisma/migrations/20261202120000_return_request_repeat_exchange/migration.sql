-- Second exchange (coupon only, 60 SAR fee) of an order bought with an exchange coupon.
ALTER TABLE "ReturnRequest" ADD COLUMN IF NOT EXISTS "repeatExchange" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ReturnRequest" ADD COLUMN IF NOT EXISTS "sourceCouponCode" TEXT;

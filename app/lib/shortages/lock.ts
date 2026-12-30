import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { lockPrepQueue } from '@/app/lib/order-prep/claim-lock';
import { MERCHANT_ID } from './cases';

/** One transaction under the prep queue lock, which every shortage change takes. */
export const inLock = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  prisma.$transaction(
    async (tx) => {
      await lockPrepQueue(tx, MERCHANT_ID);
      return work(tx);
    },
    { maxWait: 15_000, timeout: 30_000 },
  );

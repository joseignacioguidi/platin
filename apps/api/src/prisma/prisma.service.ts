import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient, type Prisma } from '../generated/prisma/client';
import { AppConfig } from '../config/app-config';

/** The transaction opened by `inTransaction`, for everything that runs inside it. */
const ambient = new AsyncLocalStorage<Prisma.TransactionClient>();

/** Runs batched queries one after the other in the ambient transaction (array `$transaction`). */
async function inOrder(queries: readonly PromiseLike<unknown>[]): Promise<unknown[]> {
  const results: unknown[] = [];
  for (const query of queries) results.push(await query);
  return results;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(config: AppConfig) {
    super({ adapter: new PrismaPg({ connectionString: config.env.DATABASE_URL }) });
    // Inside `inTransaction` every service that uses `this.prisma` reads and writes through the
    // ambient transaction, and a nested `$transaction` runs in it instead of opening another one
    // (ADR 0045). Outside, nothing changes.
    return new Proxy(this, {
      get(target, property, receiver) {
        const tx = ambient.getStore();
        if (tx && typeof property === 'string' && property !== 'inTransaction') {
          if (property === '$transaction') {
            return (work: unknown) =>
              typeof work === 'function'
                ? (work as (client: Prisma.TransactionClient) => Promise<unknown>)(tx)
                : inOrder(work as PromiseLike<unknown>[]);
          }
          if (property in tx) {
            const value = (tx as unknown as Record<string, unknown>)[property];
            return typeof value === 'function' ? value.bind(tx) : value;
          }
        }
        return Reflect.get(target, property, receiver);
      },
    });
  }

  /**
   * Runs `work` in one transaction shared by every service it calls: all its writes are kept or
   * none is (the agent's proposals). Nested calls join the open transaction.
   */
  inTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const open = ambient.getStore();
    if (open) return work(open);
    return this.$transaction((tx) => ambient.run(tx, () => work(tx)), {
      maxWait: 10_000,
      timeout: 30_000,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

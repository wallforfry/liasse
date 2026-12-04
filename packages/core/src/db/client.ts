import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index.ts';

export interface DbOptions {
  /** The most connections of the pool; the default of postgres.js otherwise. */
  readonly maxConnections?: number;
}

export const createDb = (databaseUrl: string, { maxConnections }: DbOptions = {}) => {
  const client = postgres(databaseUrl, {
    onnotice: () => undefined,
    ...(maxConnections === undefined ? {} : { max: maxConnections }),
  });
  return {
    db: drizzle(client, { schema }),
    ping: async (): Promise<void> => {
      await client`SELECT 1`;
    },
    close: async (): Promise<void> => {
      await client.end();
    },
  } as const;
};

export type DatabaseHandle = ReturnType<typeof createDb>;
export type Database = DatabaseHandle['db'];

import type { ApiContext } from '@liasse/core/api';
import type { Context } from 'hono';
import type { HonoBase } from 'hono/hono-base';

export interface AppEnv {
  readonly Variables: {
    readonly requestId: string;
    /** Set by `authenticated`: the context of the settings in force when the request came. */
    readonly api: ApiContext;
    /** Set by the session cookie when it lets a request through: the session's id. */
    readonly sessionId: string;
  };
}

export type AppContext = Context<AppEnv>;

/**
 * A group of routes, as a chain of route definitions returns it: Hono types each chained call
 * as its base class, not as the `Hono` its constructor made.
 */
export type AppRoutes = HonoBase<AppEnv>;

import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { GoogleClient, GoogleEndpoints } from '../sources/google/oauth.ts';
import { createFakeDriveState, type FakeDriveState } from './fake-drive.ts';
import { driveReply, type DriveReply } from './fake-drive-api.ts';
import { type ConsentChoice, createFakeOAuth } from './fake-oauth.ts';

/**
 * The HTTP contract of Google that Liasse uses, served on a local port: the token and
 * revocation endpoints of OAuth 2.0 and the Drive API v3 calls of a Drive source. No local
 * Drive exists, so tests of the Drive source run against this, never against Google.
 */
export interface FakeGoogle {
  readonly endpoints: GoogleEndpoints;
  /** The client it accepts. */
  readonly client: GoogleClient;
  readonly drive: FakeDriveState;
  /** What the browser would come back with after the consent page at `url`. */
  readonly consent: (url: string, choice?: ConsentChoice) => Record<string, string>;
  /** A refresh token for the read access to Drive, as a completed consent leaves one. */
  readonly grant: () => string;
  readonly revoked: () => readonly string[];
  /**
   * The next `times` requests to the token endpoint answer `status`, as an outage of Google;
   * with `body` `close` or `stall`, its headers only, then a closed connection or nothing.
   */
  readonly failToken: (status: number, times?: number, body?: 'sent' | 'close' | 'stall') => void;
  /**
   * The next `times` requests to the token endpoint get no answer, not even a status, or
   * with `body` their status and headers only.
   */
  readonly stallToken: (times?: number, part?: 'answer' | 'body') => void;
  /** The paths and queries of the Drive API requests, in order. */
  readonly driveRequests: () => readonly string[];
  /** The downloads of stalled files received, and those whose connection then closed. */
  readonly stalledDownloads: () => { readonly received: number; readonly closed: number };
  readonly close: () => Promise<void>;
}

const send = (response: ServerResponse, reply: DriveReply): void => {
  if ('then' in reply) {
    response.writeHead(reply.headers, { 'content-type': 'application/json' });
    response.flushHeaders();
    if (reply.then === 'close') response.socket?.destroy();
    return;
  }
  if ('stalled' in reply) {
    if (reply.stalled === 'body') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.flushHeaders();
    }
    return;
  }
  if ('bytes' in reply) {
    response.writeHead(reply.status, { 'content-type': 'application/octet-stream' });
    response.end(Buffer.from(reply.bytes));
    return;
  }
  response.writeHead(reply.status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(reply.body));
};

const readForm = async (request: IncomingMessage): Promise<URLSearchParams> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    if (chunk instanceof Buffer) chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
};

const UNAUTHORIZED = {
  status: 401,
  body: { error: { code: 401, message: 'Invalid Credentials' } },
};

export const startFakeGoogle = async (): Promise<FakeGoogle> => {
  const oauth = createFakeOAuth();
  const drive = createFakeDriveState();
  const driveRequests: string[] = [];
  const tokenFailure: { status: number; left: number; body: 'sent' | 'close' | 'stall' } = {
    status: 500,
    left: 0,
    body: 'sent',
  };
  const stalls = { received: 0, closed: 0 };
  const tokenStalls: { left: number; part: 'answer' | 'body' } = { left: 0, part: 'answer' };
  const tokenReply = (form: URLSearchParams): DriveReply => {
    if (tokenStalls.left > 0) {
      tokenStalls.left -= 1;
      return { stalled: tokenStalls.part };
    }
    if (tokenFailure.left === 0) return oauth.token(form);
    tokenFailure.left -= 1;
    return tokenFailure.body === 'sent'
      ? { status: tokenFailure.status, body: { error: 'backend_error' } }
      : { headers: tokenFailure.status, then: tokenFailure.body };
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fake.test');
    if (request.method === 'POST') {
      void readForm(request).then((form) => {
        if (url.pathname === '/token') send(response, tokenReply(form));
        else if (url.pathname === '/revoke') send(response, oauth.revoke(form));
        else send(response, { status: 404, body: {} });
      });
      return;
    }
    driveRequests.push(`${url.pathname}${url.search}`);
    const reply = oauth.authorizes(request.headers.authorization)
      ? driveReply(drive, url)
      : UNAUTHORIZED;
    if ('stalled' in reply) {
      stalls.received += 1;
      response.once('close', () => {
        stalls.closed += 1;
      });
    }
    send(response, reply);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no TCP port was assigned');
  const base = `http://127.0.0.1:${String(address.port)}`;
  return {
    endpoints: {
      consent: `${base}/consent`,
      token: `${base}/token`,
      revoke: `${base}/revoke`,
      drive: `${base}/drive/v3`,
    },
    client: oauth.client,
    drive,
    consent: oauth.consent,
    grant: oauth.grant,
    revoked: oauth.revoked,
    failToken: (status, times = 1, body = 'sent') => {
      tokenFailure.status = status;
      tokenFailure.left = times;
      tokenFailure.body = body;
    },
    stallToken: (times = 1, part = 'answer') => {
      tokenStalls.left = times;
      tokenStalls.part = part;
    },
    driveRequests: () => [...driveRequests],
    stalledDownloads: () => ({ ...stalls }),
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
};

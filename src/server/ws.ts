import type { Server as HttpServer } from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  parseCookieHeader,
  resolveAuthContext,
  verifyOrderTrackingToken,
} from './auth.ts';
import { getDbClientType, getKnex } from './db.ts';
import { resolvePostgresConnectionUrl } from './db/knexfile.ts';
import { isSupabaseDbUrl } from './lib/supabase.ts';
import { logStructured } from './logger.ts';

interface ClientMeta {
  ws: WebSocket;
  room: string;
  isAlive: boolean;
}

export interface ClusterEnvelope {
  originInstanceId: string;
  room: string;
  event: string;
  payload: unknown;
  timestamp: string;
}

export type ExternalPubSubPublisher = (
  envelope: ClusterEnvelope,
) => Promise<void> | void;

export const INSTANCE_ID =
  process.env.INSTANCE_ID?.trim() ||
  `node-${crypto.randomBytes(4).toString('hex')}`;

const MAX_WS_BUFFERED_BYTES = 1024 * 1024;
const WS_HEARTBEAT_INTERVAL_MS = 25_000;
const PG_NOTIFY_CHANNEL = 'restomax_ws_events';

const clients = new Set<ClientMeta>();
let externalPublisher: ExternalPubSubPublisher | null = null;
let pgListenerClient: { end: () => Promise<void> } | null = null;

export function registerClusterPublisher(fn: ExternalPubSubPublisher | null): void {
  externalPublisher = fn;
}

export function getWebSocketStats() {
  return {
    instanceId: INSTANCE_ID,
    connectedClients: clients.size,
    pubsubMode: externalPublisher ? 'CLUSTER_PUBSUB' : 'SINGLE_NODE',
  };
}

export function deliverLocalRoomEvent(
  room: string,
  event: string,
  payload: unknown,
  timestamp = new Date().toISOString(),
): void {
  const message = JSON.stringify({
    type: event,
    payload,
    timestamp,
    instanceId: INSTANCE_ID,
  });
  for (const client of clients) {
    if (client.room !== room || client.ws.readyState !== WebSocket.OPEN) {
      continue;
    }
    if (client.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
      client.ws.terminate();
      clients.delete(client);
      continue;
    }
    client.ws.send(message);
  }
}

export function handleIncomingClusterEnvelope(envelope: ClusterEnvelope): void {
  if (envelope.originInstanceId === INSTANCE_ID) return;
  deliverLocalRoomEvent(
    envelope.room,
    envelope.event,
    envelope.payload,
    envelope.timestamp,
  );
}

async function authorizeWebSocketRoom(
  room: string,
  token: string | null,
): Promise<boolean> {
  if (!token) {
    return false;
  }

  if (/^order:[a-zA-Z0-9_-]+$/.test(room)) {
    const targetOrderId = room.slice('order:'.length);
    const tracked = verifyOrderTrackingToken(token);
    if (tracked) {
      if (tracked.orderId !== targetOrderId) {
        return false;
      }
      const orderRow = (await getKnex()('orders')
        .select('id')
        .where({ id: targetOrderId, restaurant_id: tracked.restaurantId })
        .first()) as { id: string } | undefined;
      return Boolean(orderRow);
    }

    const auth = await resolveAuthContext(getKnex(), token);
    if (!auth) {
      return false;
    }
    if (auth.role === 'SUPER_ADMIN') {
      return true;
    }
    if (!auth.restaurantId) {
      return false;
    }
    const orderRow = (await getKnex()('orders')
      .select('id')
      .where({ id: targetOrderId, restaurant_id: auth.restaurantId })
      .first()) as { id: string } | undefined;
    return Boolean(orderRow);
  }

  const auth = await resolveAuthContext(getKnex(), token);
  if (!auth) {
    return false;
  }
  if (room === 'superadmin') {
    return auth.role === 'SUPER_ADMIN';
  }
  if (room.startsWith('restaurant:')) {
    const targetRid = room.slice('restaurant:'.length);
    return (
      Boolean(targetRid) &&
      (auth.role === 'SUPER_ADMIN' || auth.restaurantId === targetRid)
    );
  }
  return false;
}

export async function initPostgresClusterPubSub(): Promise<boolean> {
  if (
    getDbClientType() !== 'pg' ||
    process.env.ENABLE_PG_WS_PUBSUB === 'false' ||
    Boolean(process.env.VERCEL)
  ) {
    return false;
  }

  const pgUrl = resolvePostgresConnectionUrl();
  if (!pgUrl) {
    return false;
  }

  // Transaction poolers (ex: port 6543) do not reliably support session-level LISTEN
  if (pgUrl.includes(':6543/')) {
    logStructured('info', 'ws.pg_pubsub_skipped_tx_pooler', {
      reason: 'Supabase transaction pooler uses Supabase Realtime instead of LISTEN/NOTIFY',
    });
    return false;
  }

  try {
    const pgMod = await import('pg');
    const Client = pgMod.Client || pgMod.default?.Client;
    const useSsl =
      isSupabaseDbUrl(pgUrl) || process.env.DATABASE_SSL === 'true';
    const listener = new Client({
      connectionString: pgUrl,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });

    listener.on('error', (err) => {
      logStructured('warn', 'ws.pg_pubsub_listener_error', {
        error: err instanceof Error ? err.message : String(err),
      });
    });

    listener.on('notification', (msg) => {
      if (msg.channel !== PG_NOTIFY_CHANNEL || !msg.payload) return;
      try {
        const envelope = JSON.parse(msg.payload) as ClusterEnvelope;
        handleIncomingClusterEnvelope(envelope);
      } catch (err) {
        logStructured('warn', 'ws.pg_pubsub_invalid_payload', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    await listener.connect();
    await listener.query(`LISTEN ${PG_NOTIFY_CHANNEL}`);
    pgListenerClient = listener;

    registerClusterPublisher(async (envelope) => {
      const serialized = JSON.stringify(envelope);
      if (Buffer.byteLength(serialized, 'utf8') > 7500) {
        logStructured('warn', 'ws.pg_pubsub_payload_too_large', {
          room: envelope.room,
          event: envelope.event,
        });
        return;
      }
      await getKnex().raw('SELECT pg_notify(?, ?)', [
        PG_NOTIFY_CHANNEL,
        serialized,
      ]);
    });

    logStructured('info', 'ws.pg_pubsub_ready', {
      channel: PG_NOTIFY_CHANNEL,
      instanceId: INSTANCE_ID,
    });
    return true;
  } catch (err) {
    logStructured('warn', 'ws.pg_pubsub_init_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function closePostgresClusterPubSub(): Promise<void> {
  if (pgListenerClient) {
    try {
      await pgListenerClient.end();
    } catch (err) {
      logStructured('warn', 'ws.pg_pubsub_close_error', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      pgListenerClient = null;
    }
  }
  registerClusterPublisher(null);
}

export function authorizeWebSocketOrigin(req: {
  headers: Record<string, string | string[] | undefined>;
  socket?: { encrypted?: boolean } | object | null;
}): boolean {
  const rawOrigin = req.headers.origin;
  if (rawOrigin === undefined) {
    // Non-browser WebSocket clients (CLI, server tests, relays) omit Origin
    return true;
  }
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  if (!origin || origin === 'null') {
    return false;
  }
  const rawForwardedHost = req.headers['x-forwarded-host'];
  const rawHost = req.headers.host;
  const hostHeader = (
    (Array.isArray(rawForwardedHost) ? rawForwardedHost[0] : rawForwardedHost) ||
    (Array.isArray(rawHost) ? rawHost[0] : rawHost) ||
    ''
  )
    .split(',')[0]
    .trim();
  if (!hostHeader) {
    return false;
  }
  try {
    const originUrl = new URL(origin);
    if (originUrl.host !== hostHeader) {
      return false;
    }
    const rawProto = req.headers['x-forwarded-proto'];
    const forwardedProto = (
      Array.isArray(rawProto) ? rawProto[0] : rawProto || ''
    )
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isEncryptedSocket = Boolean(
      req.socket && 'encrypted' in req.socket && (req.socket as { encrypted?: boolean }).encrypted,
    );
    const isHttps = forwardedProto === 'https' || isEncryptedSocket;
    if (isHttps && originUrl.protocol !== 'https:') {
      return false;
    }
    return originUrl.protocol === 'http:' || originUrl.protocol === 'https:';
  } catch {
    return false;
  }
}

export function setupWebSocketServer(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  const heartbeatTimer = setInterval(() => {
    for (const meta of clients) {
      if (!meta.isAlive || meta.ws.readyState !== WebSocket.OPEN) {
        meta.ws.terminate();
        clients.delete(meta);
        continue;
      }
      meta.isAlive = false;
      meta.ws.ping();
    }
  }, WS_HEARTBEAT_INTERVAL_MS);
  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  wss.on('close', () => {
    clearInterval(heartbeatTimer);
    for (const meta of clients) {
      meta.ws.terminate();
    }
    clients.clear();
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    if (!authorizeWebSocketOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', async (ws, req) => {
    try {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const room = url.searchParams.get('room') || '';
      const authHeader = req.headers.authorization;
      const bearer =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : null;
      const cookies = parseCookieHeader(req.headers.cookie);
      const token =
        bearer || cookies.restomax_token || url.searchParams.get('token') || null;

      const authorized = await authorizeWebSocketRoom(room, token);
      if (!authorized || ws.readyState !== WebSocket.OPEN) {
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close(1008, 'Accès WebSocket non autorisé.');
        }
        return;
      }

      const meta: ClientMeta = { ws, room, isAlive: true };
      clients.add(meta);

      ws.on('pong', () => {
        meta.isAlive = true;
      });

      ws.send(
        JSON.stringify({
          type: 'connection:ready',
          room,
          instanceId: INSTANCE_ID,
          timestamp: new Date().toISOString(),
        }),
      );

      ws.on('close', () => {
        clients.delete(meta);
      });

      ws.on('error', () => {
        clients.delete(meta);
      });
    } catch (err) {
      logStructured('error', 'ws.connection_auth_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close(1011, 'Erreur interne WebSocket.');
      }
    }
  });

  return wss;
}

export function broadcastToRoom(
  room: string,
  event: string,
  payload: unknown,
): void {
  const timestamp = new Date().toISOString();
  deliverLocalRoomEvent(room, event, payload, timestamp);

  if (externalPublisher) {
    Promise.resolve(
      externalPublisher({
        originInstanceId: INSTANCE_ID,
        room,
        event,
        payload,
        timestamp,
      }),
    ).catch((err) => {
      logStructured('error', 'ws.cluster_publish_error', {
        room,
        event,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }
}

export function broadcastRestaurantEvent(
  restaurantId: string,
  event: string,
  payload: unknown,
): void {
  broadcastToRoom(`restaurant:${restaurantId}`, event, payload);
}

export function broadcastOrderTrackerEvent(
  orderId: string,
  event: string,
  payload: unknown,
): void {
  broadcastToRoom(`order:${orderId}`, event, payload);
}

export function broadcastSuperAdminEvent(
  event: string,
  payload: unknown,
): void {
  broadcastToRoom('superadmin', event, payload);
}

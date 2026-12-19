import type { Server as HttpServer } from 'node:http';
import { and, eq, inArray } from 'drizzle-orm';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { env } from './config/env.js';
import { getDb } from './db/index.js';
import {
  companyMembers,
  conversationParticipants,
  conversations,
  users,
  type UserRole,
} from './db/schema.js';
import { verifySocketToken } from './utils/jwt.js';

export interface SocketUserData {
  userId: string;
  role: UserRole;
  tokenVersion: number;
}

interface AckResponse {
  ok: boolean;
  conversationId?: string;
  error?: string;
}

const uuidSchema = z.string().uuid();

let ioInstance: Server | null = null;

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

export function conversationRoom(conversationId: string): string {
  return `conversation:${conversationId}`;
}

async function canJoinConversation(conversationId: string, userId: string): Promise<boolean> {
  const db = getDb();

  const [user] = await db
    .select({ id: users.id, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user || user.deletedAt !== null) {
    return false;
  }

  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!conv) {
    return false;
  }

  const participants = await db
    .select({ userId: conversationParticipants.userId })
    .from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, conversationId));

  const isParticipant = participants.some((p) => p.userId === userId);
  if (!isParticipant) {
    return false;
  }

  if (conv.type === 'recruiter_internal') {
    const participantIds = participants.map((p) => p.userId);
    if (participantIds.length === 0) return false;

    const activeMembers = await db
      .select({ userId: companyMembers.userId })
      .from(companyMembers)
      .where(
        and(
          eq(companyMembers.companyId, conv.companyId),
          inArray(companyMembers.userId, participantIds),
          eq(companyMembers.status, 'active'),
        ),
      );

    // Every participant in an internal thread must still be an active member of that company
    if (activeMembers.length !== participantIds.length) {
      return false;
    }
  }

  return true;
}

export function initSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: env.clientOrigin,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    const token =
      typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';

    if (!token) {
      next(new Error('UNAUTHORIZED'));
      return;
    }

    let payload;
    try {
      payload = verifySocketToken(token);
    } catch {
      next(new Error('INVALID_SOCKET_TOKEN'));
      return;
    }

    try {
      const db = getDb();
      const [user] = await db
        .select({
          id: users.id,
          role: users.role,
          tokenVersion: users.tokenVersion,
          deletedAt: users.deletedAt,
        })
        .from(users)
        .where(eq(users.id, payload.sub))
        .limit(1);

      if (!user || user.deletedAt !== null || user.tokenVersion !== payload.tv) {
        next(new Error('UNAUTHORIZED'));
        return;
      }

      socket.data.user = {
        userId: user.id,
        role: user.role,
        tokenVersion: user.tokenVersion,
      } satisfies SocketUserData;

      next();
    } catch {
      next(new Error('SOCKET_AUTH_ERROR'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const userData = socket.data.user as SocketUserData | undefined;
    if (!userData) {
      socket.disconnect(true);
      return;
    }

    void socket.join(userRoom(userData.userId));

    socket.on(
      'conversation:join',
      async (conversationId: unknown, ack?: (response: AckResponse) => void) => {
        const parsed = uuidSchema.safeParse(conversationId);
        if (!parsed.success) {
          ack?.({ ok: false, error: 'Invalid conversation ID.' });
          return;
        }

        const convId = parsed.data;
        try {
          const allowed = await canJoinConversation(convId, userData.userId);
          if (!allowed) {
            ack?.({ ok: false, error: 'Forbidden.' });
            return;
          }

          await socket.join(conversationRoom(convId));
          ack?.({ ok: true, conversationId: convId });
        } catch {
          ack?.({ ok: false, error: 'Unable to join conversation.' });
        }
      },
    );

    socket.on(
      'conversation:leave',
      async (conversationId: unknown, ack?: (response: AckResponse) => void) => {
        const parsed = uuidSchema.safeParse(conversationId);
        if (!parsed.success) {
          ack?.({ ok: false, error: 'Invalid conversation ID.' });
          return;
        }
        await socket.leave(conversationRoom(parsed.data));
        ack?.({ ok: true, conversationId: parsed.data });
      },
    );
  });

  ioInstance = io;
  return io;
}

export function getSocketServer(): Server | null {
  return ioInstance;
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  if (!ioInstance) return;
  ioInstance.to(userRoom(userId)).emit(event, payload);
}

export function emitToConversation(conversationId: string, event: string, payload: unknown): void {
  if (!ioInstance) return;
  ioInstance.to(conversationRoom(conversationId)).emit(event, payload);
}

export async function disconnectUserSockets(userId: string): Promise<void> {
  if (!ioInstance) return;
  const sockets = await ioInstance.in(userRoom(userId)).fetchSockets();
  for (const s of sockets) {
    s.disconnect(true);
  }
}

export function evictConversationRooms(conversationIds: string[]): void {
  if (!ioInstance || conversationIds.length === 0) return;
  for (const convId of conversationIds) {
    ioInstance.in(conversationRoom(convId)).socketsLeave(conversationRoom(convId));
  }
}

export async function evictUserFromCompanyInternalConversations(
  userId: string,
  companyId: string,
): Promise<void> {
  if (!ioInstance) return;
  const db = getDb();
  const internalConvs = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.companyId, companyId), eq(conversations.type, 'recruiter_internal')));

  if (internalConvs.length === 0) return;

  const sockets = await ioInstance.in(userRoom(userId)).fetchSockets();
  for (const s of sockets) {
    for (const conv of internalConvs) {
      s.leave(conversationRoom(conv.id));
    }
  }
}

export async function closeSocketServer(): Promise<void> {
  if (!ioInstance) return;
  const io = ioInstance;
  ioInstance = null;
  await new Promise<void>((resolve) => {
    io.close(() => resolve());
  });
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';
import {
  deleteAllNotifications,
  deleteNotification,
  fetchConversations,
  fetchNotifications,
  fetchSocketToken,
  markAllNotificationsRead,
  markNotificationRead,
  type AppNotification,
  type ChatMessage,
} from '../lib/api';

export interface MessageNewEvent {
  conversationId: string;
  message: ChatMessage;
}

export interface ConversationReadEvent {
  conversationId: string;
  userId: string;
  lastReadAt: string;
}

export interface NotificationNewEvent {
  notification: AppNotification;
}

type MessageNewListener = (event: MessageNewEvent) => void;
type ConversationReadListener = (event: ConversationReadEvent) => void;

interface SocketContextValue {
  isConnected: boolean;
  notifications: AppNotification[];
  unreadNotificationCount: number;
  unreadMessageCount: number;
  isLoadingNotifications: boolean;
  refreshNotifications: () => Promise<void>;
  refreshUnreadMessageCount: () => Promise<void>;
  markOneNotificationRead: (notificationId: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  removeOneNotification: (notificationId: string) => Promise<void>;
  clearAllNotifications: () => Promise<void>;
  joinConversation: (conversationId: string) => Promise<boolean>;
  leaveConversation: (conversationId: string) => void;
  subscribeMessageNew: (listener: MessageNewListener) => () => void;
  subscribeConversationRead: (listener: ConversationReadListener) => () => void;
}

const SocketContext = createContext<SocketContextValue | null>(null);

function resolveSocketUrl(): string | undefined {
  const explicit = import.meta.env.VITE_SOCKET_URL as string | undefined;
  if (explicit && explicit.trim()) {
    return explicit.trim().replace(/\/$/, '');
  }

  const apiBase = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (apiBase && /^https?:\/\//i.test(apiBase)) {
    return apiBase.replace(/\/api\/?$/i, '').replace(/\/$/, '');
  }

  // Use same-origin so Vite dev proxy (/socket.io -> http://localhost:5000) handles it
  return undefined;
}

export function SocketProvider({ children }: { children: ReactNode }) {
  const { user, isLoading: isAuthLoading } = useAuth();
  const [isConnected, setIsConnected] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [unreadMessageCount, setUnreadMessageCount] = useState(0);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const messageListenersRef = useRef<Set<MessageNewListener>>(new Set());
  const readListenersRef = useRef<Set<ConversationReadListener>>(new Set());
  const activeRoomsRef = useRef<Set<string>>(new Set());

  const refreshNotifications = useCallback(async () => {
    if (!user) return;
    setIsLoadingNotifications(true);
    try {
      const data = await fetchNotifications({ page: 1, limit: 20 });
      setNotifications(data.notifications);
      setUnreadNotificationCount(data.unreadCount);
    } catch {
      // Non-fatal: keep existing state
    } finally {
      setIsLoadingNotifications(false);
    }
  }, [user]);

  const refreshUnreadMessageCount = useCallback(async () => {
    if (!user) return;
    try {
      const data = await fetchConversations();
      const total = data.conversations.reduce((acc, c) => acc + c.unreadCount, 0);
      setUnreadMessageCount(total);
    } catch {
      // Non-fatal
    }
  }, [user]);

  useEffect(() => {
    if (isAuthLoading) return;

    if (!user) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      activeRoomsRef.current.clear();
      setIsConnected(false);
      setNotifications([]);
      setUnreadNotificationCount(0);
      setUnreadMessageCount(0);
      return;
    }

    // Load persisted notifications and unread message totals for authenticated users
    void refreshNotifications();
    void refreshUnreadMessageCount();

    const socketUrl = resolveSocketUrl();
    const socket = io(socketUrl, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      auth: (cb) => {
        fetchSocketToken()
          .then(({ token }) => cb({ token }))
          .catch(() => cb({ token: '' }));
      },
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setIsConnected(true);
      // Re-join any active conversation rooms after reconnect
      for (const convId of activeRoomsRef.current) {
        socket.emit('conversation:join', convId);
      }
      void refreshNotifications();
      void refreshUnreadMessageCount();
    });

    socket.on('disconnect', () => {
      setIsConnected(false);
    });

    socket.on('notification:new', (payload: NotificationNewEvent) => {
      if (!payload?.notification) return;
      setNotifications((prev) => {
        if (prev.some((n) => n.id === payload.notification.id)) {
          return prev;
        }
        return [payload.notification, ...prev].slice(0, 30);
      });
      if (!payload.notification.isRead) {
        setUnreadNotificationCount((prev) => prev + 1);
      }
    });

    socket.on('message:new', (payload: MessageNewEvent) => {
      if (!payload?.message) return;
      for (const listener of messageListenersRef.current) {
        listener(payload);
      }
      void refreshUnreadMessageCount();
    });

    socket.on('conversation:read', (payload: ConversationReadEvent) => {
      if (!payload?.conversationId) return;
      for (const listener of readListenersRef.current) {
        listener(payload);
      }
      if (payload.userId === user.id) {
        void refreshUnreadMessageCount();
      }
    });

    return () => {
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setIsConnected(false);
    };
  }, [user, isAuthLoading, refreshNotifications, refreshUnreadMessageCount]);

  const markOneNotificationRead = useCallback(async (notificationId: string) => {
    const { notification } = await markNotificationRead(notificationId);
    setNotifications((prev) => {
      let decremented = false;
      const next = prev.map((n) => {
        if (n.id === notification.id) {
          if (!n.isRead && notification.isRead) {
            decremented = true;
          }
          return notification;
        }
        return n;
      });
      if (decremented) {
        setUnreadNotificationCount((count) => Math.max(0, count - 1));
      }
      return next;
    });
  }, []);

  const markAllRead = useCallback(async () => {
    await markAllNotificationsRead();
    const nowIso = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((n) => (n.isRead ? n : { ...n, isRead: true, readAt: nowIso })),
    );
    setUnreadNotificationCount(0);
  }, []);

  const removeOneNotification = useCallback(async (notificationId: string) => {
    const { unreadCount } = await deleteNotification(notificationId);
    setNotifications((prev) => prev.filter((n) => n.id !== notificationId));
    setUnreadNotificationCount(unreadCount);
  }, []);

  const clearAllNotifications = useCallback(async () => {
    await deleteAllNotifications();
    setNotifications([]);
    setUnreadNotificationCount(0);
  }, []);

  const joinConversation = useCallback((conversationId: string): Promise<boolean> => {
    activeRoomsRef.current.add(conversationId);
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      socket.emit('conversation:join', conversationId, (ack?: { ok?: boolean }) => {
        resolve(Boolean(ack?.ok));
      });
    });
  }, []);

  const leaveConversation = useCallback((conversationId: string) => {
    activeRoomsRef.current.delete(conversationId);
    const socket = socketRef.current;
    if (socket && socket.connected) {
      socket.emit('conversation:leave', conversationId);
    }
  }, []);

  const subscribeMessageNew = useCallback((listener: MessageNewListener) => {
    messageListenersRef.current.add(listener);
    return () => {
      messageListenersRef.current.delete(listener);
    };
  }, []);

  const subscribeConversationRead = useCallback((listener: ConversationReadListener) => {
    readListenersRef.current.add(listener);
    return () => {
      readListenersRef.current.delete(listener);
    };
  }, []);

  return (
    <SocketContext.Provider
      value={{
        isConnected,
        notifications,
        unreadNotificationCount,
        unreadMessageCount,
        isLoadingNotifications,
        refreshNotifications,
        refreshUnreadMessageCount,
        markOneNotificationRead,
        markAllRead,
        removeOneNotification,
        clearAllNotifications,
        joinConversation,
        leaveConversation,
        subscribeMessageNew,
        subscribeConversationRead,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket(): SocketContextValue {
  const ctx = useContext(SocketContext);
  if (!ctx) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return ctx;
}

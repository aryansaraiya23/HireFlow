import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  Building2,
  ChevronUp,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import {
  ApiClientError,
  createOrGetConversation,
  fetchCompanyColleagues,
  fetchConversationMessages,
  fetchConversations,
  markConversationRead,
  sendConversationMessage,
  type ChatMessage,
  type CompanyColleague,
  type ConversationReadOnlyState,
  type ConversationSummary,
} from '../../lib/api';
import { parseMessageLinks } from '../../lib/linkify';

function formatShortTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function mergeUniqueMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const map = new Map<string, ChatMessage>();
  for (const msg of existing) {
    map.set(msg.id, msg);
  }
  for (const msg of incoming) {
    map.set(msg.id, msg);
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
}

export function MessagesPage() {
  const { user } = useAuth();
  const {
    isConnected,
    joinConversation,
    leaveConversation,
    subscribeMessageNew,
    subscribeConversationRead,
    refreshUnreadMessageCount,
  } = useSocket();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedIdParam = searchParams.get('conversationId');

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [conversationsError, setConversationsError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');

  // Active thread state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesPage, setMessagesPage] = useState(1);
  const [messagesTotalPages, setMessagesTotalPages] = useState(1);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [threadState, setThreadState] = useState<ConversationReadOnlyState | null>(null);

  // Composer state
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Recruiter internal colleague picker
  const [showColleagues, setShowColleagues] = useState(false);
  const [colleagues, setColleagues] = useState<CompanyColleague[]>([]);
  const [isLoadingColleagues, setIsLoadingColleagues] = useState(false);
  const [colleaguesError, setColleaguesError] = useState<string | null>(null);
  const [startingColleagueId, setStartingColleagueId] = useState<string | null>(null);

  // Scroll management
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollAdjustRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);
  const shouldScrollToBottomRef = useRef(false);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === selectedIdParam) ?? null,
    [conversations, selectedIdParam],
  );

  const isActiveReadOnly = Boolean(threadState?.isReadOnly ?? activeConversation?.isReadOnly);
  const activeReadOnlyNotice =
    threadState?.readOnlyNotice ??
    activeConversation?.readOnlyNotice ??
    (isActiveReadOnly ? 'This recruiter is no longer at this company.' : null);

  const loadConversations = useCallback(async () => {
    setIsLoadingConversations(true);
    setConversationsError(null);
    try {
      const res = await fetchConversations();
      setConversations(res.conversations);
    } catch (err) {
      setConversationsError(
        err instanceof Error ? err.message : 'Unable to load conversations.',
      );
    } finally {
      setIsLoadingConversations(false);
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  // Select conversation and load page 1 of messages
  useEffect(() => {
    if (!selectedIdParam) {
      setMessages([]);
      setMessagesError(null);
      setThreadState(null);
      return;
    }

    let active = true;
    setMessages([]);
    setMessagesPage(1);
    setMessagesTotalPages(1);
    setMessagesError(null);
    setSendError(null);
    setThreadState(null);
    setIsLoadingMessages(true);

    const loadInitialThread = async () => {
      try {
        const res = await fetchConversationMessages(selectedIdParam, 1, 30);
        if (!active) return;
        shouldScrollToBottomRef.current = true;
        setMessages(res.messages);
        if (res.conversationState) {
          setThreadState(res.conversationState);
        }
        setMessagesPage(res.pagination.page);
        setMessagesTotalPages(res.pagination.totalPages);

        await joinConversation(selectedIdParam);

        // Mark as read if unread or on open
        await markConversationRead(selectedIdParam);
        if (!active) return;
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedIdParam ? { ...c, unreadCount: 0 } : c)),
        );
        void refreshUnreadMessageCount();
      } catch (err) {
        if (!active) return;
        setMessagesError(
          err instanceof Error ? err.message : 'Unable to load conversation messages.',
        );
      } finally {
        if (active) setIsLoadingMessages(false);
      }
    };

    void loadInitialThread();

    return () => {
      active = false;
      leaveConversation(selectedIdParam);
    };
  }, [selectedIdParam, joinConversation, leaveConversation, refreshUnreadMessageCount]);

  // Adjust scroll after messages update (either preserve position when prepending older, or scroll to bottom)
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    if (pendingScrollAdjustRef.current) {
      const { prevHeight, prevTop } = pendingScrollAdjustRef.current;
      const newHeight = el.scrollHeight;
      el.scrollTop = prevTop + (newHeight - prevHeight);
      pendingScrollAdjustRef.current = null;
      return;
    }

    if (shouldScrollToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      shouldScrollToBottomRef.current = false;
    }
  }, [messages]);

  // Subscribe to real-time message:new and conversation:read
  useEffect(() => {
    const unsubMessage = subscribeMessageNew(({ conversationId, message }) => {
      const isViewing = selectedIdParam === conversationId;

      if (isViewing) {
        shouldScrollToBottomRef.current = true;
        setMessages((prev) => mergeUniqueMessages(prev, [message]));
        if (message.senderId !== user?.id) {
          void markConversationRead(conversationId).catch(() => undefined);
        }
      }

      setConversations((prev) => {
        const exists = prev.some((c) => c.id === conversationId);
        if (!exists) {
          void loadConversations();
          return prev;
        }
        const updated = prev.map((c) => {
          if (c.id !== conversationId) return c;
          const isIncoming = message.senderId !== user?.id;
          return {
            ...c,
            lastMessage: {
              id: message.id,
              senderId: message.senderId,
              body: message.body,
              createdAt: message.createdAt,
            },
            lastMessageAt: message.createdAt,
            unreadCount: isViewing || !isIncoming ? 0 : c.unreadCount + 1,
          };
        });
        return updated.sort((a, b) => {
          const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
          const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
          return tb - ta;
        });
      });
    });

    const unsubRead = subscribeConversationRead(({ conversationId, userId, lastReadAt }) => {
      if (userId === user?.id) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === conversationId ? { ...c, unreadCount: 0, lastReadAt } : c,
          ),
        );
      }
    });

    return () => {
      unsubMessage();
      unsubRead();
    };
  }, [
    selectedIdParam,
    user?.id,
    subscribeMessageNew,
    subscribeConversationRead,
    loadConversations,
  ]);

  const handleSelectConversation = (conversationId: string) => {
    setSearchParams({ conversationId });
  };

  const handleLoadOlder = async () => {
    if (!selectedIdParam || isLoadingOlder || messagesPage >= messagesTotalPages) return;
    const el = scrollContainerRef.current;
    if (el) {
      pendingScrollAdjustRef.current = {
        prevHeight: el.scrollHeight,
        prevTop: el.scrollTop,
      };
    }

    setIsLoadingOlder(true);
    try {
      const nextPage = messagesPage + 1;
      const res = await fetchConversationMessages(selectedIdParam, nextPage, 30);
      setMessages((prev) => mergeUniqueMessages(res.messages, prev));
      setMessagesPage(res.pagination.page);
      setMessagesTotalPages(res.pagination.totalPages);
    } catch (err) {
      pendingScrollAdjustRef.current = null;
      setMessagesError(
        err instanceof Error ? err.message : 'Unable to load older messages.',
      );
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const submitMessage = async () => {
    if (!selectedIdParam || isSending || isActiveReadOnly) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    setIsSending(true);
    setSendError(null);
    try {
      const { message } = await sendConversationMessage(selectedIdParam, trimmed);
      setDraft('');
      shouldScrollToBottomRef.current = true;
      setMessages((prev) => mergeUniqueMessages(prev, [message]));
      setConversations((prev) =>
        prev
          .map((c) =>
            c.id === selectedIdParam
              ? {
                  ...c,
                  lastMessage: {
                    id: message.id,
                    senderId: message.senderId,
                    body: message.body,
                    createdAt: message.createdAt,
                  },
                  lastMessageAt: message.createdAt,
                  unreadCount: 0,
                }
              : c,
          )
          .sort((a, b) => {
            const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
            const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
            return tb - ta;
          }),
      );
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setIsSending(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage();
    }
  };

  const handleOpenColleagues = async () => {
    setShowColleagues(true);
    setIsLoadingColleagues(true);
    setColleaguesError(null);
    try {
      const res = await fetchCompanyColleagues();
      setColleagues(res.colleagues);
    } catch (err) {
      setColleaguesError(
        err instanceof ApiClientError
          ? err.message
          : 'Active company membership is required to message colleagues.',
      );
    } finally {
      setIsLoadingColleagues(false);
    }
  };

  const handleStartInternalChat = async (colleagueUserId: string) => {
    setStartingColleagueId(colleagueUserId);
    setColleaguesError(null);
    try {
      const res = await createOrGetConversation({
        type: 'recruiter_internal',
        recipientUserId: colleagueUserId,
      });
      setShowColleagues(false);
      await loadConversations();
      setSearchParams({ conversationId: res.conversation.id });
    } catch (err) {
      setColleaguesError(
        err instanceof Error ? err.message : 'Unable to start internal conversation.',
      );
    } finally {
      setStartingColleagueId(null);
    }
  };

  const filteredConversations = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        (c.otherParticipant?.fullName ?? '').toLowerCase().includes(q) ||
        (c.companyName ?? '').toLowerCase().includes(q) ||
        c.applications.some((a) => a.jobTitle.toLowerCase().includes(q)),
    );
  }, [conversations, filterText]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-6 sm:px-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Messages</h1>
            <p className="text-xs text-slate-500">
              {user?.role === 'recruiter'
                ? 'Communicate with candidates and active teammates in real time.'
                : 'Chat directly with recruiters about roles and applications.'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                isConnected
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              {isConnected ? (
                <>
                  <Wifi className="h-3.5 w-3.5" />
                  Live
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5" />
                  Reconnecting…
                </>
              )}
            </span>
            {user?.role === 'recruiter' && (
              <button
                type="button"
                onClick={() => void handleOpenColleagues()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Internal Chat
              </button>
            )}
          </div>
        </div>

        {/* Main Split Layout */}
        <div className="grid flex-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs md:h-[calc(100vh-14rem)] md:min-h-[540px] md:grid-cols-[340px_1fr]">
          {/* Left Pane: Conversation List */}
          <aside
            className={`flex flex-col border-r border-slate-200 ${
              selectedIdParam ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div className="border-b border-slate-100 p-3">
              <input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Search conversations…"
                aria-label="Search conversations"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {isLoadingConversations ? (
                <div className="flex items-center justify-center py-16 text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
                  Loading conversations…
                </div>
              ) : conversationsError ? (
                <div className="p-4 text-xs text-rose-700">
                  <p className="font-semibold">Unable to load conversations</p>
                  <p className="mt-1">{conversationsError}</p>
                </div>
              ) : filteredConversations.length === 0 ? (
                <div className="px-5 py-14 text-center">
                  <MessageSquare className="mx-auto h-8 w-8 text-slate-300" />
                  <p className="mt-3 text-sm font-semibold text-slate-800">
                    {conversations.length === 0 ? 'No conversations yet' : 'No matching threads'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {user?.role === 'candidate'
                      ? 'Visit a company profile or one of your applications to message a recruiter.'
                      : 'Start an internal chat with a colleague or message an applicant from your job views.'}
                  </p>
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const isActive = conv.id === selectedIdParam;
                  const isInternal = conv.type === 'recruiter_internal';
                  const isRecruiterViewingCandidate =
                    !isInternal && user?.role === 'recruiter';
                  const linkedApps = conv.applications ?? (conv.application ? [conv.application] : []);
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => handleSelectConversation(conv.id)}
                      className={`flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition hover:bg-slate-50 ${
                        isActive ? 'bg-indigo-50/70' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-bold text-slate-900">
                              {conv.otherParticipant?.fullName ?? 'HireFlow Member'}
                            </span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                isInternal
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-indigo-50 text-indigo-700'
                              }`}
                            >
                              {isInternal ? 'Internal' : 'External'}
                            </span>
                            {conv.isReadOnly && (
                              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                                Read-only
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-slate-500">
                            {isRecruiterViewingCandidate ? (
                              <>
                                Candidate
                                {conv.otherParticipant?.location
                                  ? ` · ${conv.otherParticipant.location}`
                                  : ''}
                              </>
                            ) : (
                              <>
                                {conv.companyName ?? ''}
                                {conv.otherParticipant?.designation
                                  ? ` · ${conv.otherParticipant.designation}`
                                  : ''}
                              </>
                            )}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className="text-[10px] text-slate-400">
                            {formatShortTime(conv.lastMessage?.createdAt ?? conv.lastMessageAt)}
                          </span>
                          {conv.unreadCount > 0 && (
                            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-[10px] font-bold text-white">
                              {conv.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>

                      {linkedApps.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1">
                          {linkedApps.slice(0, 2).map((app) => (
                            <div
                              key={app.id}
                              className="inline-flex max-w-full items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700"
                            >
                              <Briefcase className="h-3 w-3 shrink-0 text-slate-500" />
                              <span className="truncate">{app.jobTitle}</span>
                            </div>
                          ))}
                          {linkedApps.length > 2 && (
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              +{linkedApps.length - 2} more
                            </span>
                          )}
                        </div>
                      ) : isRecruiterViewingCandidate ? (
                        <span className="inline-flex w-fit items-center rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                          General Inquiry
                        </span>
                      ) : null}

                      <p
                        className={`truncate text-xs ${
                          conv.unreadCount > 0
                            ? 'font-semibold text-slate-800'
                            : 'text-slate-500'
                        }`}
                      >
                        {conv.lastMessage
                          ? `${conv.lastMessage.senderId === user?.id ? 'You: ' : ''}${conv.lastMessage.body}`
                          : 'No messages yet — say hello!'}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Pane: Active Thread */}
          <section
            className={`flex flex-col ${selectedIdParam ? 'flex' : 'hidden md:flex'}`}
          >
            {!selectedIdParam ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
                <MessageSquare className="h-10 w-10 text-slate-300" />
                <h2 className="mt-3 text-base font-semibold text-slate-900">
                  Select a conversation
                </h2>
                <p className="mt-1 max-w-sm text-xs text-slate-500">
                  Choose a thread from the left to view message history and send real-time
                  messages.
                </p>
              </div>
            ) : (
              <>
                {/* Thread Header */}
                <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6">
                  <div className="flex min-w-0 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSearchParams({})}
                      aria-label="Back to conversations"
                      className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                          {activeConversation?.otherParticipant?.fullName ?? 'Conversation'}
                        </h2>
                        {activeConversation && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              activeConversation.type === 'recruiter_internal'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-indigo-50 text-indigo-700'
                            }`}
                          >
                            {activeConversation.type === 'recruiter_internal'
                              ? 'Internal'
                              : 'External'}
                          </span>
                        )}
                      </div>
                      {activeConversation && (
                        <p className="truncate text-xs text-slate-500">
                          {activeConversation.type !== 'recruiter_internal' &&
                          user?.role === 'recruiter' ? (
                            <>
                              Candidate
                              {activeConversation.otherParticipant?.location
                                ? ` · ${activeConversation.otherParticipant.location}`
                                : ''}
                            </>
                          ) : (
                            <>
                              <Building2 className="mr-1 inline h-3 w-3 text-slate-400" />
                              {activeConversation.companyName ?? ''}
                              {activeConversation.otherParticipant?.designation
                                ? ` · ${activeConversation.otherParticipant.designation}`
                                : ` · ${activeConversation.otherParticipant?.role ?? ''}`}
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  </div>

                  {activeConversation &&
                    (activeConversation.applications?.length ?? 0) > 0 && (
                      <div className="hidden flex-wrap items-center justify-end gap-1.5 sm:flex">
                        {activeConversation.applications.map((app) => (
                          <Link
                            key={app.id}
                            to={`/jobs/${app.jobId}`}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Briefcase className="h-3.5 w-3.5 text-indigo-600" />
                            {app.jobTitle}
                          </Link>
                        ))}
                      </div>
                    )}
                </div>

                {/* Messages Scroll Area */}
                <div
                  ref={scrollContainerRef}
                  className="flex-1 overflow-y-auto bg-slate-50/60 px-4 py-4 sm:px-6"
                >
                  {isLoadingMessages ? (
                    <div className="flex h-full items-center justify-center text-xs text-slate-500">
                      <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-600" />
                      Loading messages…
                    </div>
                  ) : messagesError ? (
                    <div className="mx-auto mt-8 max-w-md rounded-2xl border border-rose-200 bg-rose-50 p-4 text-center text-xs text-rose-700">
                      <AlertCircle className="mx-auto mb-2 h-5 w-5" />
                      {messagesError}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {messagesPage < messagesTotalPages && (
                        <div className="flex justify-center pb-2">
                          <button
                            type="button"
                            onClick={() => void handleLoadOlder()}
                            disabled={isLoadingOlder}
                            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 disabled:opacity-50"
                          >
                            {isLoadingOlder ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ChevronUp className="h-3.5 w-3.5" />
                            )}
                            Load older messages
                          </button>
                        </div>
                      )}

                      {messages.length === 0 ? (
                        <div className="py-16 text-center text-xs text-slate-500">
                          No messages in this conversation yet. Send the first message below!
                        </div>
                      ) : (
                        messages.map((msg) => {
                          const isMine = msg.senderId === user?.id;
                          return (
                            <div
                              key={msg.id}
                              className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                            >
                              <div
                                className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm shadow-xs sm:max-w-[70%] ${
                                  isMine
                                    ? 'rounded-br-sm bg-indigo-600 text-white'
                                    : 'rounded-bl-sm border border-slate-200 bg-white text-slate-800'
                                }`}
                              >
                                <p className="whitespace-pre-wrap break-words">
                                  {parseMessageLinks(msg.body).map((segment, index) =>
                                    segment.type === 'link' ? (
                                      <a
                                        key={`${msg.id}-link-${index}`}
                                        href={segment.href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className={`break-all underline underline-offset-2 transition ${
                                          isMine
                                            ? 'text-white decoration-indigo-200 hover:decoration-white'
                                            : 'text-indigo-600 decoration-indigo-300 hover:text-indigo-800'
                                        }`}
                                      >
                                        {segment.value}
                                      </a>
                                    ) : (
                                      <span key={`${msg.id}-text-${index}`}>{segment.value}</span>
                                    ),
                                  )}
                                </p>
                              </div>
                              <span className="mt-1 px-1 text-[10px] text-slate-400">
                                {isMine ? 'You' : msg.senderName} ·{' '}
                                {formatShortTime(msg.createdAt)}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                {/* Composer */}
                {!messagesError && (
                  <form
                    onSubmit={handleFormSubmit}
                    className="border-t border-slate-200 bg-white p-3 sm:px-6 sm:py-4"
                  >
                    {isActiveReadOnly && activeReadOnlyNotice && (
                      <div
                        role="status"
                        className="mb-2.5 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
                      >
                        <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                        <span>{activeReadOnlyNotice}</span>
                      </div>
                    )}
                    {sendError && (
                      <p className="mb-2 text-xs font-medium text-rose-600">{sendError}</p>
                    )}
                    <div className="flex items-end gap-2">
                      <textarea
                        rows={1}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={handleComposerKeyDown}
                        disabled={isActiveReadOnly}
                        maxLength={4000}
                        placeholder={
                          isActiveReadOnly
                            ? activeReadOnlyNotice ?? 'Messaging is disabled for this conversation.'
                            : 'Write a message… (Enter to send)'
                        }
                        aria-label="Message body"
                        className="max-h-32 min-h-[42px] flex-1 resize-y rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                      />
                      <button
                        type="submit"
                        disabled={isActiveReadOnly || isSending || !draft.trim()}
                        aria-label="Send message"
                        className="inline-flex h-[42px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isSending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Send className="h-4 w-4" />
                        )}
                        <span className="hidden sm:inline">Send</span>
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </section>
        </div>

        {/* Internal Colleague Discovery Modal (Recruiters only) */}
        {showColleagues && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-5 w-5 text-emerald-600" />
                  <h2 className="text-lg font-bold text-slate-900">Message a Colleague</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowColleagues(false)}
                  aria-label="Close colleague selector"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Active recruiters in your company workspace. Pending or rejected members are
                never listed.
              </p>

              <div className="mt-4 max-h-72 overflow-y-auto">
                {isLoadingColleagues ? (
                  <div className="flex items-center justify-center py-8 text-xs text-slate-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-600" />
                    Loading active colleagues…
                  </div>
                ) : colleaguesError ? (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                    {colleaguesError}
                  </div>
                ) : colleagues.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No other active recruiters are currently in your company.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {colleagues.map((colleague) => (
                      <li
                        key={colleague.userId}
                        className="flex items-center justify-between gap-3 p-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {colleague.fullName}
                          </p>
                          <p className="truncate text-xs text-slate-500">
                            {colleague.designation ?? 'Recruiter'} ·{' '}
                            <span className="capitalize">{colleague.role}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={startingColleagueId === colleague.userId}
                          onClick={() => void handleStartInternalChat(colleague.userId)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {startingColleagueId === colleague.userId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5" />
                          )}
                          Chat
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}

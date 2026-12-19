import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { useCommunities } from '../../context/CommunityContext';
import { formatFirestoreErrorForUser } from '../../firebase';
import {
  Phone,
  Video,
  Send,
  Image as ImageIcon,
  Mic,
  Smile,
  Paperclip,
  MoreVertical,
  Play,
  Pause,
  CheckCheck,
  Sparkles,
  Square,
  ShieldAlert,
  Pin,
  PinOff,
  Users,
  ShieldCheck,
  ArrowLeft,
  Loader2,
  X,
  Camera,
  Heart,
  Trash2,
  Pencil,
  Check,
  Reply,
  Forward,
  EyeOff,
  CheckCircle2,
  Search,
  ChevronUp,
  ChevronDown,
  MoreHorizontal,
  Download,
  Upload,
  MessageSquarePlus,
  VolumeX,
  Volume2,
  Archive,
  ArchiveRestore,
  Info,
  Clock,
  FileText,
  AlertCircle,
  RotateCcw,
  Crown,
  LogOut,
  QrCode,
  UserCheck,
  RefreshCw,
  Lock,
  Gift,
  Trophy,
} from 'lucide-react';
import { resolveApiUrl } from '../../utils/api';
import { auth, db } from '../../firebase';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { WallpaperStudioModal } from '../wallpapers/WallpaperStudioModal';
import { CreateGroupModal } from './CreateGroupModal';
import { ChatEmojiPicker } from './ChatEmojiPicker';
import { StickerStudioModal } from './StickerStudioModal';
import { ChatInfoDrawer } from './ChatInfoDrawer';
import { LeaveChatModal } from './LeaveChatModal';
import { ClientDialogWindow } from './ClientDialogWindow';
import { SendGiftModal, CreateGiveawayModal, MenderPlusInteractiveCard } from './GiftAndGiveawayModals';
import { Avatar } from '../common/Avatar';
import { MenderPlusBadge } from '../common/MenderPlusBadge';
import { OfflineMediaImage, OfflineMediaVideo } from '../common/OfflineMedia';
import { TypingIndicatorText } from '../common/TypingIndicatorText';
import { MENDER_WALLPAPERS } from '../../data/menderWallpapers';
import { resolvePlayableMediaUrl } from '../../utils/media';
import { renderRichText } from '../../utils/richText';
import { getChatDraft, saveChatDraft, clearChatDraft } from '../../utils/offlineSync';
import { isElectronApp, saveBlobOnDesktopOrBrowser } from '../../utils/electron';
import {
  ensureSecurityWelcomeMessage,
  sendSecurityEventNotification,
  sendSystemLoginSecurityNotification,
  clearSecurityMessagesLocal,
} from '../../utils/securityNotifications';
import {
  listPendingJoinRequests,
  mergePendingJoinRequestsWithLocal,
  resolveChatInvitePreview,
  reviewJoinRequestAction,
  submitInviteJoinOrRequest,
  updateChatAccessSettings,
} from '../../utils/chatInvites';
import { Message, Chat, ChatJoinRequest, MenderPlusGift, MenderPlusGiveaway } from '../../types';
import {
  getMessageReactionSummary,
  loadQuickReactions,
  QUICK_REACTIONS_UPDATED_EVENT,
  resolveAvailableReactionsForChat,
} from '../../utils/reactionConfig';

const getMessageDateMs = (ts?: any, idWithTimestamp?: string): number => {
  if (ts) {
    try {
      if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
      if (ts instanceof Date) {
        const ms = ts.getTime();
        if (!Number.isNaN(ms)) return ms;
      }
      if (typeof ts.toMillis === 'function') {
        const ms = ts.toMillis();
        if (Number.isFinite(ms)) return ms;
      }
      if (typeof ts.seconds === 'number') {
        return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
      }
      if (typeof ts._seconds === 'number') {
        return ts._seconds * 1000 + Math.floor((ts._nanoseconds || 0) / 1e6);
      }
      if (typeof ts === 'string') {
        const parsed = new Date(ts).getTime();
        if (!Number.isNaN(parsed)) return parsed;
      }
    } catch {
      // fall through to id fallback
    }
  }
  if (idWithTimestamp) {
    const match = idWithTimestamp.match(/_(\d{13})(?:_|$)/);
    if (match) {
      const parsedIdMs = Number(match[1]);
      if (Number.isFinite(parsedIdMs)) return parsedIdMs;
    }
  }
  return 0;
};

const getDayKey = (ts?: any, idWithTimestamp?: string): string => {
  const ms = getMessageDateMs(ts, idWithTimestamp);
  if (!ms) return 'today';
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

const formatDayLabel = (ts?: any, idWithTimestamp?: string): string => {
  const ms = getMessageDateMs(ts, idWithTimestamp);
  if (!ms) return 'Сегодня';
  const d = new Date(ms);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (isToday) return 'Сегодня';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();
  if (isYesterday) return 'Вчера';

  return d.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
};

export const ChatWindow: React.FC = () => {
  const {
    chats,
    activeChat,
    setActiveChatId,
    messages,
    hasMoreMessages,
    loadMoreMessages,
    typingUsersByChat,
    messageLikesByMe,
    messageReactions,
    deletedForMeMessageIds,
    activeChatMembers,
    usersDirectory,
    sendMessage,
    setChatTyping,
    editMessage,
    deleteMessageForMe,
    deleteMessageForEveryone,
    reactToMessage,
    forwardMessageToTarget,
    startDirectChatWithUser,
    startCall,
    togglePinChat,
    pinChatMessage,
    toggleMuteChat,
    toggleArchiveChat,
    deleteChatForMe,
    deleteChatForBoth,
    addMemberToChat,
    updateMemberRole,
    removeMemberFromChat,
    openUserProfile,
    viewedUserProfile,
    closeUserProfile,
    joinPublicChat,
    getEffectiveWallpaper,
    isOnline,
    pendingOutboxCount,
    isSyncingOutbox,
    syncOfflineOutboxNow,
    retryOutboxMessage,
    discardOutboxMessage,
    customStickers,
    deleteCustomSticker,
    setActiveTab,
    refreshPageDataNow,
  } = useChat();
  const {
    firebaseUser,
    profile,
    privateData,
    isCloudSession,
    isEmailVerificationPending,
    userSessions,
    lockSessionWithPin,
    blockUser,
    unblockUser,
    isUserBlocked,
    submitReport,
    getSyncAuthHeader,
  } = useAuth();
  const { activeClientDialog } = useCommunities();

  const [userQuickReactions, setUserQuickReactions] = useState<string[]>(() =>
    loadQuickReactions(profile?.uid, privateData?.quickReactions)
  );
  useEffect(() => {
    setUserQuickReactions(loadQuickReactions(profile?.uid, privateData?.quickReactions));
  }, [profile?.uid, privateData?.quickReactions]);
  useEffect(() => {
    const syncReactions = () => {
      setUserQuickReactions(loadQuickReactions(profile?.uid, privateData?.quickReactions));
    };
    window.addEventListener(QUICK_REACTIONS_UPDATED_EVENT, syncReactions);
    return () => window.removeEventListener(QUICK_REACTIONS_UPDATED_EVENT, syncReactions);
  }, [profile?.uid, privateData?.quickReactions]);

  const chatReactionPolicy = useMemo(
    () => resolveAvailableReactionsForChat(userQuickReactions, activeChat),
    [userQuickReactions, activeChat]
  );

  const [inputText, setInputText] = useState('');
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [replyingToMessage, setReplyingToMessage] = useState<Message | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    msg: Message;
    x: number;
    y: number;
  } | null>(null);
  const [showAttachmentsMenu, setShowAttachmentsMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showStickerStudio, setShowStickerStudio] = useState(false);
  const [showWallpaperModal, setShowWallpaperModal] = useState(false);
  const [newModalType, setNewModalType] = useState<'direct' | 'group' | null>(null);
  const [showInfoDrawer, setShowInfoDrawer] = useState(false);
  const [drawerInitialModal, setDrawerInitialModal] = useState<'qr' | 'requests' | 'members' | null>(null);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveTransferModalChat, setLeaveTransferModalChat] = useState<{
    chatId: string;
    name: string;
    type: 'group' | 'channel';
  } | null>(null);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [headerMenuAnchor, setHeaderMenuAnchor] = useState<{
    left: number;
    top: number;
    isDesktop: boolean;
  }>({ left: 12, top: 64, isDesktop: true });
  const [headerMenuBusy, setHeaderMenuBusy] = useState(false);
  const [headerMenuError, setHeaderMenuError] = useState('');
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [securityResponses, setSecurityResponses] = useState<Record<string, 'confirmed' | 'reported'>>({});
  const [copiedSecurityCodeId, setCopiedSecurityCodeId] = useState<string | null>(null);
  const [securityBusyAction, setSecurityBusyAction] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [pendingMediaFiles, setPendingMediaFiles] = useState<
    { id: string; file: File; type: 'image' | 'video'; previewUrl: string }[]
  >([]);

  // In-chat search
  const [isSearchingChat, setIsSearchingChat] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [chatSearchIndex, setChatSearchIndex] = useState(0);

  // Per-chat pinned message (saved locally per chat)
  const [pinnedMessageId, setPinnedMessageId] = useState<string | null>(null);

  // Join requests bar & modal (under chat header)
  const hasCloudAuth = Boolean(isCloudSession && !isEmailVerificationPending && auth.currentUser);
  const [pendingJoinRequests, setPendingJoinRequests] = useState<
    Array<ChatJoinRequest & { createdAtMs?: number }>
  >([]);
  const [loadingJoinRequests, setLoadingJoinRequests] = useState(false);
  const [showJoinRequestsModal, setShowJoinRequestsModal] = useState(false);
  const [reviewingJoinReqId, setReviewingJoinReqId] = useState<string | null>(null);
  const [joinReqFeedback, setJoinReqFeedback] = useState<string | null>(null);
  const [togglingJoinByReq, setTogglingJoinByReq] = useState(false);
  const [publicRequestSending, setPublicRequestSending] = useState(false);
  const [publicRequestStatusMsg, setPublicRequestStatusMsg] = useState<string | null>(null);

  // Mender+ Gifts & Giveaways state
  const [showGiftModal, setShowGiftModal] = useState(false);
  const [showGiveawayModal, setShowGiveawayModal] = useState(false);
  const [giftsMap, setGiftsMap] = useState<Record<string, MenderPlusGift>>({});
  const [giveawaysMap, setGiveawaysMap] = useState<Record<string, MenderPlusGiveaway>>({});

  // Scroll-to-bottom & Drag-drop
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const textInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messagesContentRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const typingStopTimerRef = useRef<number | null>(null);
  const lastTypingSentAtRef = useRef<number>(0);
  const lastTypingChatIdRef = useRef<string | null>(null);
  const setChatTypingRef = useRef(setChatTyping);
  setChatTypingRef.current = setChatTyping;

  // Voice & Video Circle Recording States
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isRecordingVideoCircle, setIsRecordingVideoCircle] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const liveVideoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const recordingTimerRef = useRef<number | null>(null);

  // Audio playback
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const prevChatIdRef = useRef<string | null>(null);
  const prevLastMsgIdRef = useRef<string | null>(null);

  const visibleMessages = useMemo(() => {
    return messages.filter(
      m =>
        !deletedForMeMessageIds[m.messageId] &&
        !(profile?.uid && m.deletedForUserIds?.includes(profile.uid))
    );
  }, [messages, deletedForMeMessageIds, profile?.uid]);

  useEffect(() => {
    const uid = profile?.uid;
    if (!uid) {
      setSecurityResponses({});
      return;
    }
    try {
      const raw = localStorage.getItem(`mender_sec_responses_${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, 'confirmed' | 'reported'>;
        if (parsed && typeof parsed === 'object') {
          setSecurityResponses(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [profile?.uid]);

  const recordSecurityResponse = (messageId: string, decision: 'confirmed' | 'reported', deviceLabel?: string) => {
    const uid = profile?.uid;
    setSecurityResponses(prev => {
      const next = { ...prev, [messageId]: decision };
      if (uid) {
        try {
          localStorage.setItem(`mender_sec_responses_${uid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      return next;
    });
    if (decision === 'reported' && uid) {
      void sendSecurityEventNotification(uid, {
        type: 'suspicious_reported',
        reportedDevice: deviceLabel,
      });
    }
  };

  const [transferRespondingId, setTransferRespondingId] = useState<string | null>(null);
  const [transferResultsById, setTransferResultsById] = useState<
    Record<string, { status: 'accepted' | 'declined' | 'error'; text: string }>
  >({});

  useEffect(() => {
    const uid = profile?.uid;
    const chatId = activeChat?.chatId || '';
    if (!uid || !chatId.startsWith('chat_system_security_')) return;
    void ensureSecurityWelcomeMessage(uid, {
      hasPin: Boolean(privateData?.pinHash && privateData?.twoFactorEnabled !== false),
      qr6CodeEnabled: Boolean(privateData?.qr6CodeEnabled),
      isCloudSession,
      emailVerified: Boolean(isCloudSession && !isEmailVerificationPending),
      activeSessionsCount: userSessions.length,
    });
  }, [
    activeChat?.chatId,
    profile?.uid,
    privateData?.pinHash,
    privateData?.qr6CodeEnabled,
    isCloudSession,
    isEmailVerificationPending,
    userSessions.length,
  ]);

  const searchMatches = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return [] as Message[];
    return visibleMessages.filter(
      m =>
        m.content?.toLowerCase().includes(q) ||
        m.senderName?.toLowerCase().includes(q)
    );
  }, [visibleMessages, chatSearchQuery]);

  const pinnedMessage = useMemo(() => {
    if (!pinnedMessageId) return null;
    return visibleMessages.find(m => m.messageId === pinnedMessageId) || null;
  }, [pinnedMessageId, visibleMessages]);

  const scrollMessagesToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const container = messagesScrollRef.current;
    if (!container) return;
    const targetTop = Math.max(0, container.scrollHeight - container.clientHeight);
    if (behavior === 'smooth') {
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      container.scrollTop = targetTop;
    }
  }, []);

  useEffect(() => {
    const chatId = activeChat?.chatId || null;
    const lastMsg =
      visibleMessages.length > 0 ? visibleMessages[visibleMessages.length - 1] : null;
    const lastMsgId = lastMsg?.messageId || null;
    const chatChanged = prevChatIdRef.current !== chatId;

    if (chatChanged) {
      prevChatIdRef.current = chatId;
      prevLastMsgIdRef.current = lastMsgId;
      isNearBottomRef.current = true;
      const rafId = window.requestAnimationFrame(() => {
        scrollMessagesToBottom('auto');
      });
      return () => window.cancelAnimationFrame(rafId);
    }

    if (lastMsgId && lastMsgId !== prevLastMsgIdRef.current) {
      const hadPrevMsg = Boolean(prevLastMsgIdRef.current);
      prevLastMsgIdRef.current = lastMsgId;
      const isOwnNewMsg = Boolean(profile?.uid && lastMsg?.senderId === profile.uid);
      if (isOwnNewMsg || isNearBottomRef.current) {
        const useSmooth = hadPrevMsg && isOwnNewMsg && !isNearBottomRef.current;
        const rafId = window.requestAnimationFrame(() => {
          scrollMessagesToBottom(useSmooth ? 'smooth' : 'auto');
        });
        return () => window.cancelAnimationFrame(rafId);
      }
    } else {
      prevLastMsgIdRef.current = lastMsgId;
    }
  }, [activeChat?.chatId, visibleMessages, profile?.uid, scrollMessagesToBottom]);

  useEffect(() => {
    const container = messagesScrollRef.current;
    const contentEl = messagesContentRef.current;
    if (!container || typeof window === 'undefined') return;

    let rafId: number | null = null;
    const pinIfNearBottom = () => {
      if (!isNearBottomRef.current) return;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        scrollMessagesToBottom('auto');
      });
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(pinIfNearBottom) : null;
    resizeObserver?.observe(container);
    if (contentEl) resizeObserver?.observe(contentEl);

    const vv = window.visualViewport;
    vv?.addEventListener('resize', pinIfNearBottom);
    window.addEventListener('resize', pinIfNearBottom);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      vv?.removeEventListener('resize', pinIfNearBottom);
      window.removeEventListener('resize', pinIfNearBottom);
    };
  }, [activeChat?.chatId, scrollMessagesToBottom]);

  useEffect(() => {
    setEditingMessage(null);
    setReplyingToMessage(null);
    setContextMenu(null);
    setShowEmojiPicker(false);
    setShowAttachmentsMenu(false);
    setShowHeaderMenu(false);
    setShowLeaveModal(false);
    setShowJoinRequestsModal(false);
    setJoinReqFeedback(null);
    setPublicRequestStatusMsg(null);
    setHeaderMenuError('');
    setIsSearchingChat(false);
    setChatSearchQuery('');
    setChatSearchIndex(0);
    setShowScrollBottom(false);

    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (lastTypingSentAtRef.current > 0 && lastTypingChatIdRef.current) {
      const prevTypingChatId = lastTypingChatIdRef.current;
      lastTypingSentAtRef.current = 0;
      lastTypingChatIdRef.current = null;
      setChatTypingRef.current(prevTypingChatId, false);
    }

    if (activeChat?.chatId) {
      setInputText(getChatDraft(profile?.uid, activeChat.chatId));
      if (activeChat.pinnedMessageId !== undefined) {
        setPinnedMessageId(activeChat.pinnedMessageId || null);
      } else {
        try {
          setPinnedMessageId(localStorage.getItem(`mender_pinned_msg_${activeChat.chatId}`));
        } catch {
          setPinnedMessageId(null);
        }
      }
    } else {
      setInputText('');
      setPinnedMessageId(null);
    }
  }, [activeChat?.chatId, profile?.uid]);

  // Load & auto-refresh pending join requests for groups/channels where current user is owner/admin
  const refreshPendingJoinRequests = useMemo(
    () => async () => {
      const myUid = profile?.uid;
      if (!activeChat || activeChat.type === 'direct' || !myUid) {
        setPendingJoinRequests([]);
        return;
      }
      const isSys =
        activeChat.peerUserId === 'mender_security_bot' ||
        activeChat.chatId.startsWith('chat_system_security_') ||
        activeChat.peerUserId === 'mender_channels_bot' ||
        activeChat.chatId.startsWith('chat_system_channels_');
      if (isSys) {
        setPendingJoinRequests([]);
        return;
      }
      const myMem = activeChatMembers.find(m => m.userId === myUid);
      const effectiveRole = myMem?.role || activeChat.myRole;
      const isStaffNow =
        effectiveRole === 'owner' ||
        effectiveRole === 'admin' ||
        effectiveRole === 'moderator' ||
        activeChat.ownerId === myUid;
      if (!isStaffNow) {
        setPendingJoinRequests([]);
        return;
      }
      setLoadingJoinRequests(true);
      try {
        const list = await listPendingJoinRequests({
          chat: activeChat,
          currentUid: myUid,
          hasCloudAuth,
        });
        setPendingJoinRequests(list);
      } catch {
        setPendingJoinRequests([]);
      } finally {
        setLoadingJoinRequests(false);
      }
    },
    [activeChat, activeChatMembers, profile?.uid, hasCloudAuth]
  );

  useEffect(() => {
    void refreshPendingJoinRequests();
    if (!activeChat || activeChat.type === 'direct') return;

    const myUid = profile?.uid;
    const isSys =
      activeChat.peerUserId === 'mender_security_bot' ||
      activeChat.chatId.startsWith('chat_system_security_') ||
      activeChat.peerUserId === 'mender_channels_bot' ||
      activeChat.chatId.startsWith('chat_system_channels_');
    const myMem = activeChatMembers.find(m => m.userId === myUid);
    const effectiveRole = myMem?.role || activeChat.myRole;
    const isStaffNow =
      Boolean(myUid) &&
      (effectiveRole === 'owner' ||
        effectiveRole === 'admin' ||
        effectiveRole === 'moderator' ||
        activeChat.ownerId === myUid);

    let unsubLive: (() => void) | null = null;
    if (hasCloudAuth && auth.currentUser && myUid && !isSys && isStaffNow) {
      try {
        const colRef = collection(db, 'chat_join_requests');
        const q =
          activeChat.ownerId === myUid
            ? query(colRef, where('chatOwnerId', '==', myUid), limit(50))
            : query(colRef, where('adminIds', 'array-contains', myUid), limit(50));
        unsubLive = onSnapshot(
          q,
          snap => {
            const list: Array<ChatJoinRequest & { createdAtMs?: number }> = [];
            snap.forEach(d => {
              const data = d.data() as ChatJoinRequest;
              if (data.chatId === activeChat.chatId) {
                const tsSec = (data.createdAt as any)?.seconds;
                list.push({
                  ...data,
                  createdAtMs: typeof tsSec === 'number' ? tsSec * 1000 : Date.now(),
                });
              }
            });
            setPendingJoinRequests(prev => {
              const prevPending = prev.filter(r => r.chatId === activeChat.chatId && r.status === 'pending');
              const combinedMap = new Map<string, ChatJoinRequest & { createdAtMs?: number }>();
              prevPending.forEach(r => combinedMap.set(r.requestId, r));
              list.forEach(r => combinedMap.set(r.requestId, r));
              return mergePendingJoinRequestsWithLocal(
                activeChat.chatId,
                Array.from(combinedMap.values())
              );
            });
          },
          () => {
            // Fallback silently to periodic refresh if rules/network disallow snapshot
          }
        );
      } catch {
        // ignore snapshot init errors
      }
    }

    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail?.chatId || detail.chatId === activeChat.chatId) {
        void refreshPendingJoinRequests();
      }
    };
    window.addEventListener('mender:join-requests-updated', onUpdated);
    const interval = window.setInterval(() => {
      void refreshPendingJoinRequests();
    }, 20000);
    return () => {
      unsubLive?.();
      window.removeEventListener('mender:join-requests-updated', onUpdated);
      window.clearInterval(interval);
    };
  }, [
    activeChat?.chatId,
    activeChat?.type,
    activeChat?.ownerId,
    activeChat?.peerUserId,
    activeChatMembers,
    profile?.uid,
    hasCloudAuth,
    refreshPendingJoinRequests,
  ]);

  useEffect(() => {
    if (activeChat?.pinnedMessageId !== undefined) {
      setPinnedMessageId(activeChat.pinnedMessageId || null);
    }
  }, [activeChat?.chatId, activeChat?.pinnedMessageId]);

  const interactiveMessagesCount = useMemo(
    () => messages.filter(m => Boolean(m.giftId || m.giveawayId)).length,
    [messages]
  );

  const refreshMenderPlusInteractive = useCallback(async () => {
    if (!activeChat?.chatId || !profile?.uid) return;
    try {
      const headers = await getSyncAuthHeader();
      if (!headers.Authorization) return;
      if (activeChat.type === 'direct') {
        const res = await fetch(
          resolveApiUrl(`/api/mender-plus/gifts/list?chatId=${encodeURIComponent(activeChat.chatId)}`),
          { headers }
        );
        if (res.ok) {
          const data = (await res.json()) as { gifts?: MenderPlusGift[] };
          const nextMap: Record<string, MenderPlusGift> = {};
          for (const g of data.gifts || []) {
            nextMap[g.giftId] = g;
          }
          setGiftsMap(nextMap);
        }
      } else {
        const res = await fetch(
          resolveApiUrl(`/api/mender-plus/giveaways/list?chatId=${encodeURIComponent(activeChat.chatId)}`),
          { headers }
        );
        if (res.ok) {
          const data = (await res.json()) as { giveaways?: MenderPlusGiveaway[] };
          const nextMap: Record<string, MenderPlusGiveaway> = {};
          for (const g of data.giveaways || []) {
            nextMap[g.giveawayId] = g;
          }
          setGiveawaysMap(nextMap);
        }
      }
    } catch {
      // ignore transient network errors
    }
  }, [activeChat?.chatId, activeChat?.type, profile?.uid, getSyncAuthHeader]);

  useEffect(() => {
    setGiftsMap({});
    setGiveawaysMap({});
    if (activeChat?.chatId) {
      void refreshMenderPlusInteractive();
    }
  }, [activeChat?.chatId, interactiveMessagesCount, refreshMenderPlusInteractive]);

  useEffect(() => {
    if (!showHeaderMenu) {
      setHeaderMenuError('');
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !headerMenuBusy) {
        setShowHeaderMenu(false);
      }
    };
    const handleResize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setHeaderMenuAnchor(prev => ({
        left: Math.max(12, Math.min(prev.left, vw - 292)),
        top: Math.max(12, Math.min(prev.top, vh - 392)),
        isDesktop: vw >= 640,
      }));
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [showHeaderMenu, headerMenuBusy]);

  useEffect(() => {
    if (!activeChat?.chatId) return;
    const handleEscapeChat = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (lightboxImageUrl) {
        e.preventDefault();
        setLightboxImageUrl(null);
        return;
      }
      if (contextMenu) {
        e.preventDefault();
        setContextMenu(null);
        return;
      }
      if (showEmojiPicker) {
        e.preventDefault();
        setShowEmojiPicker(false);
        return;
      }
      if (showAttachmentsMenu) {
        e.preventDefault();
        setShowAttachmentsMenu(false);
        return;
      }
      if (showStickerStudio) {
        e.preventDefault();
        setShowStickerStudio(false);
        return;
      }
      if (showWallpaperModal) {
        e.preventDefault();
        setShowWallpaperModal(false);
        return;
      }
      if (showInfoDrawer) {
        e.preventDefault();
        setShowInfoDrawer(false);
        return;
      }
      if (showLeaveModal) {
        e.preventDefault();
        setShowLeaveModal(false);
        return;
      }
      if (leaveTransferModalChat) {
        e.preventDefault();
        setLeaveTransferModalChat(null);
        return;
      }
      if (showReportModal) {
        e.preventDefault();
        setShowReportModal(false);
        return;
      }
      if (showJoinRequestsModal) {
        e.preventDefault();
        setShowJoinRequestsModal(false);
        return;
      }
      if (forwardingMessage) {
        e.preventDefault();
        setForwardingMessage(null);
        return;
      }
      if (newModalType) {
        e.preventDefault();
        setNewModalType(null);
        return;
      }
      if (showHeaderMenu) {
        if (!headerMenuBusy) {
          e.preventDefault();
          setShowHeaderMenu(false);
        }
        return;
      }
      if (viewedUserProfile) {
        e.preventDefault();
        closeUserProfile();
        return;
      }
      if (isSearchingChat) {
        e.preventDefault();
        setIsSearchingChat(false);
        setChatSearchQuery('');
        return;
      }
      if (editingMessage) {
        e.preventDefault();
        setEditingMessage(null);
        setInputText('');
        return;
      }
      if (replyingToMessage) {
        e.preventDefault();
        setReplyingToMessage(null);
        return;
      }
      e.preventDefault();
      setActiveChatId(null);
    };
    window.addEventListener('keydown', handleEscapeChat);
    return () => window.removeEventListener('keydown', handleEscapeChat);
  }, [
    activeChat?.chatId,
    lightboxImageUrl,
    contextMenu,
    showEmojiPicker,
    showAttachmentsMenu,
    showStickerStudio,
    showWallpaperModal,
    showInfoDrawer,
    showLeaveModal,
    leaveTransferModalChat,
    showReportModal,
    showJoinRequestsModal,
    forwardingMessage,
    newModalType,
    showHeaderMenu,
    headerMenuBusy,
    viewedUserProfile,
    closeUserProfile,
    isSearchingChat,
    editingMessage,
    replyingToMessage,
    setActiveChatId,
  ]);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      if (lastTypingSentAtRef.current > 0 && lastTypingChatIdRef.current) {
        setChatTypingRef.current(lastTypingChatIdRef.current, false);
        lastTypingSentAtRef.current = 0;
        lastTypingChatIdRef.current = null;
      }
      recordingStreamRef.current?.getTracks().forEach(t => t.stop());
      audioPlayerRef.current?.pause();
    };
  }, []);

  const jumpToMessage = (messageId: string) => {
    const el = document.getElementById(`msg-item-${messageId}`);
    const container = messagesScrollRef.current;
    if (!el) return;
    if (container) {
      const elRect = el.getBoundingClientRect();
      const cRect = container.getBoundingClientRect();
      const targetTop =
        container.scrollTop + (elRect.top - cRect.top) - container.clientHeight / 2 + elRect.height / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setHighlightedMessageId(messageId);
    window.setTimeout(() => {
      setHighlightedMessageId(prev => (prev === messageId ? null : prev));
    }, 1600);
  };

  useEffect(() => {
    if (searchMatches.length > 0) {
      const clampedIndex = Math.min(chatSearchIndex, searchMatches.length - 1);
      if (clampedIndex !== chatSearchIndex) {
        setChatSearchIndex(clampedIndex);
      }
      const target = searchMatches[searchMatches.length - 1 - clampedIndex];
      if (target) {
        jumpToMessage(target.messageId);
      }
    }
  }, [chatSearchIndex, searchMatches.length]);

  const handleMessagesScroll = () => {
    const container = messagesScrollRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 140;
    setShowScrollBottom(distanceFromBottom > 220);
  };

  const quickContacts = useMemo(() => {
    const seen = new Set<string>();
    if (profile?.username) seen.add(profile.username.toLowerCase());
    return usersDirectory
      .filter(u => {
        if (u.uid === profile?.uid || isUserBlocked(u.uid)) return false;
        const uname = (u.username || '').toLowerCase();
        if (uname && seen.has(uname)) return false;
        if (uname) seen.add(uname);
        return true;
      })
      .slice(0, 6);
  }, [usersDirectory, profile?.uid, profile?.username, isUserBlocked]);

  if (!activeChat && activeClientDialog) {
    return <ClientDialogWindow />;
  }

  if (!activeChat) {
    const globalWpConfig = getEffectiveWallpaper('global');
    const globalBuiltin = MENDER_WALLPAPERS.find(w => w.id === globalWpConfig?.wallpaperId);
    const isGlobalSolidColor = globalWpConfig?.sourceType === 'color';
    const globalBgColor = isGlobalSolidColor
      ? globalWpConfig?.backgroundColor || '#EDEEF0'
      : '#EDEEF0';
    const globalBgUrl = !globalWpConfig
      ? ''
      : isGlobalSolidColor
      ? ''
      : globalWpConfig.sourceType === 'custom' && globalWpConfig.imageUrl
      ? globalWpConfig.imageUrl
      : globalBuiltin?.svgDataUrl || '';
    const globalDimming = globalWpConfig ? globalWpConfig.dimming : 0;
    const globalBrightness = globalWpConfig ? globalWpConfig.brightness : 100;
    const globalBlur = globalWpConfig ? globalWpConfig.blur : 0;
    const globalScale = globalWpConfig ? globalWpConfig.scale : 100;
    const globalPosX = globalWpConfig ? globalWpConfig.posX : 0;
    const globalPosY = globalWpConfig ? globalWpConfig.posY : 0;

    return (
      <div
        className="flex-1 flex flex-col items-center justify-center text-[#19191A] p-6 select-none relative overflow-hidden transition-colors duration-300"
        style={{ backgroundColor: isGlobalSolidColor ? globalBgColor : '#EDEEF0' }}
      >
        {!isGlobalSolidColor && globalBgUrl && (
          <div
            className="absolute inset-0 bg-cover bg-center pointer-events-none transition-all duration-300"
            style={{
              backgroundImage: `url("${globalBgUrl}")`,
              filter: `brightness(${globalBrightness}%) blur(${globalBlur}px)`,
              transform: `scale(${Math.max(globalScale / 100, 1 + globalBlur * 0.012)}) translate(${globalPosX}%, ${globalPosY}%)`,
            }}
          />
        )}
        {globalWpConfig && (
          <div
            className="absolute inset-0 pointer-events-none transition-opacity duration-300"
            style={{ backgroundColor: `rgba(237, 238, 240, ${globalDimming / 100})` }}
          />
        )}

        <div className="relative z-10 w-full max-w-md bg-white/95 backdrop-blur-md border border-[#ECEFF4] rounded-3xl p-6 shadow-sm space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
              <MessageSquarePlus className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#18191C]">
                Выберите диалог слева
              </h3>
              <p className="text-xs text-[#717B8C] mt-1 leading-relaxed">
                Отправляйте сообщения, фото, видеокружочки, голосовые или начните видеозвонок.
              </p>
            </div>
          </div>

          {quickContacts.length > 0 && (
            <div className="pt-3 border-t border-[#ECEFF4]">
              <div className="text-[11px] font-semibold text-[#717B8C] mb-2">
                Быстро написать контакту
              </div>
              <div className="grid grid-cols-2 gap-2">
                {quickContacts.slice(0, 4).map(person => (
                  <button
                    key={person.uid}
                    type="button"
                    onClick={() => {
                      setRecordingError(null);
                      void startDirectChatWithUser(person).catch((err: any) => {
                        setRecordingError(err?.message || 'Не удалось открыть чат с пользователем.');
                      });
                    }}
                    className="flex items-center gap-2.5 p-2 rounded-2xl bg-[#F7F9FC] hover:bg-[#EBF3FF]/70 text-left transition-colors cursor-pointer"
                  >
                    <Avatar
                      src={person.avatarUrl}
                      name={person.displayName}
                      className="w-8 h-8 rounded-full shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#18191C] truncate">
                        {person.displayName}
                      </div>
                      <div className="text-[10px] text-[#717B8C] truncate">
                        @{person.username}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => setNewModalType('direct')}
              className="v7-btn text-xs justify-center"
            >
              <MessageSquarePlus className="w-4 h-4 shrink-0" />
              <span>Новый чат</span>
            </button>
            <button
              type="button"
              onClick={() => setShowWallpaperModal(true)}
              className="v7-btn-secondary text-xs justify-center"
            >
              <Sparkles className="w-4 h-4 text-[#0077FF] shrink-0" />
              <span>Фоны чатов</span>
            </button>
          </div>
        </div>

        {newModalType && (
          <CreateGroupModal
            defaultType={newModalType}
            onClose={() => setNewModalType(null)}
          />
        )}
        {showWallpaperModal && <WallpaperStudioModal onClose={() => setShowWallpaperModal(false)} />}
      </div>
    );
  }

  const myMemberRecord = activeChatMembers.find(m => m.userId === profile?.uid);
  const effectiveMyRole = myMemberRecord?.role || activeChat.myRole;
  const isOwnerOrAdmin =
    effectiveMyRole === 'owner' ||
    effectiveMyRole === 'admin' ||
    activeChat.ownerId === profile?.uid;
  const isModerator = effectiveMyRole === 'moderator';
  const canManageMembers = isOwnerOrAdmin || isModerator;
  const canPostInChannel = activeChat.type !== 'channel' || isOwnerOrAdmin;
  const isMember =
    Boolean(myMemberRecord) ||
    Boolean(activeChat.myRole) ||
    activeChat.ownerId === profile?.uid ||
    activeChat.peerUserId === profile?.uid;

  const otherPeerId =
    activeChat.ownerId === profile?.uid ? activeChat.peerUserId : activeChat.ownerId;
  const otherUser =
    activeChat.type === 'direct'
      ? usersDirectory.find(u => u.uid === otherPeerId)
      : undefined;
  const blockedOtherUser = otherUser ? isUserBlocked(otherUser.uid) : false;

  const memberIdsSet = new Set(activeChatMembers.map(m => m.userId));
  const candidateUsersToAdd = usersDirectory.filter(
    u => u.uid !== profile?.uid && !memberIdsSet.has(u.uid) && !isUserBlocked(u.uid)
  );

  const effectiveWallpaper = getEffectiveWallpaper(activeChat.chatId);
  const builtinPreset =
    effectiveWallpaper?.sourceType === 'builtin'
      ? MENDER_WALLPAPERS.find(w => w.id === effectiveWallpaper.wallpaperId) || MENDER_WALLPAPERS[0]
      : MENDER_WALLPAPERS[0];

  const openMessageContextMenu = (clientX: number, clientY: number, msg: Message) => {
    const menuWidth = 248;
    const menuHeight = 350;
    const clampedX = Math.max(12, Math.min(clientX, window.innerWidth - menuWidth - 12));
    const clampedY = Math.max(12, Math.min(clientY, window.innerHeight - menuHeight - 12));
    setContextMenu({ msg, x: clampedX, y: clampedY });
  };

  const handleMessageContextMenu = (e: React.MouseEvent, msg: Message) => {
    e.preventDefault();
    e.stopPropagation();
    openMessageContextMenu(e.clientX, e.clientY, msg);
  };

  const handleMessageTouchStart = (e: React.TouchEvent, msg: Message) => {
    const touch = e.touches[0];
    if (!touch) return;
    const x = touch.clientX;
    const y = touch.clientY;
    touchStartPosRef.current = { x, y };
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      try {
        navigator.vibrate?.(15);
      } catch {
        // ignore vibration unsupported
      }
      openMessageContextMenu(x, y, msg);
    }, 450);
  };

  const handleMessageTouchMove = (e: React.TouchEvent) => {
    if (!touchStartPosRef.current || !longPressTimerRef.current) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - touchStartPosRef.current.x);
    const dy = Math.abs(touch.clientY - touchStartPosRef.current.y);
    if (dx > 10 || dy > 10) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleMessageTouchEnd = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handlePinMessage = async (msg: Message) => {
    if (activeChat.type !== 'direct' && !isOwnerOrAdmin && !isModerator) {
      setRecordingError('Закреплять сообщения могут только администраторы и модераторы.');
      return;
    }
    const prevPinnedId = pinnedMessageId;
    const nextId = pinnedMessageId === msg.messageId ? null : msg.messageId;
    setPinnedMessageId(nextId);
    const storageKey = `mender_pinned_msg_${activeChat.chatId}`;
    try {
      if (nextId) localStorage.setItem(storageKey, nextId);
      else localStorage.removeItem(storageKey);
    } catch {
      // ignore storage failure
    }
    try {
      await pinChatMessage(activeChat.chatId, nextId);
    } catch (err: any) {
      setPinnedMessageId(prevPinnedId);
      try {
        if (prevPinnedId) localStorage.setItem(storageKey, prevPinnedId);
        else localStorage.removeItem(storageKey);
      } catch {
        // ignore storage failure
      }
      setRecordingError(
        formatFirestoreErrorForUser(err, 'Не удалось обновить закреплённое сообщение.')
      );
    }
  };

  const stopTypingNow = () => {
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (lastTypingSentAtRef.current > 0 && lastTypingChatIdRef.current) {
      const targetId = lastTypingChatIdRef.current;
      lastTypingSentAtRef.current = 0;
      lastTypingChatIdRef.current = null;
      setChatTyping(targetId, false);
    }
  };

  const notifyTypingActivity = (hasText: boolean) => {
    if (!activeChat || isSystemChat || blockedOtherUser || !canPostInChannel) return;
    const chatId = activeChat.chatId;
    if (!hasText) {
      stopTypingNow();
      return;
    }
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
    }
    typingStopTimerRef.current = window.setTimeout(() => {
      typingStopTimerRef.current = null;
      lastTypingSentAtRef.current = 0;
      lastTypingChatIdRef.current = null;
      setChatTyping(chatId, false);
    }, 3000);

    const now = Date.now();
    if (now - lastTypingSentAtRef.current > 2400 || lastTypingChatIdRef.current !== chatId) {
      lastTypingSentAtRef.current = now;
      lastTypingChatIdRef.current = chatId;
      setChatTyping(chatId, true);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!inputText.trim() && pendingMediaFiles.length === 0) || blockedOtherUser || uploadingMedia) {
      return;
    }
    stopTypingNow();
    setRecordingError(null);
    const text = inputText.trim();
    const mediaToUpload = [...pendingMediaFiles];
    setInputText('');
    setPendingMediaFiles([]);
    setShowEmojiPicker(false);

    if (editingMessage) {
      const targetMsg = editingMessage;
      setEditingMessage(null);
      try {
        await editMessage(targetMsg.messageId, text);
      } catch (err: any) {
        setInputText(text);
        setEditingMessage(targetMsg);
        setRecordingError(formatFirestoreErrorForUser(err, 'Не удалось изменить сообщение.'));
      }
      return;
    }

    const replyTarget = replyingToMessage;
    setReplyingToMessage(null);
    if (mediaToUpload.length > 0) {
      setUploadingMedia(true);
    }

    try {
      await sendMessage({
        content: text,
        type:
          mediaToUpload.length > 0
            ? mediaToUpload.some(m => m.type === 'image')
              ? 'image'
              : 'video'
            : 'text',
        mediaItems: mediaToUpload.map(m => ({ file: m.file, type: m.type })),
        replyTo: replyTarget
          ? {
              messageId: replyTarget.messageId,
              senderName: replyTarget.senderName,
              content: getMessageReplyPreviewText(replyTarget),
            }
          : null,
      });
      clearChatDraft(profile?.uid, activeChat.chatId);
      mediaToUpload.forEach(item => {
        try {
          URL.revokeObjectURL(item.previewUrl);
        } catch {
          // ignore
        }
      });
    } catch (err: any) {
      if (text) setInputText(text);
      if (mediaToUpload.length > 0) setPendingMediaFiles(mediaToUpload);
      if (replyTarget) setReplyingToMessage(replyTarget);
      setRecordingError(
        formatFirestoreErrorForUser(
          err,
          'Не удалось отправить сообщение. Проверьте подключение и повторите попытку.'
        )
      );
    } finally {
      if (mediaToUpload.length > 0) {
        setUploadingMedia(false);
      }
    }
  };

  const handleSendSticker = async (sticker: {
    imageUrl: string;
    name: string;
    emojiTag?: string;
  }) => {
    if (blockedOtherUser || !canPostInChannel) return;
    setShowEmojiPicker(false);
    setRecordingError(null);
    const replyTarget = replyingToMessage;
    setReplyingToMessage(null);
    const label = `${sticker.emojiTag ? `${sticker.emojiTag} ` : ''}${sticker.name}`.trim() || 'Стикер';
    try {
      await sendMessage({
        content: label,
        type: 'sticker',
        mediaUrl: sticker.imageUrl,
        replyTo: replyTarget
          ? {
              messageId: replyTarget.messageId,
              senderName: replyTarget.senderName,
              content: getMessageReplyPreviewText(replyTarget),
            }
          : null,
      });
    } catch (err: any) {
      if (replyTarget) setReplyingToMessage(replyTarget);
      setRecordingError(formatFirestoreErrorForUser(err, 'Не удалось отправить стикер.'));
    }
  };

  const handleSendGif = async (gif: { url: string; name: string; file?: File }) => {
    if (blockedOtherUser || !canPostInChannel) return;
    setShowEmojiPicker(false);
    setRecordingError(null);
    const replyTarget = replyingToMessage;
    setReplyingToMessage(null);
    const cleanName = gif.name?.trim() || 'animation.gif';
    try {
      await sendMessage({
        content: '',
        type: 'image',
        mediaBlobOrFile: gif.file || null,
        mediaUrl: gif.file ? undefined : gif.url,
        mediaName: cleanName.toLowerCase().endsWith('.gif') ? cleanName : `${cleanName}.gif`,
        mediaSize: gif.file?.size,
        replyTo: replyTarget
          ? {
              messageId: replyTarget.messageId,
              senderName: replyTarget.senderName,
              content: getMessageReplyPreviewText(replyTarget),
            }
          : null,
      });
    } catch (err: any) {
      if (replyTarget) setReplyingToMessage(replyTarget);
      setRecordingError(formatFirestoreErrorForUser(err, 'Не удалось отправить GIF.'));
    }
  };

  const getMessageReplyPreviewText = (msg: Message): string => {
    const trimmed = (msg.content || '').trim();
    if (trimmed) return trimmed;
    if (msg.type === 'voice') return 'Голосовое сообщение';
    if (msg.type === 'video_circle') return 'Видеокружочек';
    if (msg.type === 'sticker') return 'Стикер';
    if (msg.type === 'video') return 'Видеозапись';
    if (msg.type === 'file') return msg.mediaName || 'Документ';
    if (msg.type === 'image') return 'Фотография';
    return 'Сообщение';
  };

  const handleStartEditMessage = (msg: Message) => {
    if (msg.senderId !== profile?.uid) return;
    setReplyingToMessage(null);
    setEditingMessage(msg);
    setInputText(msg.content);
    setTimeout(() => textInputRef.current?.focus(), 50);
  };

  const handleStartReplyMessage = (msg: Message) => {
    setEditingMessage(null);
    setReplyingToMessage(msg);
    setTimeout(() => textInputRef.current?.focus(), 50);
  };

  const formatFileSize = (bytes?: number): string => {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  };

  const stageFilesSelection = (filesList: FileList | File[]) => {
    if (!filesList || filesList.length === 0 || blockedOtherUser || !canPostInChannel) return;
    const newItems: { id: string; file: File; type: 'image' | 'video'; previewUrl: string }[] = [];
    const existingCount = pendingMediaFiles.length;
    const maxAllowed = 10 - existingCount;
    if (maxAllowed <= 0) return;

    const filesArr = Array.from(filesList).slice(0, maxAllowed);
    for (const f of filesArr) {
      const isVideo = f.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|ogg|m4v)$/i.test(f.name);
      const isImage = f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic|svg)$/i.test(f.name);
      if (isVideo || isImage) {
        const id = `pm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const previewUrl = URL.createObjectURL(f);
        newItems.push({
          id,
          file: f,
          type: isVideo ? 'video' : 'image',
          previewUrl,
        });
      }
    }

    if (newItems.length > 0) {
      setPendingMediaFiles(prev => [...prev, ...newItems].slice(0, 10));
    }
    setShowAttachmentsMenu(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      stageFilesSelection(e.target.files);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDocFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || uploadingMedia || blockedOtherUser || !canPostInChannel) return;
    setUploadingMedia(true);
    setShowAttachmentsMenu(false);
    const replyTarget = replyingToMessage;
    setReplyingToMessage(null);
    try {
      await sendMessage({
        content: file.name || 'Документ',
        type: 'file',
        mediaBlobOrFile: file,
        mediaName: file.name || 'document',
        mediaSize: file.size || 0,
        replyTo: replyTarget
          ? {
              messageId: replyTarget.messageId,
              senderName: replyTarget.senderName,
              content: getMessageReplyPreviewText(replyTarget),
            }
          : null,
      });
    } catch (err: any) {
      if (replyTarget) setReplyingToMessage(replyTarget);
      setRecordingError(formatFirestoreErrorForUser(err, 'Не удалось отправить файл.'));
    } finally {
      setUploadingMedia(false);
    }
    if (docInputRef.current) docInputRef.current.value = '';
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const filesToStage: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) filesToStage.push(file);
      }
    }
    if (filesToStage.length > 0) {
      e.preventDefault();
      stageFilesSelection(filesToStage);
    }
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      stageFilesSelection(files);
    }
  };

  const startVoiceRecording = async () => {
    setRecordingError(null);
    setShowAttachmentsMenu(false);
    setShowEmojiPicker(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = event => {
        if (event.data.size > 0) recordedChunksRef.current.push(event.data);
      };

      recorder.start();
      setIsRecordingVoice(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(prev => prev + 1);
      }, 1000);
    } catch {
      setRecordingError('Доступ к микрофону отклонён браузером или устройство не найдено.');
    }
  };

  const startVideoCircleRecording = async () => {
    setRecordingError(null);
    setShowAttachmentsMenu(false);
    setShowEmojiPicker(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 480, height: 480, facingMode: 'user' },
        audio: true,
      });
      recordingStreamRef.current = stream;
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = event => {
        if (event.data.size > 0) recordedChunksRef.current.push(event.data);
      };

      recorder.start();
      setIsRecordingVideoCircle(true);
      setRecordingSeconds(0);
      setTimeout(() => {
        if (liveVideoPreviewRef.current) {
          liveVideoPreviewRef.current.srcObject = stream;
        }
      }, 50);

      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(prev => prev + 1);
      }, 1000);
    } catch {
      setRecordingError('Доступ к камере/микрофону отклонён браузером.');
    }
  };

  const stopAndSendRecording = async (cancel = false) => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    const recorder = mediaRecorderRef.current;
    const isVideo = isRecordingVideoCircle;
    const duration = Math.max(1, recordingSeconds);

    setIsRecordingVoice(false);
    setIsRecordingVideoCircle(false);
    setRecordingSeconds(0);

    if (!recorder) return;

    await new Promise<void>(resolve => {
      recorder.onstop = () => resolve();
      if (recorder.state !== 'inactive') recorder.stop();
      else resolve();
    });

    recordingStreamRef.current?.getTracks().forEach(t => t.stop());
    recordingStreamRef.current = null;

    if (cancel || recordedChunksRef.current.length === 0) return;

    setUploadingMedia(true);
    setRecordingError(null);
    const replyTarget = replyingToMessage;
    setReplyingToMessage(null);
    try {
      const mimeType = recorder.mimeType || (isVideo ? 'video/webm' : 'audio/webm');
      const blob = new Blob(recordedChunksRef.current, { type: mimeType });
      await sendMessage({
        content: isVideo ? 'Видеокружочек' : 'Голосовое сообщение',
        type: isVideo ? 'video_circle' : 'voice',
        mediaBlobOrFile: blob,
        duration,
        replyTo: replyTarget
          ? {
              messageId: replyTarget.messageId,
              senderName: replyTarget.senderName,
              content: getMessageReplyPreviewText(replyTarget),
            }
          : null,
      });
    } catch (err: any) {
      if (replyTarget) setReplyingToMessage(replyTarget);
      setRecordingError(
        formatFirestoreErrorForUser(
          err,
          isVideo
            ? 'Не удалось отправить видеокружочек. Проверьте подключение.'
            : 'Не удалось отправить голосовое сообщение. Проверьте подключение.'
        )
      );
    } finally {
      setUploadingMedia(false);
    }
  };

  const togglePlayVoice = async (msgId: string, mediaUrl?: string) => {
    if (!mediaUrl) return;
    if (playingVoiceId === msgId) {
      audioPlayerRef.current?.pause();
      setPlayingVoiceId(null);
      return;
    }
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
    }
    const resolved = await resolvePlayableMediaUrl(mediaUrl, msgId);
    if (!resolved) return;
    const audio = new Audio(resolved);
    audioPlayerRef.current = audio;
    audio.onended = () => setPlayingVoiceId(null);
    audio.play().catch(() => setPlayingVoiceId(null));
    setPlayingVoiceId(msgId);
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportReason.trim()) return;
    await submitReport(
      otherUser ? otherUser.uid : activeChat.chatId,
      otherUser ? 'user' : 'chat',
      reportReason.trim()
    );
    setReportSubmitted(true);
    setTimeout(() => {
      setShowReportModal(false);
      setReportSubmitted(false);
      setReportReason('');
    }, 1500);
  };

  const formatTime = (ts?: any, idWithTimestamp?: string) => {
    const ms = getMessageDateMs(ts, idWithTimestamp);
    if (!ms) return '';
    try {
      const date = new Date(ms);
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const renderHighlightedText = (text: string) => {
    const q = isSearchingChat ? chatSearchQuery.trim() : '';
    return renderRichText(text, {
      highlightQuery: q,
      onMentionClick: username => {
        const lower = username.toLowerCase();
        const found = usersDirectory.find(
          u => u.username.toLowerCase() === lower || u.uid === username
        );
        if (found) {
          openUserProfile(found);
        }
      },
      onPostLinkClick: (postId, commentId) => {
        setActiveTab('feed');
        window.dispatchEvent(
          new CustomEvent('mender:open-post-link', { detail: { postId, commentId } })
        );
      },
    });
  };

  const wpImageUrl =
    effectiveWallpaper?.sourceType === 'custom'
      ? effectiveWallpaper.imageUrl
      : effectiveWallpaper?.sourceType === 'builtin'
      ? effectiveWallpaper.imageUrl || builtinPreset.svgDataUrl
      : '';

  const isSystemSecurityChat =
    activeChat.peerUserId === 'mender_security_bot' ||
    activeChat.chatId.startsWith('chat_system_security_');
  const isSystemChannelsChat =
    activeChat.peerUserId === 'mender_channels_bot' ||
    activeChat.chatId.startsWith('chat_system_channels_');
  const isSystemChat = isSystemSecurityChat || isSystemChannelsChat;

  const activeChatTypingUsers = (typingUsersByChat[activeChat.chatId] || []).filter(
    t => !isUserBlocked(t.userId)
  );

  return (
    <div
      onDragOver={e => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={e => {
        if (e.currentTarget === e.target) setIsDragOver(false);
      }}
      onDrop={handleDropFile}
      onClick={() => {
        if (showEmojiPicker) setShowEmojiPicker(false);
        if (showAttachmentsMenu) setShowAttachmentsMenu(false);
      }}
      className="flex-1 min-w-0 min-h-0 bg-[#F4F6FA] flex flex-col h-full relative select-none overflow-hidden"
    >
      {/* Dynamic Mender Wallpaper Layer */}
      <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden">
        {!effectiveWallpaper ? null : effectiveWallpaper.sourceType === 'color' ? (
          <div
            className="w-full h-full transition-all duration-300"
            style={{
              backgroundColor: effectiveWallpaper.backgroundColor,
              filter: `brightness(${effectiveWallpaper.brightness}%)`,
            }}
          />
        ) : (
          <div
            className="w-full h-full bg-no-repeat bg-cover bg-center transition-all duration-300"
            style={{
              backgroundImage: `url("${wpImageUrl}")`,
              backgroundColor: effectiveWallpaper.backgroundColor || '#F4F6FA',
              filter: `brightness(${effectiveWallpaper.brightness}%) blur(${effectiveWallpaper.blur}px)`,
              transform: `translate(${effectiveWallpaper.posX}px, ${effectiveWallpaper.posY}px) scale(${
                effectiveWallpaper.scale / 100
              })`,
            }}
          />
        )}

        {effectiveWallpaper && (
          <div
            className="absolute inset-0 bg-[#000000] transition-opacity duration-300"
            style={{ opacity: (effectiveWallpaper.dimming || 0) / 100 }}
          />
        )}
      </div>

      {/* Drag & Drop Media Overlay */}
      {isDragOver && (
        <div className="absolute inset-0 z-40 bg-[#0077FF]/12 backdrop-blur-xs border-2 border-dashed border-[#0077FF] m-3 rounded-3xl flex flex-col items-center justify-center pointer-events-none">
          <div className="bg-white/95 border border-[#ECEFF4] rounded-2xl px-6 py-4 shadow-lg flex items-center gap-3">
            <Upload className="w-5 h-5 text-[#0077FF]" />
            <span className="text-sm font-semibold text-[#18191C]">
              Отпустите фото, видео или документ для отправки в чат
            </span>
          </div>
        </div>
      )}

      {/* Top Chat Header */}
      <div className="relative z-30 h-14 bg-white/90 backdrop-blur-md border-b border-[#ECEFF4] px-2 md:px-5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setActiveChatId(null)}
            className="min-h-[44px] min-w-[44px] p-1.5 rounded-xl bg-transparent hover:bg-[#F3F5F8] text-[#2C3138] cursor-pointer shrink-0 flex items-center justify-center md:hidden transition-colors"
            title="Назад к списку чатов"
            aria-label="Назад к списку чатов"
          >
            <ArrowLeft className="w-5 h-5 text-[#0077FF]" />
          </button>

          {isSystemChannelsChat ? (
            <div
              onClick={() => setShowInfoDrawer(true)}
              className="w-9 h-9 rounded-full bg-[#0077FF] text-white flex items-center justify-center shrink-0 cursor-pointer select-none"
              aria-label={activeChat.name}
            >
              <Crown className="w-4.5 h-4.5" />
            </div>
          ) : (
            <Avatar
              src={activeChat.avatarUrl}
              name={activeChat.name}
              isSystemSecurity={isSystemSecurityChat}
              onClick={() => {
                if (activeChat.type === 'direct' && otherUser) {
                  openUserProfile(otherUser);
                } else {
                  setShowInfoDrawer(true);
                }
              }}
              className="w-9 h-9 rounded-full cursor-pointer shrink-0"
            />
          )}

          <div
            onClick={() => {
              if (activeChat.type === 'direct' && otherUser) {
                openUserProfile(otherUser);
              } else {
                setShowInfoDrawer(true);
              }
            }}
            className="cursor-pointer min-w-0 group"
          >
            <h3 className="text-sm font-bold text-[#18191C] group-hover:text-[#0077FF] flex items-center gap-1.5 truncate transition-colors">
              <span className="truncate">{activeChat.name}</span>
              {!isSystemChat && activeChat.type === 'direct' && otherUser && (
                <MenderPlusBadge user={otherUser} size="xs" />
              )}
              {isSystemChat && <CheckCircle2 className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />}
              {activeChat.isPinned && <Pin className="w-3 h-3 text-[#0077FF] shrink-0" />}
            </h3>
            <div className="text-[11px] text-[#717B8C] truncate">
              {activeChatTypingUsers.length > 0 ? (
                <TypingIndicatorText
                  typingUsers={activeChatTypingUsers}
                  isDirect={activeChat.type === 'direct'}
                  showPrefix={activeChat.type !== 'direct'}
                  className="text-[#0077FF] font-medium"
                />
              ) : isSystemSecurityChat ? (
                'Официальные оповещения безопасности'
              ) : isSystemChannelsChat ? (
                'Управление правами каналов и групп'
              ) : activeChat.type === 'group' ? (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setDrawerInitialModal('members');
                    setShowInfoDrawer(true);
                  }}
                  className="tabular-nums hover:text-[#0077FF] transition-colors cursor-pointer text-left"
                >
                  Беседа · {Math.max(activeChat.membersCount || 1, activeChatMembers.length)} участников
                </button>
              ) : activeChat.type === 'channel' ? (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setDrawerInitialModal('members');
                    setShowInfoDrawer(true);
                  }}
                  className="tabular-nums hover:text-[#0077FF] transition-colors cursor-pointer text-left"
                >
                  Канал · {Math.max(activeChat.membersCount || 1, activeChatMembers.length)} подписчиков
                </button>
              ) : otherUser?.privacyLastSeen === 'nobody' ? (
                'статус скрыт'
              ) : otherUser?.status === 'online' ? (
                <span className="text-[#4BB34B] font-medium">в сети</span>
              ) : (
                'был(а) недавно'
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = !isSearchingChat;
              setIsSearchingChat(next);
              if (next) {
                setTimeout(() => searchInputRef.current?.focus(), 40);
              } else {
                setChatSearchQuery('');
                setChatSearchIndex(0);
              }
            }}
            className={`min-h-[40px] min-w-[40px] md:min-h-[38px] md:min-w-[38px] p-2 rounded-xl transition-colors cursor-pointer flex items-center justify-center ${
              isSearchingChat
                ? 'bg-[#EBF3FF] text-[#0077FF]'
                : 'bg-transparent hover:bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
            }`}
            title="Поиск по сообщениям в чате"
            aria-label="Поиск по сообщениям в чате"
          >
            <Search className="w-4 h-4" />
          </button>

          {!isSystemChat && (activeChat.type !== 'channel' || isOwnerOrAdmin || isModerator) && (
            <>
              <button
                type="button"
                onClick={async () => {
                  setRecordingError(null);
                  try {
                    await startCall('audio', activeChat);
                  } catch (err: any) {
                    setRecordingError(err?.message || 'Не удалось начать аудиозвонок.');
                  }
                }}
                className="min-h-[40px] min-w-[40px] md:min-h-[38px] md:min-w-[38px] p-2 rounded-xl bg-transparent hover:bg-[#F3F5F8] text-[#0077FF] transition-colors cursor-pointer flex items-center justify-center"
                title={
                  activeChat.type === 'channel'
                    ? 'Аудиозвонок / трансляция в канале'
                    : activeChat.type === 'group'
                    ? 'Групповой аудиозвонок'
                    : 'Аудиозвонок'
                }
              >
                <Phone className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  setRecordingError(null);
                  try {
                    await startCall('video', activeChat);
                  } catch (err: any) {
                    setRecordingError(err?.message || 'Не удалось начать видеозвонок.');
                  }
                }}
                className="min-h-[40px] min-w-[40px] md:min-h-[38px] md:min-w-[38px] p-2 rounded-xl bg-transparent hover:bg-[#F3F5F8] text-[#0077FF] transition-colors cursor-pointer flex items-center justify-center"
                title={
                  activeChat.type === 'channel'
                    ? 'Видеозвонок / видеоэфир в канале'
                    : activeChat.type === 'group'
                    ? 'Групповой видеозвонок'
                    : 'Видеозвонок'
                }
              >
                <Video className="w-4 h-4" />
              </button>
            </>
          )}

          {!isSystemChat && activeChat.type === 'direct' && otherUser && (
            <button
              type="button"
              onClick={() => setShowGiftModal(true)}
              className="hidden sm:flex min-h-[38px] min-w-[38px] p-2 rounded-xl bg-transparent hover:bg-amber-50 text-amber-600 transition-colors cursor-pointer items-center justify-center"
              title="Подарить Mender+"
              aria-label="Подарить Mender+"
            >
              <Gift className="w-4 h-4" />
            </button>
          )}

          {!isSystemChat && activeChat.type !== 'direct' && isOwnerOrAdmin && (
            <button
              type="button"
              onClick={() => setShowGiveawayModal(true)}
              className="hidden sm:flex min-h-[38px] min-w-[38px] p-2 rounded-xl bg-transparent hover:bg-violet-50 text-violet-600 transition-colors cursor-pointer items-center justify-center"
              title="Розыгрыш Mender+"
              aria-label="Розыгрыш Mender+"
            >
              <Trophy className="w-4 h-4" />
            </button>
          )}

          {!isSystemChat && (
            <button
              type="button"
              onClick={() => {
                setDrawerInitialModal(activeChat.type === 'direct' ? 'qr' : null);
                setShowInfoDrawer(true);
              }}
              className="min-h-[40px] min-w-[40px] md:min-h-[38px] md:min-w-[38px] p-2 rounded-xl bg-transparent hover:bg-[#F3F5F8] text-[#0077FF] transition-colors cursor-pointer flex items-center justify-center"
              title={
                activeChat.type === 'direct'
                  ? 'QR-код и ссылка для личного чата'
                  : 'QR-код, ссылка-приглашение и приватность'
              }
              aria-label="QR-код и настройки доступа"
            >
              <QrCode className="w-4 h-4" />
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                if (showHeaderMenu) {
                  setShowHeaderMenu(false);
                } else {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const vw = window.innerWidth;
                  const vh = window.innerHeight;
                  const menuW = 280;
                  const menuH = 380;
                  const left = Math.max(12, Math.min(rect.right - menuW, vw - menuW - 12));
                  const top = Math.max(12, Math.min(rect.bottom + 8, vh - menuH - 12));
                  setHeaderMenuAnchor({ left, top, isDesktop: vw >= 640 });
                  setShowHeaderMenu(true);
                }
              }}
              className={`min-h-[40px] min-w-[40px] md:min-h-[38px] md:min-w-[38px] p-2 rounded-xl transition-colors cursor-pointer flex items-center justify-center ${
                showHeaderMenu
                  ? 'bg-[#EBF3FF] text-[#0077FF]'
                  : 'bg-transparent hover:bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
              }`}
              title="Действия с чатом"
              aria-label="Действия с чатом"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {showHeaderMenu &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  className={`fixed inset-0 z-[120] ${
                    headerMenuAnchor.isDesktop
                      ? 'bg-black/10'
                      : 'bg-black/45 flex items-end justify-center'
                  }`}
                  onClick={() => {
                    if (!headerMenuBusy) {
                      setShowHeaderMenu(false);
                    }
                  }}
                >
                  <div
                    onClick={e => e.stopPropagation()}
                    style={
                      headerMenuAnchor.isDesktop
                        ? {
                            position: 'fixed',
                            left: headerMenuAnchor.left,
                            top: headerMenuAnchor.top,
                            width: 280,
                            maxHeight: 'calc(100dvh - 24px)',
                          }
                        : undefined
                    }
                    className={
                      headerMenuAnchor.isDesktop
                        ? 'bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-y-auto text-[#19191A]'
                        : 'w-full max-w-lg bg-white border-t border-x border-[#E1E3E6] rounded-t-3xl shadow-2xl max-h-[82dvh] overflow-y-auto text-[#19191A] pb-[max(1.25rem,env(safe-area-inset-bottom))]'
                    }
                  >
                  <div className="p-1.5 space-y-0.5">
                    <button
                      type="button"
                      disabled={headerMenuBusy}
                      onClick={async () => {
                        await toggleMuteChat(activeChat.chatId);
                        setShowHeaderMenu(false);
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-3 text-left text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                    >
                      {activeChat.isMuted ? (
                        <Volume2 className="w-4 h-4 text-[#0077FF] shrink-0" />
                      ) : (
                        <VolumeX className="w-4 h-4 text-[#626D7A] shrink-0" />
                      )}
                      <span>{activeChat.isMuted ? 'Включить звук' : 'Выключить звук'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={headerMenuBusy}
                      onClick={async () => {
                        await toggleArchiveChat(activeChat.chatId);
                        setShowHeaderMenu(false);
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-3 text-left text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                    >
                      {activeChat.isArchived ? (
                        <ArchiveRestore className="w-4 h-4 text-[#0077FF] shrink-0" />
                      ) : (
                        <Archive className="w-4 h-4 text-[#626D7A] shrink-0" />
                      )}
                      <span>{activeChat.isArchived ? 'Вернуть из архива' : 'В архив'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={headerMenuBusy}
                      onClick={async () => {
                        await togglePinChat(activeChat.chatId);
                        setShowHeaderMenu(false);
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-3 text-left text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                    >
                      {activeChat.isPinned ? (
                        <PinOff className="w-4 h-4 text-[#626D7A] shrink-0" />
                      ) : (
                        <Pin className="w-4 h-4 text-[#0077FF] shrink-0" />
                      )}
                      <span>{activeChat.isPinned ? 'Открепить' : 'Закрепить'}</span>
                    </button>

                    {!isSystemChat && activeChat.type !== 'direct' && (
                      <button
                        type="button"
                        disabled={headerMenuBusy}
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setDrawerInitialModal('members');
                          setShowInfoDrawer(true);
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center justify-between gap-2 text-left text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Users className="w-4 h-4 text-[#0077FF] shrink-0" />
                          <span className="truncate">
                            {activeChat.type === 'channel'
                              ? 'Список подписчиков'
                              : 'Список участников'}
                          </span>
                        </div>
                        <span className="px-1.5 py-0.5 rounded-full bg-[#E5EBF1] text-[#0077FF] text-[10px] font-bold tabular-nums shrink-0">
                          {Math.max(activeChat.membersCount || 1, activeChatMembers.length)}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={headerMenuBusy}
                      onClick={() => {
                        setShowHeaderMenu(false);
                        setDrawerInitialModal(null);
                        setShowInfoDrawer(true);
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-3 text-left text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                    >
                      <Info className="w-4 h-4 text-[#0077FF] shrink-0" />
                      <span>Информация и медиа</span>
                    </button>

                    {!isSystemChat && activeChat.type === 'direct' && otherUser && (
                      <button
                        type="button"
                        disabled={headerMenuBusy}
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setShowGiftModal(true);
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-amber-50 flex items-center gap-3 text-left text-xs font-semibold text-amber-700 cursor-pointer transition-colors"
                      >
                        <Gift className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Подарить Mender+</span>
                      </button>
                    )}

                    {!isSystemChat && activeChat.type !== 'direct' && isOwnerOrAdmin && (
                      <button
                        type="button"
                        disabled={headerMenuBusy}
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setShowGiveawayModal(true);
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-violet-50 flex items-center gap-3 text-left text-xs font-semibold text-violet-700 cursor-pointer transition-colors"
                      >
                        <Trophy className="w-4 h-4 text-violet-600 shrink-0" />
                        <span>Розыгрыш Mender+</span>
                      </button>
                    )}

                    {!isSystemChat && (
                      <button
                        type="button"
                        disabled={headerMenuBusy}
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setDrawerInitialModal('qr');
                          setShowInfoDrawer(true);
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-3 text-left text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                      >
                        <QrCode className="w-4 h-4 text-[#0077FF] shrink-0" />
                        <span>
                          {activeChat.type === 'direct'
                            ? 'QR-код личного чата'
                            : 'Пригласить (QR и ссылка)'}
                        </span>
                      </button>
                    )}

                    {!isSystemChat &&
                      activeChat.type !== 'direct' &&
                      canManageMembers && (
                        <button
                          type="button"
                          disabled={headerMenuBusy}
                          onClick={() => {
                            setShowHeaderMenu(false);
                            setShowJoinRequestsModal(true);
                          }}
                          className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center justify-between gap-2 text-left text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <UserCheck className="w-4 h-4 text-[#0077FF] shrink-0" />
                            <span>Принять по заявкам</span>
                          </div>
                          {pendingJoinRequests.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] font-bold tabular-nums">
                              {pendingJoinRequests.length}
                            </span>
                          )}
                        </button>
                      )}

                    {!isSystemChat && activeChat.type !== 'direct' && (
                      <button
                        type="button"
                        disabled={headerMenuBusy}
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setShowLeaveModal(true);
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-amber-50 flex items-center gap-3 text-left text-xs font-semibold text-amber-700 cursor-pointer transition-colors"
                      >
                        <LogOut className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          {activeChat.type === 'channel' ? 'Покинуть канал' : 'Покинуть группу'}
                        </span>
                      </button>
                    )}

                    <div className="my-1.5 border-t border-[#E1E3E6]" />

                    <div className="px-2 pt-0.5 pb-1 flex items-center gap-1.5 text-[11px] font-semibold text-rose-500">
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Удалить чат</span>
                    </div>

                    {headerMenuError && (
                      <div className="mx-1.5 mb-1.5 px-2.5 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-500">
                        {headerMenuError}
                      </div>
                    )}

                    <div className="px-1 pb-1 space-y-1.5">
                      <button
                        type="button"
                        disabled={headerMenuBusy}
                        onClick={async () => {
                          setHeaderMenuBusy(true);
                          setHeaderMenuError('');
                          try {
                            await deleteChatForMe(activeChat.chatId);
                            setShowHeaderMenu(false);
                          } catch (err: any) {
                            setHeaderMenuError(err?.message || 'Не удалось удалить чат');
                          } finally {
                            setHeaderMenuBusy(false);
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] text-left cursor-pointer disabled:opacity-50"
                      >
                        <div className="text-xs font-bold text-[#19191A]">Удалить у себя</div>
                        <div className="text-[10px] text-[#818C99]">
                          Чат исчезнет только у вас
                        </div>
                      </button>

                      {!isSystemChat &&
                        (activeChat.type === 'direct' ||
                          (Boolean(profile?.uid) && activeChat.ownerId === profile?.uid)) && (
                          <button
                            type="button"
                            disabled={headerMenuBusy}
                            onClick={async () => {
                              setHeaderMenuBusy(true);
                              setHeaderMenuError('');
                              try {
                                await deleteChatForBoth(activeChat.chatId);
                                setShowHeaderMenu(false);
                              } catch {
                                setHeaderMenuError('Не удалось удалить чат у всех участников');
                              } finally {
                                setHeaderMenuBusy(false);
                              }
                            }}
                            className="w-full px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-left cursor-pointer disabled:opacity-50"
                          >
                            <div className="text-xs font-bold text-rose-500">
                              {activeChat.type === 'direct' ? 'Удалить у двоих' : 'Удалить у всех'}
                            </div>
                            <div className="text-[10px] text-rose-500/80">
                              Удалит переписку для обеих сторон
                            </div>
                          </button>
                        )}
                    </div>
                  </div>
                </div>
                </div>,
                document.body
              )}
          </div>
        </div>
      </div>

      {/* Join Requests Banner directly below Top Chat Header (shown only when >= 1 pending request) */}
      {!isSystemChat &&
        activeChat.type !== 'direct' &&
        canManageMembers &&
        pendingJoinRequests.length > 0 && (
          <div className="relative z-20 bg-white/95 border-b border-[#ECEFF4] px-3 md:px-5 py-2 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowJoinRequestsModal(true)}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] border border-[#0077FF]/25 text-[#18191C] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <UserCheck className="w-4 h-4 text-[#0077FF] shrink-0" />
                <span className="text-xs font-bold text-[#0077FF] truncate">
                  Принять по заявкам
                </span>
                <span className="text-[11px] text-[#626D7A] hidden sm:inline truncate">
                  {activeChat.joinByRequest !== false ? '· По заявкам' : '· По ссылке'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                    pendingJoinRequests.length > 0
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-white text-[#0077FF] border border-[#0077FF]/25'
                  }`}
                >
                  {pendingJoinRequests.length}
                </span>
                <span className="text-[11px] font-semibold text-[#0077FF]">Список</span>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setShowInfoDrawer(true)}
              className="px-2.5 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E7ECF4] text-[#0077FF] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              title="QR-код, ссылка и приватность"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">QR / Доступ</span>
            </button>
          </div>
        )}

      {/* Collapsible In-Chat Search Bar */}
      {isSearchingChat && (
        <div className="bg-white border-b border-[#E1E3E6] px-3 md:px-5 py-2 flex items-center gap-2 z-10">
          <Search className="w-4 h-4 text-[#818C99] shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={chatSearchQuery}
            onChange={e => {
              setChatSearchQuery(e.target.value);
              setChatSearchIndex(0);
            }}
            placeholder="Найти сообщение в переписке..."
            className="flex-1 min-w-0 bg-transparent text-xs text-[#19191A] placeholder-[#818C99] focus:outline-none"
          />
          {chatSearchQuery.trim() && (
            <span className="text-[11px] text-[#818C99] tabular-nums shrink-0">
              {searchMatches.length === 0
                ? '0 совпадений'
                : `${chatSearchIndex + 1} / ${searchMatches.length}`}
            </span>
          )}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() =>
                setChatSearchIndex(prev => (prev + 1) % Math.max(1, searchMatches.length))
              }
              className="p-1 rounded-md hover:bg-[#EDEFEF] text-[#626D7A] disabled:opacity-40 cursor-pointer"
              title="Предыдущее сообщение"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() =>
                setChatSearchIndex(prev =>
                  (prev - 1 + Math.max(1, searchMatches.length)) %
                  Math.max(1, searchMatches.length)
                )
              }
              className="p-1 rounded-md hover:bg-[#EDEFEF] text-[#626D7A] disabled:opacity-40 cursor-pointer"
              title="Следующее сообщение"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setIsSearchingChat(false);
                setChatSearchQuery('');
              }}
              className="p-1 rounded-md hover:bg-[#EDEFEF] text-[#818C99] hover:text-[#19191A] cursor-pointer"
              title="Закрыть поиск"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Pinned Message Banner */}
      {pinnedMessage && (
        <div
          onClick={() => jumpToMessage(pinnedMessage.messageId)}
          className="bg-white/95 border-b border-[#E1E3E6] px-3 md:px-5 py-2 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#F7F8FA] transition-colors z-10"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Pin className="w-4 h-4 text-[#0077FF] shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-[#0077FF]">
                Закреплённое сообщение · {pinnedMessage.senderName}
              </div>
              <div className="text-xs text-[#2C3138] truncate">{pinnedMessage.content}</div>
            </div>
          </div>
          {(activeChat.type === 'direct' || isOwnerOrAdmin || isModerator) && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                void handlePinMessage(pinnedMessage);
              }}
              className="p-1.5 rounded-lg text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer shrink-0"
              title="Открепить сообщение"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Recording / Media Error Banner */}
      {recordingError && (
        <div className="bg-red-50 border-b border-red-200 px-4 py-2 text-xs text-red-700 flex items-center justify-between z-10">
          <span>{recordingError}</span>
          <button
            type="button"
            onClick={() => setRecordingError(null)}
            className="text-red-500 hover:text-red-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Live Video Circle Recording Modal */}
      {isRecordingVideoCircle && (
        <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-md z-30 flex flex-col items-center justify-center p-6">
          <div className="relative w-64 h-64 rounded-full overflow-hidden border-4 border-[#0077FF] shadow-2xl mb-6">
            <video
              ref={liveVideoPreviewRef}
              autoPlay
              muted
              playsInline
              className="w-full h-full object-cover scale-x-[-1]"
            />
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-red-600 text-white text-xs font-mono px-3 py-0.5 rounded-full flex items-center gap-1.5 tabular-nums">
              <span className="w-2 h-2 rounded-full bg-white animate-ping" />
              <span>0:{recordingSeconds.toString().padStart(2, '0')}</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => stopAndSendRecording(true)}
              className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => stopAndSendRecording(false)}
              className="px-6 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-sm font-semibold shadow-lg cursor-pointer flex items-center gap-2"
            >
              <Send className="w-4 h-4" />
              <span>Отправить кружочек</span>
            </button>
          </div>
        </div>
      )}

      {/* Messages Scroll Area */}
      <div
        ref={messagesScrollRef}
        onScroll={handleMessagesScroll}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-4 md:px-5 z-10 relative"
      >
        <div ref={messagesContentRef} className="min-h-full flex flex-col space-y-1">
        {hasMoreMessages && visibleMessages.length > 0 && (
          <div className="flex justify-center pt-1 pb-2">
            <button
              type="button"
              onClick={() => loadMoreMessages()}
              className="px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-white border border-[#ECEFF4] text-xs font-semibold text-[#0077FF] shadow-2xs cursor-pointer transition-colors"
            >
              Загрузить ранние сообщения
            </button>
          </div>
        )}
        {visibleMessages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-12">
            <div className="bg-white/95 backdrop-blur-md border border-[#ECEFF4] rounded-3xl px-6 py-5 max-w-sm shadow-sm">
              <h4 className="text-sm font-bold text-[#18191C] mb-1">Сообщений пока нет</h4>
              <p className="text-xs text-[#717B8C] leading-relaxed">
                Напишите первое сообщение, перетащите фото или запишите голосовое.
              </p>
            </div>
          </div>
        ) : (
          visibleMessages.map((msg: Message, index: number) => {
            const prevMsg = index > 0 ? visibleMessages[index - 1] : null;
            const nextMsg =
              index < visibleMessages.length - 1 ? visibleMessages[index + 1] : null;

            const currentDay = getDayKey(msg.createdAt, msg.messageId);
            const prevDay = prevMsg ? getDayKey(prevMsg.createdAt, prevMsg.messageId) : null;
            const showDateDivider = currentDay !== prevDay;

            const isMe = Boolean(profile?.uid && msg.senderId === profile.uid);
            const isSameSenderAsPrev =
              Boolean(prevMsg) && !showDateDivider && prevMsg!.senderId === msg.senderId;
            const isSameSenderAsNext =
              Boolean(nextMsg) &&
              getDayKey(nextMsg!.createdAt, nextMsg!.messageId) === currentDay &&
              nextMsg!.senderId === msg.senderId;

            const isLikedByMe =
              messageLikesByMe[msg.messageId] !== undefined
                ? messageLikesByMe[msg.messageId]
                : (msg.likesCount || 0) > 0;
            const reactionSummary = getMessageReactionSummary(
              msg,
              profile?.uid,
              isLikedByMe,
              messageReactions[msg.messageId]
            );

            const isHighlighted = highlightedMessageId === msg.messageId;
            const senderObj = usersDirectory.find(u => u.uid === msg.senderId);
            const senderAvatar = senderObj?.avatarUrl || msg.senderAvatar;
            const senderName = senderObj?.displayName || msg.senderName || 'Пользователь';
            const senderMemberRecord =
              activeChat.type !== 'direct'
                ? activeChatMembers.find(m => m.userId === msg.senderId)
                : undefined;
            const senderCustomTag =
              activeChat.type !== 'direct'
                ? activeChat.memberTags?.[msg.senderId]
                : undefined;
            const senderRoleBadge =
              senderMemberRecord?.role === 'owner' || (activeChat.type !== 'direct' && activeChat.ownerId === msg.senderId)
                ? 'Владелец'
                : senderMemberRecord?.role === 'admin'
                ? 'Админ'
                : senderMemberRecord?.role === 'moderator'
                ? 'Модер'
                : undefined;
            const senderTagLabel = senderCustomTag || senderRoleBadge;

            return (
              <React.Fragment key={msg.messageId}>
                {showDateDivider && (
                  <div className="flex justify-center py-2.5">
                    <span className="px-3 py-1 rounded-full bg-white/75 backdrop-blur-sm text-[11px] font-medium text-[#717B8C] shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                      {formatDayLabel(msg.createdAt, msg.messageId)}
                    </span>
                  </div>
                )}

                <div
                  id={`msg-item-${msg.messageId}`}
                  className={`group flex flex-col transition-colors duration-300 ${
                    isMe ? 'items-end' : 'items-start'
                  } ${isSameSenderAsPrev ? 'mt-0.5' : 'mt-2.5'} ${
                    isHighlighted ? 'bg-[#0077FF]/10 rounded-xl px-1.5 py-0.5' : ''
                  }`}
                >
                  <div
                    className={`flex items-end gap-2 w-full ${
                      isMe ? 'flex-row-reverse' : 'flex-row'
                    }`}
                  >
                    {/* Author avatar in groups/channels */}
                    {!isMe && activeChat.type !== 'direct' && (
                      <div className="w-7 shrink-0">
                        {!isSameSenderAsNext && (
                          <button
                            type="button"
                            onClick={() => openUserProfile(msg.senderId)}
                            className="w-7 h-7 rounded-full overflow-hidden cursor-pointer block"
                            title={senderName}
                          >
                            <Avatar
                              src={senderAvatar}
                              name={senderName}
                              className="w-7 h-7 rounded-full"
                            />
                          </button>
                        )}
                      </div>
                    )}

                    {/* Message Bubble */}
                    <div
                      onContextMenu={e => handleMessageContextMenu(e, msg)}
                      onTouchStart={e => handleMessageTouchStart(e, msg)}
                      onTouchMove={handleMessageTouchMove}
                      onTouchEnd={handleMessageTouchEnd}
                      onTouchCancel={handleMessageTouchEnd}
                      className={`rounded-2xl relative cursor-context-menu min-w-0 ${
                        !isMe && activeChat.type !== 'direct'
                          ? 'max-w-[calc(90%-2.25rem)] sm:max-w-lg lg:max-w-xl'
                          : 'max-w-[90%] sm:max-w-lg lg:max-w-xl'
                      } ${
                        msg.type === 'sticker'
                          ? 'bg-transparent px-1 py-0.5'
                          : isMe
                          ? `px-3.5 py-2 bg-[#DCEBFF] text-[#111827] shadow-[0_1px_2px_rgba(0,119,255,0.06)] ${
                              isSameSenderAsNext ? '' : 'rounded-br-[4px]'
                            }`
                          : `px-3.5 py-2 bg-white/95 text-[#18191C] shadow-[0_1px_3px_rgba(15,23,42,0.05)] ${
                              isSameSenderAsNext ? '' : 'rounded-bl-[4px]'
                            }`
                      }`}
                    >
                      {/* Sender Name & Member Tag in Groups/Channels */}
                      {!isMe && activeChat.type !== 'direct' && !isSameSenderAsPrev && (
                        <div className="flex items-center gap-1.5 mb-0.5 flex-wrap max-w-full">
                          <button
                            type="button"
                            onClick={() => openUserProfile(msg.senderId)}
                            className="text-[11px] font-semibold text-[#0077FF] hover:underline text-left cursor-pointer truncate max-w-[180px] inline-flex items-center gap-1"
                          >
                            <span className="truncate">{senderName}</span>
                            <MenderPlusBadge user={senderObj} size="xs" />
                          </button>
                          {senderTagLabel && (
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold leading-none shrink-0 ${
                                senderCustomTag
                                  ? 'bg-[#EBF3FF] text-[#0077FF]'
                                  : senderMemberRecord?.role === 'owner'
                                  ? 'bg-amber-500/15 text-amber-700'
                                  : senderMemberRecord?.role === 'moderator'
                                  ? 'bg-emerald-500/15 text-emerald-700'
                                  : 'bg-[#EBF3FF] text-[#0077FF]'
                              }`}
                            >
                              {senderTagLabel}
                            </span>
                          )}
                        </div>
                      )}
                      {isMe && activeChat.type !== 'direct' && !isSameSenderAsPrev && senderCustomTag && (
                        <div className="flex justify-end mb-0.5">
                          <span className="px-1.5 py-0.5 rounded-full bg-white/75 text-[#0077FF] text-[9px] font-bold leading-none">
                            {senderCustomTag}
                          </span>
                        </div>
                      )}

                      {/* Forwarded label */}
                      {msg.forwardedFromName && (
                        <div
                          className={`flex items-center gap-1.5 text-[11px] font-medium mb-1 pb-1 border-b ${
                            isMe
                              ? 'text-[#0077FF] border-[#0077FF]/20'
                              : 'text-[#2A5885] border-[#E1E3E6]'
                          }`}
                        >
                          <Forward className="w-3 h-3 shrink-0" />
                          <span className="truncate">Переслано от {msg.forwardedFromName}</span>
                        </div>
                      )}

                      {/* Reply Quote */}
                      {msg.replyToText && (
                        <div
                          onClick={e => {
                            e.stopPropagation();
                            if (msg.replyToId) jumpToMessage(msg.replyToId);
                          }}
                          className={`mb-1.5 px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                            isMe
                              ? 'bg-white/60 border-[#0077FF]/25 text-[#19191A] hover:bg-white/80'
                              : 'bg-[#F2F3F5] border-[#E1E3E6] text-[#19191A] hover:bg-[#EDEFEF]'
                          }`}
                        >
                          <div className="font-semibold text-[11px] text-[#0077FF] truncate">
                            {msg.replyToSender || 'Сообщение'}
                          </div>
                          <div className="opacity-85 truncate text-[11px]">{msg.replyToText}</div>
                        </div>
                      )}

                      {/* Text or System Security or Channels Bot Card */}
                      {msg.type === 'text' && (msg.senderId === 'mender_channels_bot' || msg.transferId) ? (() => {
                        const isOfferMsg = Boolean(
                          msg.transferId && msg.messageId.startsWith('msg_tr_offer')
                        );
                        const isOfferForMe = Boolean(
                          isOfferMsg &&
                            (!msg.transferTargetAdminUid ||
                              msg.transferTargetAdminUid === profile?.uid)
                        );
                        const isRetryPromptForOwner = Boolean(
                          msg.transferChatId &&
                            (msg.messageId.startsWith('msg_tr_dec_') ||
                              msg.messageId.startsWith('msg_tr_exp_')) &&
                            (!msg.transferFromOwnerId || msg.transferFromOwnerId === profile?.uid)
                        );
                        const transferResult = msg.transferId
                          ? transferResultsById[msg.transferId]
                          : undefined;
                        const isResolved =
                          transferResult?.status === 'accepted' ||
                          transferResult?.status === 'declined';

                        return (
                          <div className="p-3.5 rounded-xl bg-white border border-[#0077FF]/30 space-y-3 text-[#19191A] select-none my-0.5 w-full sm:min-w-[260px]">
                            <div className="flex items-center gap-2.5 border-b border-[#E1E3E6] pb-2.5">
                              <div className="w-8 h-8 rounded-xl bg-[#0077FF] text-white flex items-center justify-center shrink-0">
                                <Crown className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-[#19191A]">
                                  Управление каналами и группами
                                </div>
                                <div className="text-[11px] text-[#818C99]">
                                  Передача прав владения
                                </div>
                              </div>
                            </div>

                            <div className="text-xs text-[#2C3138] leading-relaxed whitespace-pre-line">
                              {msg.content}
                            </div>

                            {isOfferForMe && msg.transferId && !isResolved && (
                              <div className="flex gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={transferRespondingId === msg.transferId}
                                  onClick={async () => {
                                    const tId = msg.transferId;
                                    if (!tId) return;
                                    setTransferRespondingId(tId);
                                    try {
                                      const idToken = await auth.currentUser?.getIdToken?.();
                                      const res = await fetch(
                                        resolveApiUrl('/api/chats/ownership-transfer/respond'),
                                        {
                                          method: 'POST',
                                          headers: {
                                            'Content-Type': 'application/json',
                                            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
                                          },
                                          body: JSON.stringify({ transferId: tId, decision: 'accept' }),
                                        }
                                      );
                                      const data = await res.json();
                                      if (!res.ok) {
                                        throw new Error(data.error || 'Не удалось принять права');
                                      }
                                      setTransferResultsById(prev => ({
                                        ...prev,
                                        [tId]: {
                                          status: 'accepted',
                                          text: 'Права успешно приняты! Теперь вы владелец.',
                                        },
                                      }));
                                      void refreshPageDataNow({ force: true });
                                    } catch (err: any) {
                                      setTransferResultsById(prev => ({
                                        ...prev,
                                        [tId]: {
                                          status: 'error',
                                          text: err?.message || 'Ошибка принятия прав',
                                        },
                                      }));
                                    } finally {
                                      setTransferRespondingId(null);
                                    }
                                  }}
                                  className="flex-1 py-2 px-3 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                                >
                                  {transferRespondingId === msg.transferId && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  )}
                                  <span>Принять</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={transferRespondingId === msg.transferId}
                                  onClick={async () => {
                                    const tId = msg.transferId;
                                    if (!tId) return;
                                    setTransferRespondingId(tId);
                                    try {
                                      const idToken = await auth.currentUser?.getIdToken?.();
                                      const res = await fetch(
                                        resolveApiUrl('/api/chats/ownership-transfer/respond'),
                                        {
                                          method: 'POST',
                                          headers: {
                                            'Content-Type': 'application/json',
                                            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
                                          },
                                          body: JSON.stringify({ transferId: tId, decision: 'decline' }),
                                        }
                                      );
                                      const data = await res.json();
                                      if (!res.ok) {
                                        throw new Error(data.error || 'Не удалось отказаться');
                                      }
                                      setTransferResultsById(prev => ({
                                        ...prev,
                                        [tId]: {
                                          status: 'declined',
                                          text: 'Вы отказались от прав владельца.',
                                        },
                                      }));
                                    } catch (err: any) {
                                      setTransferResultsById(prev => ({
                                        ...prev,
                                        [tId]: {
                                          status: 'error',
                                          text: err?.message || 'Ошибка отказа',
                                        },
                                      }));
                                    } finally {
                                      setTransferRespondingId(null);
                                    }
                                  }}
                                  className="flex-1 py-2 px-3 rounded-lg bg-[#EDEFEF] hover:bg-[#E2E5E8] disabled:opacity-50 text-[#19191A] text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                                >
                                  <span>Отказаться</span>
                                </button>
                              </div>
                            )}

                            {transferResult && (
                              <div
                                className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg ${
                                  transferResult.status === 'accepted'
                                    ? 'text-emerald-700 bg-emerald-50 border border-emerald-200'
                                    : transferResult.status === 'error'
                                    ? 'text-[#E64646] bg-[#FFEAEA] border border-[#FFCCCC]'
                                    : 'text-[#0077FF] bg-[#E5F1FF]'
                                }`}
                              >
                                {transferResult.text}
                              </div>
                            )}

                            {isRetryPromptForOwner && msg.transferChatId && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLeaveTransferModalChat({
                                    chatId: msg.transferChatId!,
                                    name: msg.transferChatName || 'Чат',
                                    type: msg.transferChatType === 'channel' ? 'channel' : 'group',
                                  })
                                }
                                className="w-full py-2 px-3 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Crown className="w-3.5 h-3.5" />
                                <span>Предложить следующему администратору</span>
                              </button>
                            )}
                          </div>
                        );
                      })() : msg.type === 'text' &&
                        (msg.senderId === 'mender_security_bot' ||
                        msg.content.includes('🔐 Вход в аккаунт') ||
                        msg.content.includes('Данные авторизации') ? (
                          (() => {
                            const deviceMatch = msg.content.match(/• Устройство(?: входа)?: (.*)/);
                            const ipMatch = msg.content.match(/• IP-адрес: (.*)/);
                            const timeMatch = msg.content.match(/• Время(?: входа| отметки| проверки)?: (.*)/);
                            const codeMatch = msg.content.match(/• (?:Код подтверждения[^:]*|Одноразовый 6-код): (.*)/);

                            const device = deviceMatch ? deviceMatch[1].trim() : '';
                            const ip = ipMatch ? ipMatch[1].trim() : '';
                            const time = timeMatch ? timeMatch[1].trim() : formatTime(msg.createdAt, msg.messageId);
                            const code = codeMatch ? codeMatch[1].trim() : '';

                            const isInteractiveLoginVerification =
                              msg.content.includes('Подтвердите, вы ли совершили этот вход') ||
                              msg.content.includes('Подтвердите, вы ли подключили это устройство') ||
                              msg.content.includes('🔐 Вход в аккаунт с нового устройства');
                            const isSuspiciousAlert = msg.content.includes('подозрительный');
                            const isQr6CodeCard =
                              msg.content.includes('Одноразовый 6-код') ||
                              msg.content.includes('восстановления пароля');

                            const responseStatus = securityResponses[msg.messageId];
                            const cardSubtitle = isSuspiciousAlert
                              ? 'Требуется проверка защиты'
                              : isQr6CodeCard
                              ? 'Одноразовый код безопасности'
                              : isInteractiveLoginVerification
                              ? 'Оповещение о входе'
                              : 'Центр безопасности Mender';

                            const summaryText = msg.content
                              .split('\n')
                              .filter(line => {
                                const trimmedLine = line.trim();
                                if (!trimmedLine) return false;
                                if (/^📍\s*Данные\s+(авторизации|запроса):?$/i.test(trimmedLine)) return false;
                                if (/^•\s*(Устройство(?:\s+входа)?|IP-адрес|Время(?:\s+(?:входа|отметки|проверки))?|Код подтверждения[^:]*|Одноразовый 6-код):/i.test(trimmedLine)) {
                                  return false;
                                }
                                return true;
                              })
                              .join('\n')
                              .trim();

                            return (
                              <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] space-y-2.5 text-[#19191A] select-none my-0.5 w-full sm:min-w-[245px]">
                                <div className="flex items-center gap-2 border-b border-[#E1E3E6] pb-2">
                                  <div
                                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0 ${
                                      isSuspiciousAlert ? 'bg-[#E64646]' : 'bg-[#0077FF]'
                                    }`}
                                  >
                                    {isSuspiciousAlert ? (
                                      <ShieldAlert className="w-4 h-4" />
                                    ) : (
                                      <ShieldCheck className="w-4 h-4" />
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-[#19191A] flex items-center gap-1">
                                      <span>Mender Безопасность</span>
                                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                                    </div>
                                    <div className="text-[11px] text-[#818C99]">{cardSubtitle}</div>
                                  </div>
                                </div>

                                {(summaryText || (!device && !ip && !code)) && (
                                  <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words text-[#19191A] font-medium">
                                    {renderHighlightedText(summaryText || msg.content)}
                                  </p>
                                )}

                                {(device || ip || code) && (
                                  <div className="space-y-1.5 text-xs text-[#2C3138]">
                                    {device && (
                                      <div className="flex items-center justify-between gap-3 bg-[#F7F8FA] px-2.5 py-1.5 rounded-lg border border-[#E1E3E6]">
                                        <span className="text-[#818C99] shrink-0">Устройство</span>
                                        <span className="font-semibold text-[#19191A] truncate text-right">
                                          {device}
                                        </span>
                                      </div>
                                    )}
                                    {ip && (
                                      <div className="flex items-center justify-between gap-3 bg-[#F7F8FA] px-2.5 py-1.5 rounded-lg border border-[#E1E3E6]">
                                        <span className="text-[#818C99] shrink-0">IP-адрес</span>
                                        <span className="font-mono font-semibold text-[#0077FF] tabular-nums">
                                          {ip}
                                        </span>
                                      </div>
                                    )}
                                    {time && (
                                      <div className="flex items-center justify-between gap-3 bg-[#F7F8FA] px-2.5 py-1.5 rounded-lg border border-[#E1E3E6]">
                                        <span className="text-[#818C99] shrink-0">Время</span>
                                        <span className="font-medium text-[#19191A] truncate text-right tabular-nums">
                                          {time}
                                        </span>
                                      </div>
                                    )}

                                    {code && (
                                      <div className="p-2.5 rounded-xl bg-[#E5F1FF] border border-[#B8D9FF] flex items-center justify-between gap-2 mt-1">
                                        <span className="text-xs font-semibold text-[#0077FF]">
                                          Код подтверждения
                                        </span>
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-mono font-black text-base text-[#0077FF] tracking-widest bg-white px-2.5 py-0.5 rounded-lg border border-[#0077FF]/20 tabular-nums select-all">
                                            {code}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              navigator.clipboard?.writeText(code).catch(() => {});
                                              setCopiedSecurityCodeId(msg.messageId);
                                              setTimeout(() => setCopiedSecurityCodeId(null), 1800);
                                            }}
                                            className="px-2 py-1 rounded-lg bg-white border border-[#B8D9FF] text-[11px] font-semibold text-[#0077FF] hover:bg-[#F0F6FF] cursor-pointer"
                                            title="Скопировать код"
                                          >
                                            {copiedSecurityCodeId === msg.messageId ? 'Скопировано' : 'Копия'}
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                )}

                                {isSuspiciousAlert && (
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setActiveTab('settings');
                                          window.dispatchEvent(
                                            new CustomEvent('mender:profile-section', {
                                              detail: 'password_2fa',
                                            })
                                          );
                                        }}
                                        className="px-2.5 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-semibold cursor-pointer"
                                      >
                                        Сменить пароль / PIN
                                      </button>
                                      {privateData?.pinHash && (
                                        <button
                                          type="button"
                                          onClick={lockSessionWithPin}
                                          className="px-2.5 py-1.5 rounded-xl bg-[#E64646] hover:bg-[#D33535] text-white text-[11px] font-semibold cursor-pointer"
                                        >
                                          Заблокировать экран
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {isInteractiveLoginVerification && (
                                  responseStatus === 'confirmed' ? (
                                    <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700 flex items-center justify-center gap-1.5">
                                      <CheckCircle2 className="w-4 h-4" />
                                      <span>Вход подтверждён</span>
                                    </div>
                                  ) : responseStatus === 'reported' ? (
                                    <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 space-y-2">
                                      <div className="flex items-center gap-1.5">
                                        <ShieldAlert className="w-4 h-4 shrink-0" />
                                        <span>Вход отмечен как подозрительный. Рекомендуем сменить пароль и PIN.</span>
                                      </div>
                                      <div className="flex flex-wrap gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveTab('settings');
                                            window.dispatchEvent(
                                              new CustomEvent('mender:profile-section', {
                                                detail: 'password_2fa',
                                              })
                                            );
                                          }}
                                          className="px-2.5 py-1 rounded-lg bg-[#E64646] text-white text-[11px] font-semibold cursor-pointer"
                                        >
                                          Открыть настройки защиты
                                        </button>
                                        {privateData?.pinHash && (
                                          <button
                                            type="button"
                                            onClick={lockSessionWithPin}
                                            className="px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-700 text-[11px] font-semibold cursor-pointer"
                                          >
                                            Заблокировать PIN-ом
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="grid grid-cols-2 gap-2 pt-0.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          recordSecurityResponse(msg.messageId, 'confirmed', device)
                                        }
                                        className="py-2 px-2.5 rounded-xl bg-[#4BB34B] hover:bg-[#3FA03F] text-white text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span>Да, это я</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          recordSecurityResponse(msg.messageId, 'reported', device)
                                        }
                                        className="py-2 px-2.5 rounded-xl bg-[#E64646] hover:bg-[#D33535] text-white text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                      >
                                        <ShieldAlert className="w-3.5 h-3.5" />
                                        <span>Это не я</span>
                                      </button>
                                    </div>
                                  )
                                )}
                              </div>
                            );
                          })()
                        ) : (msg.giftId || msg.giveawayId) ? (
                          <MenderPlusInteractiveCard
                            msg={msg}
                            myUid={profile?.uid || ''}
                            isChatAdminOrOwner={isOwnerOrAdmin}
                            giftsMap={giftsMap}
                            giveawaysMap={giveawaysMap}
                            onRefreshInteractive={() => void refreshMenderPlusInteractive()}
                          />
                        ) : (
                          <p className="text-[14px] leading-relaxed whitespace-pre-wrap break-words">
                            {renderHighlightedText(msg.content)}
                          </p>
                        ))}

                      {/* Multi-Media Album Grid (up to 10 photos/videos) */}
                      {msg.mediaItems && msg.mediaItems.length > 0 && (
                        <div className="space-y-1.5">
                          <div
                            className={`grid gap-1 overflow-hidden rounded-xl ${
                              msg.mediaItems.length === 1
                                ? 'grid-cols-1'
                                : msg.mediaItems.length === 2
                                ? 'grid-cols-2'
                                : 'grid-cols-2 sm:grid-cols-3'
                            }`}
                          >
                            {msg.mediaItems.map((item, idx) => (
                              <div
                                key={idx}
                                className="relative bg-black aspect-square overflow-hidden group/media cursor-pointer"
                              >
                                {item.type === 'video' ? (
                                  <OfflineMediaVideo
                                    src={item.url}
                                    mediaId={`${msg.messageId}_${idx}`}
                                    controls
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <OfflineMediaImage
                                    src={item.url}
                                    mediaId={`${msg.messageId}_${idx}`}
                                    alt={`Медиа ${idx + 1}`}
                                    onClick={(e, resolvedUrl) => {
                                      e.stopPropagation();
                                      if (resolvedUrl) setLightboxImageUrl(resolvedUrl);
                                    }}
                                    className="w-full h-full object-cover group-hover/media:scale-105 transition-transform"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                          {msg.content && !msg.content.startsWith('Медиаальбом') && (
                            <p className="text-sm">{renderHighlightedText(msg.content)}</p>
                          )}
                        </div>
                      )}

                      {/* Image / GIF with Lightbox Click */}
                      {(!msg.mediaItems || msg.mediaItems.length === 0) && msg.type === 'image' && (
                        <div className="space-y-1.5 relative">
                          <OfflineMediaImage
                            src={msg.mediaUrl}
                            mediaId={msg.messageId}
                            alt={msg.content || 'Фото'}
                            onClick={(e, resolvedUrl) => {
                              e.stopPropagation();
                              if (resolvedUrl) setLightboxImageUrl(resolvedUrl);
                            }}
                            className="rounded-xl min-h-[140px] max-h-72 object-cover w-full bg-black/5 cursor-zoom-in hover:opacity-95 transition-opacity"
                          />
                          {(msg.mediaName?.toLowerCase().endsWith('.gif') ||
                            msg.mediaUrl?.startsWith('data:image/gif') ||
                            msg.mediaUrl?.startsWith('data:image/svg+xml')) && (
                            <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-bold tracking-wide pointer-events-none">
                              GIF
                            </span>
                          )}
                          {msg.content && msg.content !== 'Фотография' && (
                            <p className="text-sm">{renderHighlightedText(msg.content)}</p>
                          )}
                        </div>
                      )}

                      {/* Sticker */}
                      {msg.type === 'sticker' && (
                        <div className="py-0.5">
                          <OfflineMediaImage
                            src={msg.mediaUrl}
                            mediaId={msg.messageId}
                            alt={msg.content || 'Стикер'}
                            onClick={(e, resolvedUrl) => {
                              e.stopPropagation();
                              if (resolvedUrl) setLightboxImageUrl(resolvedUrl);
                            }}
                            className="w-36 h-36 sm:w-40 sm:h-40 object-contain drop-shadow-sm cursor-pointer hover:scale-105 transition-transform select-none"
                          />
                        </div>
                      )}

                      {/* Video */}
                      {(!msg.mediaItems || msg.mediaItems.length === 0) && msg.type === 'video' && (
                        <div className="space-y-1.5">
                          <OfflineMediaVideo
                            src={msg.mediaUrl}
                            mediaId={msg.messageId}
                            controls
                            className="rounded-xl aspect-video max-h-72 w-full bg-black"
                          />
                        </div>
                      )}

                      {/* Voice */}
                      {msg.type === 'voice' && (
                        <div className="flex items-center gap-3 py-1 w-full sm:min-w-[200px]">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              togglePlayVoice(msg.messageId, msg.mediaUrl);
                            }}
                            className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer bg-[#0077FF] text-white hover:bg-[#0066EA] transition-colors"
                          >
                            {playingVoiceId === msg.messageId ? (
                              <Pause className="w-4 h-4" />
                            ) : (
                              <Play className="w-4 h-4 ml-0.5" />
                            )}
                          </button>
                          <div className="flex-1">
                            <div className="flex items-center gap-1 h-4">
                              {[45, 75, 35, 95, 60, 85, 100, 65, 40, 80, 50, 70].map((h, i) => (
                                <div
                                  key={i}
                                  className={`w-1 rounded-full transition-colors ${
                                    playingVoiceId === msg.messageId
                                      ? 'bg-[#0077FF]'
                                      : isMe
                                      ? 'bg-[#0077FF]/60'
                                      : 'bg-[#818C99]/60'
                                  }`}
                                  style={{ height: `${h}%` }}
                                />
                              ))}
                            </div>
                            <span
                              className={`text-[10px] font-mono tabular-nums ${
                                isMe ? 'text-[#2A5885]' : 'text-[#818C99]'
                              }`}
                            >
                              Голосовое · 0:{(msg.duration || 1).toString().padStart(2, '0')}
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Video Circle */}
                      {msg.type === 'video_circle' && (
                        <div className="relative w-48 h-48">
                          <div className="w-full h-full rounded-full overflow-hidden border-[3px] border-white shadow-md bg-black relative">
                            <OfflineMediaVideo
                              src={msg.mediaUrl}
                              mediaId={msg.messageId}
                              controls
                              loop
                              playsInline
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 bg-black/60 backdrop-blur-sm text-white text-[11px] font-mono tabular-nums px-2.5 py-0.5 rounded-full pointer-events-none">
                              0:{(msg.duration || 10).toString().padStart(2, '0')}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Document / File Attachment */}
                      {msg.type === 'file' && (
                        <div
                          className={`flex items-center gap-3 p-2.5 rounded-xl border w-full sm:min-w-[210px] max-w-[300px] ${
                            isMe
                              ? 'bg-white/65 border-[#0077FF]/25'
                              : 'bg-[#F7F8FA] border-[#E1E3E6]'
                          }`}
                        >
                          <div className="w-10 h-10 rounded-xl bg-[#E5EBF1] text-[#0077FF] flex items-center justify-center shrink-0">
                            <FileText className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-[#19191A] truncate">
                              {renderHighlightedText(msg.mediaName || msg.content || 'Документ')}
                            </div>
                            <div className="text-[11px] text-[#626D7A] tabular-nums">
                              {formatFileSize(msg.mediaSize) || 'Документ'}
                            </div>
                          </div>
                          {msg.mediaUrl && (
                            <button
                              type="button"
                              onClick={async e => {
                                e.stopPropagation();
                                const fileName = msg.mediaName || msg.content || 'document';
                                const resolved = await resolvePlayableMediaUrl(
                                  msg.mediaUrl,
                                  msg.messageId
                                );
                                if (!resolved) return;
                                try {
                                  const res = await fetch(resolved);
                                  const blob = await res.blob();
                                  await saveBlobOnDesktopOrBrowser(blob, fileName);
                                } catch {
                                  const a = document.createElement('a');
                                  a.href = resolved;
                                  a.download = fileName;
                                  a.click();
                                }
                              }}
                              className="w-8 h-8 rounded-lg bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#0077FF] flex items-center justify-center shrink-0 cursor-pointer"
                              title="Скачать файл"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}

                      {/* Timestamp & Delivery Status */}
                      <div
                        className={`flex items-center gap-1 mt-1 justify-end text-[10px] tabular-nums ${
                          msg.type === 'sticker'
                            ? 'bg-white/85 backdrop-blur-xs px-2 py-0.5 rounded-full w-fit ml-auto border border-[#ECEFF4] text-[#626D7A]'
                            : isMe
                            ? 'text-[#2A5885]'
                            : 'text-[#818C99]'
                        }`}
                      >
                        <span>{formatTime(msg.createdAt, msg.messageId)}</span>
                        {isMe &&
                          (msg.status === 'pending' ? (
                            <span title="Сохранено локально — отправится автоматически после подключения">
                              <Clock className="w-3.5 h-3.5 text-amber-600" />
                            </span>
                          ) : msg.status === 'error' ? (
                            <span
                              className="inline-flex items-center gap-1 text-red-600"
                              title={msg.localError || 'Ошибка отправки'}
                            >
                              <AlertCircle className="w-3.5 h-3.5" />
                            </span>
                          ) : msg.status === 'sent' ? (
                            <span title="Отправлено">
                              <Check className="w-3.5 h-3.5 text-[#626D7A]" />
                            </span>
                          ) : msg.status === 'delivered' ? (
                            <span title="Доставлено">
                              <CheckCheck className="w-3.5 h-3.5 text-[#626D7A]" />
                            </span>
                          ) : (
                            <span title="Прочитано">
                              <CheckCheck className="w-3.5 h-3.5 text-[#0077FF]" />
                            </span>
                          ))}
                      </div>
                      {isMe && msg.status === 'error' && (
                        <div className="flex items-center justify-end gap-1.5 mt-1.5 pt-1 border-t border-red-200/70">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              void retryOutboxMessage(msg.messageId);
                            }}
                            className="px-2 py-0.5 rounded-md bg-white/90 hover:bg-white text-[10px] font-semibold text-[#0077FF] border border-[#0077FF]/30 flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Повторить</span>
                          </button>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              void discardOutboxMessage(msg.messageId);
                            }}
                            className="px-2 py-0.5 rounded-md bg-white/90 hover:bg-red-50 text-[10px] font-semibold text-red-600 border border-red-200 cursor-pointer"
                            title="Удалить неотправленное сообщение из очереди"
                          >
                            Удалить
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Mobile 1-tap Actions Trigger */}
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        openMessageContextMenu(rect.left, rect.bottom + 4, msg);
                      }}
                      className="md:hidden w-8 h-8 rounded-xl bg-white/85 hover:bg-white border border-[#E1E3E6] text-[#626D7A] hover:text-[#19191A] cursor-pointer shrink-0 mb-1 flex items-center justify-center"
                      title="Действия с сообщением"
                      aria-label="Действия с сообщением"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>

                    {/* Desktop Quick Hover Actions */}
                    <div className="hidden md:flex items-center gap-0.5 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity shrink-0 mb-1">
                      <button
                        type="button"
                        onClick={() => handleStartReplyMessage(msg)}
                        className="p-1.5 rounded-lg bg-white/90 hover:bg-white border border-[#E1E3E6] text-[#626D7A] hover:text-[#0077FF] cursor-pointer shadow-2xs"
                        title="Ответить"
                      >
                        <Reply className="w-3.5 h-3.5" />
                      </button>
                      {chatReactionPolicy.enabled && (
                        <button
                          type="button"
                          onClick={() => {
                            const defaultEmoji = chatReactionPolicy.emojis[0] || '❤️';
                            void reactToMessage(msg, defaultEmoji).catch(err =>
                              setRecordingError(
                                formatFirestoreErrorForUser(err, 'Не удалось поставить реакцию.')
                              )
                            );
                          }}
                          className="p-1.5 rounded-lg bg-white/90 hover:bg-white border border-[#E1E3E6] text-[#626D7A] hover:text-red-500 cursor-pointer shadow-2xs"
                          title={`Поставить реакцию ${chatReactionPolicy.emojis[0] || '❤️'}`}
                        >
                          <Heart className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={e => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          openMessageContextMenu(rect.left, rect.bottom + 4, msg);
                        }}
                        className="p-1.5 rounded-lg bg-white/90 hover:bg-white border border-[#E1E3E6] text-[#626D7A] hover:text-[#19191A] cursor-pointer shadow-2xs"
                        title="Все действия"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Reaction Pills under message */}
                  {reactionSummary.length > 0 && (
                    <div
                      className={`flex flex-wrap items-center gap-1.5 mt-1 ${
                        !isMe && activeChat.type !== 'direct' ? 'pl-9' : 'px-1'
                      }`}
                    >
                      {reactionSummary.map(item => (
                        <button
                          key={`${msg.messageId}_rx_${item.emoji}`}
                          type="button"
                          onClick={() => {
                            void reactToMessage(msg, item.emoji).catch(err =>
                              setRecordingError(
                                formatFirestoreErrorForUser(err, 'Не удалось обновить реакцию.')
                              )
                            );
                          }}
                          className={`px-2 py-0.5 rounded-full text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer border shadow-2xs ${
                            item.reactedByMe
                              ? 'bg-[#EBF3FF] border-[#0077FF]/45 text-[#0077FF]'
                              : 'bg-white border-[#E1E3E6] text-[#19191A] hover:bg-[#F2F3F5]'
                          }`}
                          title={
                            item.reactedByMe
                              ? 'Нажмите, чтобы убрать реакцию'
                              : 'Нажмите, чтобы поддержать реакцию'
                          }
                        >
                          <span>{item.emoji}</span>
                          <span className="text-[11px] tabular-nums">{item.count}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </React.Fragment>
            );
          })
        )}
        {activeChatTypingUsers.length > 0 && (
          <div className="flex items-end gap-2 mt-2.5">
            {activeChat.type !== 'direct' && (
              <div className="w-7 shrink-0">
                <Avatar
                  src={
                    usersDirectory.find(u => u.uid === activeChatTypingUsers[0].userId)?.avatarUrl
                  }
                  name={activeChatTypingUsers[0].displayName}
                  className="w-7 h-7 rounded-full border border-[#E1E3E6]"
                />
              </div>
            )}
            <div className="rounded-2xl rounded-bl-[4px] px-3.5 py-2 bg-white border border-[#E1E3E6] shadow-2xs inline-flex items-center gap-2">
              <TypingIndicatorText
                typingUsers={activeChatTypingUsers}
                isDirect={activeChat.type === 'direct'}
                showPrefix={activeChat.type !== 'direct'}
                className="text-xs font-medium text-[#0077FF]"
              />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Floating Scroll to Bottom Button */}
      {showScrollBottom && (
        <button
          type="button"
          onClick={() => scrollMessagesToBottom('smooth')}
          className="absolute bottom-[78px] right-4 md:bottom-20 md:right-6 z-20 w-11 h-11 md:w-10 md:h-10 rounded-full bg-white/95 backdrop-blur-md border border-[#E1E3E6] text-[#0077FF] shadow-md hover:bg-[#F7F8FA] flex items-center justify-center cursor-pointer transition-transform active:scale-95"
          title="Вниз к последним сообщениям"
          aria-label="Вниз к последним сообщениям"
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      )}

      {/* Input Bottom Bar */}
      <div className="w-full min-w-0 shrink-0 px-2.5 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] md:px-4 md:pt-2.5 md:pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white/90 backdrop-blur-md border-t border-[#ECEFF4] relative z-20">
        {pendingMediaFiles.length > 0 && (
          <div className="mb-2.5 p-2 rounded-2xl bg-[#F7F9FC] border border-[#ECEFF4] space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-[#18191C] px-1">
              <span>Выбрано файлов: {pendingMediaFiles.length} / 10</span>
              <button
                type="button"
                onClick={() => {
                  pendingMediaFiles.forEach(item => {
                    try {
                      URL.revokeObjectURL(item.previewUrl);
                    } catch {
                      // ignore
                    }
                  });
                  setPendingMediaFiles([]);
                }}
                className="text-[#E64646] hover:underline cursor-pointer"
              >
                Очистить все
              </button>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {pendingMediaFiles.map((item, idx) => (
                <div key={item.id} className="relative w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-black border border-[#E1E3E6]">
                  {item.type === 'video' ? (
                    <video src={item.previewUrl} className="w-full h-full object-cover" muted />
                  ) : (
                    <img src={item.previewUrl} alt={`Выбранное фото ${idx + 1}`} className="w-full h-full object-cover" />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(item.previewUrl);
                      setPendingMediaFiles(prev => prev.filter(x => x.id !== item.id));
                    }}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center cursor-pointer shadow-sm"
                    title="Удалить файл"
                  >
                    <X className="w-3 h-3" />
                  </button>
                  <span className="absolute bottom-1 left-1 bg-black/60 text-white text-[9px] px-1 rounded font-mono">
                    {idx + 1}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        {pendingOutboxCount > 0 && (
          <div className="mb-2 px-3 py-1.5 rounded-2xl bg-amber-50/95 border border-amber-200/80 flex items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2 min-w-0">
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="truncate font-medium">
                {!isOnline
                  ? `Нет сети · в очереди ${pendingOutboxCount} сообщ.`
                  : `В очереди отправки: ${pendingOutboxCount}`}
              </span>
            </div>
            {isOnline && (
              <button
                type="button"
                disabled={isSyncingOutbox}
                onClick={() => void syncOfflineOutboxNow()}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100/70 border border-amber-300/70 text-[11px] font-semibold text-[#0077FF] cursor-pointer disabled:opacity-50 shrink-0 flex items-center gap-1"
              >
                <RotateCcw className={`w-3 h-3 ${isSyncingOutbox ? 'animate-spin' : ''}`} />
                <span>{isSyncingOutbox ? 'Отправка…' : 'Отправить сейчас'}</span>
              </button>
            )}
          </div>
        )}
        {replyingToMessage && (
          <div className="mb-2 px-3 py-2 rounded-2xl bg-[#F7F9FC] border border-[#ECEFF4] flex items-center justify-between gap-2 text-xs text-[#18191C]">
            <div className="flex items-center gap-2 min-w-0">
              <Reply className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
              <div className="truncate">
                <span className="font-semibold text-[#0077FF] mr-1.5">
                  Ответ {replyingToMessage.senderName}:
                </span>
                <span className="text-[#626D7A]">
                  {getMessageReplyPreviewText(replyingToMessage)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReplyingToMessage(null)}
              className="p-1 text-[#717B8C] hover:text-[#18191C] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {editingMessage && (
          <div className="mb-2 px-3 py-2 rounded-2xl bg-[#F7F9FC] border border-[#ECEFF4] flex items-center justify-between gap-2 text-xs text-[#18191C]">
            <div className="flex items-center gap-2 min-w-0">
              <Pencil className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
              <span className="truncate text-[#626D7A]">
                Редактирование: <span className="text-[#18191C] font-medium">{editingMessage.content}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingMessage(null);
                setInputText('');
              }}
              className="p-1 text-[#717B8C] hover:text-[#18191C] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {!isMember && activeChat.visibility === 'public' ? (
          <div className="flex items-center justify-between py-1 gap-3">
            <span className="text-xs text-[#717B8C] truncate">
              {publicRequestStatusMsg ||
                (activeChat.joinByRequest
                  ? 'Подайте заявку, чтобы вступить'
                  : 'Подпишитесь, чтобы участвовать в этом чате')}
            </span>
            <button
              type="button"
              disabled={publicRequestSending}
              onClick={async () => {
                if (!activeChat.joinByRequest) {
                  await joinPublicChat(activeChat);
                  return;
                }
                setPublicRequestSending(true);
                try {
                  const preview = await resolveChatInvitePreview({
                    codeOrUrl: activeChat.inviteCode || activeChat.chatId,
                    localChatHint: activeChat,
                    currentUid: profile?.uid,
                    hasCloudAuth,
                  });
                  const res = await submitInviteJoinOrRequest({
                    invite: preview.invite,
                    profile,
                    hasCloudAuth,
                  });
                  if (res.mode === 'requested') {
                    setPublicRequestStatusMsg('Заявка отправлена администратору');
                  } else {
                    await refreshPageDataNow({ force: true });
                  }
                } catch (err: any) {
                  setPublicRequestStatusMsg(err?.message || 'Не удалось отправить заявку');
                } finally {
                  setPublicRequestSending(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              {publicRequestSending
                ? 'Отправка...'
                : activeChat.joinByRequest
                ? 'Подать заявку'
                : 'Подписаться'}
            </button>
          </div>
        ) : blockedOtherUser ? (
          <div className="flex items-center justify-between text-xs text-red-600 bg-red-50 border border-red-200 px-4 py-2 rounded-2xl">
            <span>Вы заблокировали этого пользователя</span>
            {otherUser && (
              <button
                type="button"
                onClick={() => unblockUser(otherUser.uid)}
                className="px-3 py-1 rounded-xl bg-red-100 hover:bg-red-200 text-red-700 font-semibold cursor-pointer"
              >
                Разблокировать
              </button>
            )}
          </div>
        ) : !canPostInChannel ? (
          <div className="text-center py-2 text-xs text-[#717B8C]">
            Только авторы и администраторы канала могут публиковать сообщения
          </div>
        ) : isRecordingVoice ? (
          <div className="flex items-center justify-between bg-red-50 border border-red-200 rounded-2xl px-4 py-2">
            <div className="flex items-center gap-2.5 text-red-600 text-xs font-mono tabular-nums">
              <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-ping" />
              <span>Запись голосового: 0:{recordingSeconds.toString().padStart(2, '0')}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => stopAndSendRecording(true)}
                className="px-3 py-1.5 rounded-xl bg-white text-[#2C3138] text-xs cursor-pointer hover:bg-[#F3F5F8]"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => stopAndSendRecording(false)}
                className="px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Отправить</span>
              </button>
            </div>
          </div>
        ) : isSystemSecurityChat ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={securityBusyAction === 'audit'}
                onClick={async () => {
                  if (!profile?.uid) return;
                  setSecurityBusyAction('audit');
                  try {
                    await sendSecurityEventNotification(profile.uid, {
                      type: 'audit',
                      summary: {
                        hasPin: Boolean(
                          privateData?.pinHash && privateData?.twoFactorEnabled !== false
                        ),
                        qr6CodeEnabled: Boolean(privateData?.qr6CodeEnabled),
                        isCloudSession,
                        emailVerified: Boolean(isCloudSession && !isEmailVerificationPending),
                        activeSessionsCount: userSessions.length,
                      },
                    });
                  } finally {
                    setSecurityBusyAction(null);
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Проверить защиту</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('settings');
                  window.dispatchEvent(
                    new CustomEvent('mender:profile-section', { detail: 'password_2fa' })
                  );
                }}
                className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E7ECF4] text-[#18191C] text-xs font-semibold cursor-pointer"
              >
                Тумблеры защиты и 6-код
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('settings');
                  window.dispatchEvent(
                    new CustomEvent('mender:profile-section', { detail: 'sessions' })
                  );
                }}
                className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E7ECF4] text-[#18191C] text-xs font-semibold cursor-pointer"
              >
                Устройства ({Math.max(1, userSessions.length)})
              </button>
              <button
                type="button"
                disabled={securityBusyAction === 'test'}
                onClick={async () => {
                  if (!profile?.uid) return;
                  setSecurityBusyAction('test');
                  try {
                    await sendSystemLoginSecurityNotification(profile.uid);
                  } finally {
                    setSecurityBusyAction(null);
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E7ECF4] text-[#18191C] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                Тест уведомления
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!profile?.uid) return;
                  void clearSecurityMessagesLocal(profile.uid);
                }}
                className="px-2.5 py-1.5 rounded-xl text-[#717B8C] hover:text-[#E64646] hover:bg-[#FEF2F2] text-xs font-medium cursor-pointer"
              >
                Очистить
              </button>
            </div>
            <form onSubmit={handleSendText} className="w-full min-w-0 flex items-center gap-1.5">
              <input
                ref={textInputRef}
                type="text"
                value={inputText}
                onChange={e => setInputText(e.target.value)}
                placeholder="Команда («статус», «код <ваш 6-код>») — просто слово «код» защищено от взлома…"
                className="flex-1 min-w-0 h-10 bg-[#F3F5F8] focus:bg-white border border-transparent focus:border-[#0077FF]/45 rounded-2xl py-2 px-4 text-[#18191C] placeholder-[#828C9D] text-[16px] md:text-[14px] focus:outline-none focus:ring-2 focus:ring-[#0077FF]/10 transition-all"
              />
              <button
                type="submit"
                disabled={!inputText.trim()}
                className="w-10 h-10 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-35 text-white transition-all active:scale-95 cursor-pointer shrink-0 flex items-center justify-center"
                title="Отправить команду"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        ) : isSystemChannelsChat ? (
          <div className="flex items-center justify-between gap-3 py-1">
            <span className="text-xs text-[#717B8C]">
              Официальный бот для передачи прав владельца и уведомлений каналов и групп
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('channels')}
              className="px-3.5 py-2 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Crown className="w-3.5 h-3.5" />
              <span>Каналы и группы</span>
            </button>
          </div>
        ) : (
          <>
            {showAttachmentsMenu && (
              <div
                onClick={e => e.stopPropagation()}
                className="absolute bottom-full mb-2 left-2.5 sm:left-4 bg-white border border-[#ECEFF4] rounded-2xl p-1.5 shadow-xl flex flex-col gap-0.5 z-30 w-60 max-w-[calc(100vw-20px)]"
              >
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium text-[#18191C] hover:bg-[#F3F5F8] transition-colors cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-[#0077FF]" />
                  <span>Фото или видео</span>
                </button>
                <button
                  type="button"
                  onClick={startVoiceRecording}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium text-[#18191C] hover:bg-[#F3F5F8] transition-colors cursor-pointer"
                >
                  <Mic className="w-4 h-4 text-[#4BB34B]" />
                  <span>Голосовое сообщение</span>
                </button>
                <button
                  type="button"
                  onClick={startVideoCircleRecording}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium text-[#18191C] hover:bg-[#F3F5F8] transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-[#0077FF]" />
                  <span>Видеокружочек</span>
                </button>
                <button
                  type="button"
                  onClick={() => docInputRef.current?.click()}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium text-[#18191C] hover:bg-[#F3F5F8] transition-colors cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-[#8B5CF6]" />
                  <span>Документ или файл</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAttachmentsMenu(false);
                    setShowStickerStudio(true);
                  }}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium text-[#18191C] hover:bg-[#F3F5F8] transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-[#0077FF]" />
                  <span>Создать свой стикер</span>
                </button>
              </div>
            )}

            {showEmojiPicker && (
              <div className="absolute bottom-full mb-2 right-2.5 sm:right-14 z-30 max-w-[calc(100vw-20px)]">
                <ChatEmojiPicker
                  userId={profile?.uid || 'default'}
                  onSelect={emoji => {
                    setInputText(prev => {
                      const nextVal = `${prev}${emoji}`;
                      if (!editingMessage && activeChat?.chatId) {
                        saveChatDraft(profile?.uid, activeChat.chatId, nextVal);
                      }
                      return nextVal;
                    });
                    textInputRef.current?.focus();
                  }}
                  onClose={() => setShowEmojiPicker(false)}
                  customStickers={customStickers}
                  onSelectSticker={handleSendSticker}
                  onSelectGif={handleSendGif}
                  onOpenStickerStudio={() => {
                    setShowEmojiPicker(false);
                    setShowStickerStudio(true);
                  }}
                  onDeleteCustomSticker={deleteCustomSticker}
                />
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              onChange={handleFileChange}
              className="hidden"
            />
            <input
              ref={docInputRef}
              type="file"
              accept="*/*"
              onChange={handleDocFileChange}
              className="hidden"
            />

            <form onSubmit={handleSendText} className="w-full min-w-0 flex items-center gap-1.5">
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  setShowEmojiPicker(false);
                  setShowAttachmentsMenu(prev => !prev);
                }}
                disabled={uploadingMedia}
                className="w-10 h-10 md:w-9.5 md:h-9.5 rounded-xl text-[#717B8C] hover:text-[#0077FF] hover:bg-[#F3F5F8] transition-colors cursor-pointer shrink-0 flex items-center justify-center"
                title="Прикрепить фото, видео, голосовое или кружочек"
                aria-label="Прикрепить вложение"
              >
                {uploadingMedia ? (
                  <Loader2 className="w-5 h-5 animate-spin text-[#0077FF]" />
                ) : (
                  <Paperclip className="w-5 h-5 md:w-4.5 md:h-4.5" />
                )}
              </button>

              <div className="flex-1 min-w-0 relative flex items-center">
                <input
                  ref={textInputRef}
                  type="text"
                  value={inputText}
                  onChange={e => {
                    const nextVal = e.target.value;
                    setInputText(nextVal);
                    if (!editingMessage && activeChat?.chatId) {
                      saveChatDraft(profile?.uid, activeChat.chatId, nextVal);
                    }
                    notifyTypingActivity(nextVal.trim().length > 0);
                  }}
                  onBlur={() => stopTypingNow()}
                  onPaste={handleComposerPaste}
                  placeholder={
                    editingMessage
                      ? 'Изменить текст сообщения…'
                      : replyingToMessage
                      ? `Ответить ${replyingToMessage.senderName}…`
                      : 'Написать сообщение…'
                  }
                  className="w-full min-w-0 h-11 md:h-10 bg-[#F3F5F8] focus:bg-white border border-transparent focus:border-[#0077FF]/45 rounded-2xl py-2 pl-4 pr-11 text-[#18191C] placeholder-[#828C9D] text-[16px] md:text-sm focus:outline-none focus:ring-2 focus:ring-[#0077FF]/10 transition-all"
                />
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setShowAttachmentsMenu(false);
                    setShowEmojiPicker(prev => !prev);
                  }}
                  className={`absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 md:w-7 md:h-7 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                    showEmojiPicker
                      ? 'text-[#0077FF] bg-[#EBF3FF]'
                      : 'text-[#717B8C] hover:text-[#0077FF]'
                  }`}
                  title="Эмодзи и стикеры"
                  aria-label="Эмодзи и стикеры"
                >
                  <Smile className="w-4.5 h-4.5 md:w-4 md:h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={startVoiceRecording}
                className="hidden sm:flex w-9.5 h-9.5 rounded-xl text-[#717B8C] hover:text-[#0077FF] hover:bg-[#F3F5F8] transition-colors cursor-pointer shrink-0 items-center justify-center"
                title="Записать голосовое сообщение"
                aria-label="Записать голосовое сообщение"
              >
                <Mic className="w-4.5 h-4.5" />
              </button>

              <button
                type="button"
                onClick={startVideoCircleRecording}
                className="hidden sm:flex w-9.5 h-9.5 rounded-xl text-[#717B8C] hover:text-[#0077FF] hover:bg-[#F3F5F8] transition-colors cursor-pointer shrink-0 items-center justify-center"
                title="Записать видеокружочек"
                aria-label="Записать видеокружочек"
              >
                <Camera className="w-4.5 h-4.5" />
              </button>

              <button
                type="submit"
                disabled={(!inputText.trim() && pendingMediaFiles.length === 0) || uploadingMedia}
                className="w-11 h-11 md:w-9.5 md:h-9.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-35 text-white transition-all active:scale-95 cursor-pointer shrink-0 flex items-center justify-center"
                title={editingMessage ? 'Сохранить' : 'Отправить'}
                aria-label={editingMessage ? 'Сохранить' : 'Отправить'}
              >
                {editingMessage ? <Check className="w-5 h-5 md:w-4.5 md:h-4.5" /> : <Send className="w-5 h-5 md:w-4.5 md:h-4.5" />}
              </button>
            </form>
          </>
        )}
      </div>

      {/* Modular Info Drawer with Shared Media Gallery */}
      {showInfoDrawer && (
        <ChatInfoDrawer
          activeChat={activeChat}
          otherUser={otherUser}
          blockedOtherUser={blockedOtherUser}
          myUid={profile?.uid}
          activeChatMembers={activeChatMembers}
          candidateUsersToAdd={candidateUsersToAdd}
          messages={visibleMessages}
          canManageMembers={canManageMembers}
          isOwnerOrAdmin={isOwnerOrAdmin}
          initialModal={drawerInitialModal}
          onClose={() => {
            setShowInfoDrawer(false);
            setDrawerInitialModal(null);
          }}
          onOpenUserProfile={openUserProfile}
          onStartCall={async (type, targetChat) => {
            setRecordingError(null);
            try {
              await startCall(type, targetChat);
            } catch (err: any) {
              setRecordingError(err?.message || 'Не удалось начать звонок.');
            }
          }}
          onOpenWallpaperModal={() => setShowWallpaperModal(true)}
          onTogglePinChat={togglePinChat}
          onToggleMuteChat={toggleMuteChat}
          onToggleArchiveChat={toggleArchiveChat}
          onDeleteChatForMe={deleteChatForMe}
          onDeleteChatForBoth={deleteChatForBoth}
          onBlockToggle={(uid, currentlyBlocked) =>
            currentlyBlocked ? unblockUser(uid) : blockUser(uid)
          }
          onOpenReportModal={() => setShowReportModal(true)}
          onOpenSearchInChat={() => {
            setIsSearchingChat(true);
            setTimeout(() => searchInputRef.current?.focus(), 60);
          }}
          onOpenLightbox={url => setLightboxImageUrl(url)}
          onAddMember={addMemberToChat}
          onUpdateMemberRole={updateMemberRole}
          onRemoveMember={removeMemberFromChat}
        />
      )}

      {/* Photo Lightbox Modal */}
      {lightboxImageUrl && (
        <div
          onClick={() => setLightboxImageUrl(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="absolute top-4 right-4 flex items-center gap-2">
            <a
              href={lightboxImageUrl}
              download="mender-image.jpg"
              onClick={async e => {
                e.stopPropagation();
                if (isElectronApp()) {
                  e.preventDefault();
                  try {
                    const res = await fetch(lightboxImageUrl);
                    const blob = await res.blob();
                    await saveBlobOnDesktopOrBrowser(blob, `mender-image-${Date.now()}.jpg`);
                  } catch {
                    // ignore fetch error
                  }
                }
              }}
              className="p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer transition-colors"
              title="Скачать изображение"
            >
              <Download className="w-5 h-5" />
            </a>
            <button
              type="button"
              onClick={() => setLightboxImageUrl(null)}
              className="p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer transition-colors"
              title="Закрыть"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={lightboxImageUrl}
            alt="Просмотр фото"
            onClick={e => e.stopPropagation()}
            className="max-w-full max-h-[88vh] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}

      {/* Report Modal */}
      {showReportModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl p-6 text-[#19191A] shadow-xl">
            <h4 className="text-base font-bold mb-1.5">Отправить жалобу</h4>
            <p className="text-xs text-[#818C99] mb-4">
              Укажите причину обращения для проверки модерацией.
            </p>
            {reportSubmitted ? (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium text-center">
                Жалоба успешно отправлена!
              </div>
            ) : (
              <form onSubmit={handleReportSubmit} className="space-y-4">
                <textarea
                  value={reportReason}
                  onChange={e => setReportReason(e.target.value)}
                  placeholder="Опишите причину жалобы..."
                  rows={3}
                  className="w-full bg-[#F2F3F5] border border-[#DCE1E6] rounded-xl p-3 text-xs text-[#19191A] focus:outline-none focus:border-[#0077FF] focus:bg-white"
                  required
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReportModal(false)}
                    className="px-4 py-2 rounded-lg text-xs text-[#656565] hover:bg-[#EDEFEF] cursor-pointer"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
                  >
                    Отправить жалобу
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Wallpaper Modal for this chat */}
      {showWallpaperModal && (
        <WallpaperStudioModal
          onClose={() => setShowWallpaperModal(false)}
          targetChatId={activeChat.chatId}
          targetChatName={activeChat.name}
        />
      )}

      {/* Context Menu */}
      {contextMenu && (
        <div
          className="fixed inset-0 z-50"
          onClick={() => setContextMenu(null)}
          onContextMenu={e => {
            e.preventDefault();
            setContextMenu(null);
          }}
        >
          <div
            style={{ top: contextMenu.y, left: contextMenu.x }}
            onClick={e => e.stopPropagation()}
            className="fixed w-60 bg-white border border-[#E1E3E6] rounded-2xl shadow-xl p-2 text-[#19191A] space-y-1"
          >
            {/* Quick Reactions */}
            {chatReactionPolicy.enabled && chatReactionPolicy.emojis.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 px-1.5 py-1.5 bg-[#F2F3F5] rounded-xl border border-[#E1E3E6] mb-1 max-h-28 overflow-y-auto">
                {chatReactionPolicy.emojis.map(emoji => {
                  const ctxSummary = getMessageReactionSummary(
                    contextMenu.msg,
                    profile?.uid,
                    messageLikesByMe[contextMenu.msg.messageId],
                    messageReactions[contextMenu.msg.messageId]
                  );
                  const isSelected = ctxSummary.some(
                    item => item.emoji === emoji && item.reactedByMe
                  );

                  return (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        const targetMsg = contextMenu.msg;
                        setContextMenu(null);
                        void reactToMessage(targetMsg, emoji).catch(err =>
                          setRecordingError(
                            formatFirestoreErrorForUser(err, 'Не удалось поставить реакцию.')
                          )
                        );
                      }}
                      className={`w-7 h-7 rounded-lg flex items-center justify-center text-base hover:scale-125 transition-transform cursor-pointer ${
                        isSelected ? 'bg-[#0077FF]/20 ring-1 ring-[#0077FF]' : 'hover:bg-white'
                      }`}
                    >
                      {emoji}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                handleStartReplyMessage(contextMenu.msg);
                setContextMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#19191A] hover:bg-[#F2F3F5] hover:text-[#0077FF] transition-colors cursor-pointer"
            >
              <Reply className="w-4 h-4 text-[#0077FF] shrink-0" />
              <span>Ответить</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setForwardingMessage(contextMenu.msg);
                setContextMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#19191A] hover:bg-[#F2F3F5] hover:text-[#0077FF] transition-colors cursor-pointer"
            >
              <Forward className="w-4 h-4 text-[#0077FF] shrink-0" />
              <span>Переслать</span>
            </button>

            {(activeChat.type === 'direct' || isOwnerOrAdmin || isModerator) && (
              <button
                type="button"
                onClick={() => {
                  const targetMsg = contextMenu.msg;
                  setContextMenu(null);
                  void handlePinMessage(targetMsg);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#19191A] hover:bg-[#F2F3F5] hover:text-[#0077FF] transition-colors cursor-pointer"
              >
                {pinnedMessageId === contextMenu.msg.messageId ? (
                  <>
                    <PinOff className="w-4 h-4 text-[#0077FF] shrink-0" />
                    <span>Открепить</span>
                  </>
                ) : (
                  <>
                    <Pin className="w-4 h-4 text-[#0077FF] shrink-0" />
                    <span>Закрепить</span>
                  </>
                )}
              </button>
            )}

            {contextMenu.msg.senderId === profile?.uid &&
              !contextMenu.msg.transferId &&
              ['text', 'image', 'video', 'file'].includes(contextMenu.msg.type) && (
                <button
                  type="button"
                  onClick={() => {
                    handleStartEditMessage(contextMenu.msg);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#19191A] hover:bg-[#F2F3F5] hover:text-[#0077FF] transition-colors cursor-pointer"
                >
                  <Pencil className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>Изменить</span>
                </button>
              )}

            <div className="my-1 border-t border-[#E1E3E6]" />

            <button
              type="button"
              onClick={async () => {
                const targetMsg = contextMenu.msg;
                setContextMenu(null);
                try {
                  await deleteMessageForMe(targetMsg);
                } catch (err: any) {
                  setRecordingError(
                    formatFirestoreErrorForUser(err, 'Не удалось удалить сообщение у себя.')
                  );
                }
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#818C99] hover:bg-[#F2F3F5] hover:text-[#19191A] transition-colors cursor-pointer"
            >
              <EyeOff className="w-4 h-4 text-[#818C99] shrink-0" />
              <span>Удалить у себя</span>
            </button>

            {(contextMenu.msg.senderId === profile?.uid ||
              isOwnerOrAdmin ||
              isModerator ||
              activeChat.type === 'direct') && (
              <button
                type="button"
                onClick={async () => {
                  const targetMsgId = contextMenu.msg.messageId;
                  setContextMenu(null);
                  try {
                    await deleteMessageForEveryone(targetMsgId);
                  } catch (err: any) {
                    setRecordingError(
                      formatFirestoreErrorForUser(err, 'Не удалось удалить сообщение у всех.')
                    );
                  }
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4 text-red-600 shrink-0" />
                <span>Удалить у всех</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Forward Message Modal */}
      {forwardingMessage && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
          onClick={() => setForwardingMessage(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-t-3xl sm:rounded-2xl p-4 sm:p-5 text-[#19191A] shadow-xl space-y-4 max-h-[85dvh] flex flex-col"
          >
            <div className="flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Forward className="w-4 h-4 text-[#0077FF]" />
                <h4 className="text-sm font-bold text-[#19191A]">Переслать сообщение</h4>
              </div>
              <button
                type="button"
                onClick={() => setForwardingMessage(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 rounded-xl bg-[#F5F6F8] border border-[#E1E3E6] text-xs text-[#2C3138] truncate shrink-0">
              {getMessageReplyPreviewText(forwardingMessage)}
            </div>

            <div className="flex-1 max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {chats.map((c: Chat) => (
                <button
                  key={c.chatId}
                  type="button"
                  onClick={async () => {
                    const targetMsg = forwardingMessage;
                    setForwardingMessage(null);
                    await forwardMessageToTarget(targetMsg, c);
                  }}
                  className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      src={c.avatarUrl}
                      name={c.name}
                      isSystemSecurity={
                        c.peerUserId === 'mender_security_bot' ||
                        c.chatId.startsWith('chat_system_security_') ||
                        c.name === 'Mender Безопасность'
                      }
                      className="w-9 h-9 rounded-full border border-[#E1E3E6] shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#19191A] truncate">{c.name}</div>
                      <div className="text-[10px] text-[#818C99] truncate">
                        {c.type === 'direct' ? 'Личный чат' : c.type === 'group' ? 'Беседа' : 'Сообщество'}
                      </div>
                    </div>
                  </div>
                  <span className="px-2.5 py-1.5 rounded-lg bg-[#0077FF] text-white text-[11px] font-semibold shrink-0">
                    Отправить
                  </span>
                </button>
              ))}

              {usersDirectory
                .filter(u => u.uid !== profile?.uid && !isUserBlocked(u.uid))
                .map(userObj => (
                  <button
                    key={userObj.uid}
                    type="button"
                    onClick={async () => {
                      const targetMsg = forwardingMessage;
                      setForwardingMessage(null);
                      await forwardMessageToTarget(targetMsg, userObj);
                    }}
                    className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        src={userObj.avatarUrl}
                        name={userObj.displayName}
                        className="w-9 h-9 rounded-full border border-[#E1E3E6] shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#19191A] truncate">
                          {userObj.displayName}
                        </div>
                        <div className="text-[10px] text-[#818C99] truncate">
                          @{userObj.username}
                        </div>
                      </div>
                    </div>
                    <span className="px-2.5 py-1.5 rounded-lg bg-[#E5EBF1] text-[#0077FF] text-[11px] font-semibold shrink-0">
                      В личку
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {showStickerStudio && (
        <StickerStudioModal
          onClose={() => setShowStickerStudio(false)}
          onStickerCreatedAndSend={handleSendSticker}
        />
      )}

      {showLeaveModal && activeChat.type !== 'direct' && (
        <LeaveChatModal
          chatId={activeChat.chatId}
          chatName={activeChat.name}
          chatType={activeChat.type === 'channel' ? 'channel' : 'group'}
          isOwner={Boolean(profile?.uid && activeChat.ownerId === profile.uid)}
          onClose={() => setShowLeaveModal(false)}
          onLeft={() => {
            setShowLeaveModal(false);
            setShowInfoDrawer(false);
          }}
        />
      )}

      {leaveTransferModalChat && (
        <LeaveChatModal
          chatId={leaveTransferModalChat.chatId}
          chatName={leaveTransferModalChat.name}
          chatType={leaveTransferModalChat.type}
          isOwner={true}
          initialStep="transfer"
          onClose={() => setLeaveTransferModalChat(null)}
          onLeft={() => setLeaveTransferModalChat(null)}
        />
      )}

      {/* Join Requests Review Modal */}
      {showJoinRequestsModal &&
        activeChat.type !== 'direct' &&
        !isSystemChat &&
        canManageMembers && (
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
            onClick={() => setShowJoinRequestsModal(false)}
          >
            <div
              onClick={e => e.stopPropagation()}
              className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-t-3xl sm:rounded-2xl p-5 text-[#19191A] shadow-2xl space-y-4 max-h-[85dvh] flex flex-col"
            >
              <div className="flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                    <UserCheck className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[#19191A] truncate">
                      Заявки на вступление
                    </h4>
                    <p className="text-[11px] text-[#818C99] truncate">
                      {activeChat.name} · {pendingJoinRequests.length} ожидают
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={loadingJoinRequests}
                    onClick={() => void refreshPendingJoinRequests()}
                    className="p-2 rounded-xl bg-[#F3F5F8] hover:bg-[#E7ECF4] text-[#0077FF] cursor-pointer disabled:opacity-50"
                    title="Обновить список заявок"
                  >
                    <RefreshCw
                      className={`w-4 h-4 ${loadingJoinRequests ? 'animate-spin' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowJoinRequestsModal(false)}
                    className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
                    title="Закрыть"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Privacy / join-by-request quick toggle */}
              {activeChat.visibility === 'private' && (
                <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-start gap-2 min-w-0">
                    <Lock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#19191A]">
                        Принимать по заявкам
                      </div>
                      <div className="text-[10px] text-[#818C99]">
                        {activeChat.joinByRequest !== false
                          ? 'Включено: участники ждут вашего одобрения'
                          : 'Выключено: вход по QR/ссылке сразу'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={activeChat.joinByRequest !== false}
                    disabled={togglingJoinByReq}
                    onClick={async () => {
                      if (togglingJoinByReq) return;
                      setTogglingJoinByReq(true);
                      setJoinReqFeedback(null);
                      try {
                        const nextVal = activeChat.joinByRequest === false;
                        await updateChatAccessSettings({
                          chat: activeChat,
                          visibility: 'private',
                          joinByRequest: nextVal,
                          currentUid: profile?.uid,
                          members: activeChatMembers,
                          hasCloudAuth,
                        });
                        setJoinReqFeedback(
                          nextVal
                            ? 'Режим «Принимать по заявкам» включён'
                            : 'Вход по QR/ссылке теперь без одобрения'
                        );
                      } catch (err: any) {
                        setJoinReqFeedback(err?.message || 'Не удалось обновить настройку');
                      } finally {
                        setTogglingJoinByReq(false);
                      }
                    }}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-60 ${
                      activeChat.joinByRequest !== false ? 'bg-[#0077FF]' : 'bg-[#9CA3AF]'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        activeChat.joinByRequest !== false ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )}

              {joinReqFeedback && (
                <div className="text-xs font-medium px-3 py-2 rounded-xl bg-[#EBF3FF] text-[#0077FF] shrink-0">
                  {joinReqFeedback}
                </div>
              )}

              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                {loadingJoinRequests && pendingJoinRequests.length === 0 ? (
                  <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[#818C99]">
                    <Loader2 className="w-5 h-5 text-[#0077FF] animate-spin" />
                    <span>Загрузка заявок...</span>
                  </div>
                ) : pendingJoinRequests.length === 0 ? (
                  <div className="py-8 px-4 text-center rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2">
                    <UserCheck className="w-8 h-8 text-[#0077FF] mx-auto" />
                    <div className="text-xs font-bold text-[#19191A]">
                      Нет ожидающих заявок
                    </div>
                    <p className="text-[11px] text-[#818C99] leading-relaxed">
                      Поделитесь QR-кодом или пригласительной ссылкой. Когда пользователь отправит запрос, здесь появятся кнопки «Принять» и «Отклонить».
                    </p>
                  </div>
                ) : (
                  pendingJoinRequests.map(req => (
                    <div
                      key={req.requestId}
                      className="p-3 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={
                              req.avatarUrl ||
                              `https://ui-avatars.com/api/?name=${encodeURIComponent(
                                req.displayName
                              )}&background=6366f1&color=fff&bold=true`
                            }
                            alt={req.displayName}
                            className="w-10 h-10 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[#19191A] truncate">
                              {req.displayName}
                            </div>
                            <div className="text-[11px] text-[#818C99] truncate">
                              {req.username ? `@${req.username} · ` : ''}
                              {new Date(req.createdAtMs || Date.now()).toLocaleTimeString('ru-RU', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          </div>
                        </div>
                      </div>

                      {req.message && (
                        <div className="text-xs text-[#656565] bg-white border border-[#E1E3E6] px-3 py-2 rounded-xl italic">
                          «{req.message}»
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={reviewingJoinReqId === req.requestId}
                          onClick={async () => {
                            setReviewingJoinReqId(req.requestId);
                            setJoinReqFeedback(null);
                            try {
                              await reviewJoinRequestAction({
                                requestObj: req,
                                chat: activeChat,
                                decision: 'approve',
                                currentUid: profile?.uid,
                                hasCloudAuth,
                              });
                              setPendingJoinRequests(prev =>
                                prev.filter(item => item.requestId !== req.requestId)
                              );
                              setJoinReqFeedback(`${req.displayName} принят(а)`);
                            } catch (err: any) {
                              setJoinReqFeedback(err?.message || 'Ошибка одобрения');
                            } finally {
                              setReviewingJoinReqId(null);
                            }
                          }}
                          className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Принять</span>
                        </button>
                        <button
                          type="button"
                          disabled={reviewingJoinReqId === req.requestId}
                          onClick={async () => {
                            setReviewingJoinReqId(req.requestId);
                            setJoinReqFeedback(null);
                            try {
                              await reviewJoinRequestAction({
                                requestObj: req,
                                chat: activeChat,
                                decision: 'reject',
                                currentUid: profile?.uid,
                                hasCloudAuth,
                              });
                              setPendingJoinRequests(prev =>
                                prev.filter(item => item.requestId !== req.requestId)
                              );
                              setJoinReqFeedback(`Заявка от ${req.displayName} отклонена`);
                            } catch (err: any) {
                              setJoinReqFeedback(err?.message || 'Ошибка отклонения');
                            } finally {
                              setReviewingJoinReqId(null);
                            }
                          }}
                          className="py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Отклонить</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="pt-2 border-t border-[#E1E3E6] flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setShowJoinRequestsModal(false);
                    setShowInfoDrawer(true);
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  <span>QR-код и настройки доступа</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowJoinRequestsModal(false)}
                  className="py-2.5 px-4 rounded-xl bg-[#F3F5F8] hover:bg-[#E7ECF4] text-[#19191A] text-xs font-semibold cursor-pointer"
                >
                  Закрыть
                </button>
              </div>
            </div>
          </div>
        )}

      {showGiftModal && activeChat.type === 'direct' && otherUser && (
        <SendGiftModal
          chatId={activeChat.chatId}
          recipientId={otherUser.uid}
          recipientName={otherUser.displayName}
          onClose={() => setShowGiftModal(false)}
          onSent={() => {
            void refreshMenderPlusInteractive();
            void refreshPageDataNow({ force: true });
          }}
        />
      )}

      {showGiveawayModal && activeChat.type !== 'direct' && (
        <CreateGiveawayModal
          chatId={activeChat.chatId}
          chatName={activeChat.name}
          onClose={() => setShowGiveawayModal(false)}
          onCreated={() => {
            void refreshMenderPlusInteractive();
            void refreshPageDataNow({ force: true });
          }}
        />
      )}
    </div>
  );
};

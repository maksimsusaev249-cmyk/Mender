import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  onSnapshot,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isRecoverableFirestoreWatchError,
  isTargetIdCollisionError,
  OperationType,
} from '../firebase';
import { useAuth } from './AuthContext';
import {
  Chat,
  ChatType,
  ChatFolder,
  ChatMember,
  Message,
  MessageType,
  TypingStatus,
  Post,
  PostMediaItem,
  PostComment,
  CommentMediaType,
  UserPublic,
  UserMembership,
  CallSession,
  CallConnectionState,
  ScreenShareOptions,
  IceCandidateDoc,
  VisibilityType,
  WallpaperConfig,
  CustomWallpaper,
  CustomSticker,
  ProfileFolder,
  MessageMediaItem,
  CallChatMessage,
} from '../types';
import { sanitizeId, deriveUidFromEmail, verifyPinHash } from '../utils/crypto';
import {
  uploadMediaFile,
  uploadPostVideoWithProgress,
  uploadWallpaperWithProgress,
  deleteStorageWallpaper,
  cacheMediaUrlForOffline,
  saveLocalMediaBlobForOffline,
  getSyncCachedMediaUrl,
  compressImageToDataUrl,
  prepareStickerDataUrl,
  isCloudHttpUrl,
  isIdbUrl,
  StorageUploadError,
} from '../utils/media';
import {
  enqueueVideoUpload,
  flushVideoUploadQueue,
  isNetworkOnlineNow,
  registerVideoUploadProcessor,
} from '../utils/videoUploadQueue';
import { migrateLegacyPosts } from '../utils/legacyIdbMigration';
import {
  OfflineOutboxMessage,
  enqueueOutboxMessage,
  listOutboxMessages,
  removeOutboxMessage,
  saveOfflineSnapshot,
  loadOfflineSnapshot,
  sanitizeForSnapshot,
  listChatDrafts,
} from '../utils/offlineSync';
import { getMenderDesktop, REMOTE_MENDER_ORIGIN } from '../utils/electron';
import { showBrowserOrNativeNotification } from '../utils/browserNotifications';
import {
  CallRingtoneId,
  NotificationToneId,
  playNotificationTone,
  startIncomingCallRingtone,
  stopIncomingCallRingtone,
  unlockCallAudioPlayback,
} from '../utils/soundEffects';
import { getActiveApiOrigin, resolveApiUrl } from '../utils/api';
import {
  getSecurityPreview,
  appendLocalSecurityMessage,
  sendSecurityBotMessage,
  sendSecurityEventNotification,
  generateSecurity6Code,
} from '../utils/securityNotifications';
import {
  generateInviteCode,
  saveLocalInviteRecord,
  updateChatAccessSettings,
  emitChatUpdatedEvent,
} from '../utils/chatInvites';
import {
  getBackendMode,
  subscribeBackendMode,
  markFirebaseLatency,
  markFirebaseFailure,
  isFirebaseDegradedError,
  relayWriteBatch,
  relayReadCollection,
} from '../utils/serverFailover';
import {
  requestNativeCallPermissions,
  syncNativeSpeakerphone,
  syncBackgroundCallPlatforms,
  subscribeNativeCallPlatformEvents,
} from '../utils/backgroundCall';
import {
  DEFAULT_QUICK_REACTIONS,
  MAX_CHAT_MAX_REACTIONS,
  normalizeMessageReactionsMap,
  resolveAvailableReactionsForChat,
} from '../utils/reactionConfig';

function readUidScopedStorageJson<T>(baseKey: string, uid: string | undefined, fallback: T): T {
  try {
    if (uid) {
      const scoped = localStorage.getItem(`${baseKey}_${uid}`);
      if (scoped !== null) return JSON.parse(scoped) as T;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function writeUidScopedStorageJson(baseKey: string, uid: string | undefined, value: unknown): void {
  if (!uid) return;
  try {
    localStorage.setItem(`${baseKey}_${uid}`, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

const FALLBACK_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
  iceCandidatePoolSize: 10,
};

async function getDynamicRtcConfig(): Promise<RTCConfiguration> {
  try {
    const idToken = await auth.currentUser?.getIdToken?.();
    if (!idToken) return FALLBACK_RTC_CONFIG;

    const res = await fetch(resolveApiUrl('/api/turn-credentials'), {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return FALLBACK_RTC_CONFIG;

    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return {
        iceServers: data.iceServers,
        iceCandidatePoolSize: 10,
      };
    }
  } catch {
    // Fallback gracefully to STUN when offline or endpoint unavailable
  }
  return FALLBACK_RTC_CONFIG;
}

function normalizeCallRoomId(callId: string): string {
  if (!callId) return '';
  const parts = callId.split('_');
  if (parts.length > 3) {
    return parts.slice(0, 3).join('_');
  }
  return callId;
}

function extractTimestampMs(ts: any, idWithTimestamp?: string): number {
  if (ts !== null && ts !== undefined) {
    if (typeof ts === 'number') {
      return Number.isFinite(ts) && ts > 0 ? ts : 0;
    }
    if (ts instanceof Date) {
      const ms = ts.getTime();
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    if (typeof ts === 'string') {
      const ms = Date.parse(ts);
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    if (typeof ts === 'object') {
      if (typeof ts.toMillis === 'function') {
        try {
          const ms = ts.toMillis();
          return Number.isFinite(ms) && ms > 0 ? ms : 0;
        } catch {
          return 0;
        }
      }
      if (typeof ts.seconds === 'number') {
        const ms = ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
        return Number.isFinite(ms) && ms > 0 ? ms : 0;
      }
      if (typeof ts._seconds === 'number') {
        const ms = ts._seconds * 1000 + Math.floor((ts._nanoseconds || 0) / 1e6);
        return Number.isFinite(ms) && ms > 0 ? ms : 0;
      }
    }
  }
  if (idWithTimestamp) {
    const match = idWithTimestamp.match(/_(\d{12,14})(?:_|$)/);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return 0;
}

function toTimestampObject(ms: number): { seconds: number; nanoseconds: number } {
  const safeMs = Math.max(0, Math.round(ms));
  return {
    seconds: Math.floor(safeMs / 1000),
    nanoseconds: (safeMs % 1000) * 1e6,
  };
}

function compareMessagesChronologically(a: Message, b: Message): number {
  const ta = extractTimestampMs(a.createdAt, a.messageId);
  const tb = extractTimestampMs(b.createdAt, b.messageId);
  if (ta !== tb) return ta - tb;
  return a.messageId.localeCompare(b.messageId);
}

function subscribeWithRecovery<T>(
  subscribeFn: (onError: (err: unknown) => void) => () => void,
  onFatalError?: (err: unknown) => void,
  maxRetries = 3
): () => void {
  let active = true;
  let retries = 0;
  let retryTimer: number | null = null;
  let currentUnsub: (() => void) | null = null;

  const start = () => {
    if (!active) return;
    currentUnsub = subscribeFn(err => {
      if (!active) return;
      if (isTargetIdCollisionError(err) || isRecoverableFirestoreWatchError(err)) {
        if (currentUnsub) {
          try {
            currentUnsub();
          } catch {
            // ignore cleanup error
          }
          currentUnsub = null;
        }
        if (retries < maxRetries) {
          retries += 1;
          retryTimer = window.setTimeout(start, 350 * retries);
        }
        return;
      }
      onFatalError?.(err);
    });
  };

  start();

  return () => {
    active = false;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (currentUnsub) {
      try {
        currentUnsub();
      } catch {
        // ignore cleanup error
      }
      currentUnsub = null;
    }
  };
}

export interface GroupCallParticipant {
  uid: string;
  displayName: string;
  avatarUrl: string;
  status: 'ringing' | 'connected' | 'ended';
  callId: string;
}

interface ChatContextType {
  usersDirectory: UserPublic[];
  chats: Chat[];
  publicChannelsAndGroups: Chat[];
  unreadCountByChat: Record<string, number>;
  unreadChatsCount: number;
  markChatAsRead: (chatId: string) => void;
  chatFolders: ChatFolder[];
  createChatFolder: (params: {
    name: string;
    icon?: string;
    chatIds?: string[];
    includeTypes?: ChatType[];
  }) => Promise<string>;
  updateChatFolder: (
    folderId: string,
    patch: {
      name?: string;
      icon?: string;
      chatIds?: string[];
      includeTypes?: ChatType[];
    }
  ) => Promise<void>;
  deleteChatFolder: (folderId: string) => Promise<void>;
  toggleChatInFolder: (folderId: string, chatId: string) => Promise<void>;
  activeChatId: string | null;
  activeChat: Chat | null;
  activeChatMembers: ChatMember[];
  messages: Message[];
  hasMoreMessages: boolean;
  loadMoreMessages: () => void;
  typingUsersByChat: Record<string, TypingStatus[]>;
  messageLikesByMe: Record<string, boolean>;
  messageReactions: Record<string, string>;
  deletedForMeMessageIds: Record<string, boolean>;
  posts: Post[];
  postLikesByMe: Record<string, boolean>;
  postComments: Record<string, PostComment[]>;
  commentLikesByMe: Record<string, boolean>;
  commentLikesCount: Record<string, number>;
  activeTab: 'chats' | 'feed' | 'people' | 'video' | 'music' | 'calls' | 'channels' | 'settings' | 'menu';
  searchQuery: string;
  // Wallpapers state & actions
  wallpaperConfigs: Record<string, WallpaperConfig>;
  customWallpapers: CustomWallpaper[];
  getEffectiveWallpaper: (chatId?: string | null) => WallpaperConfig | null;
  saveWallpaperConfig: (
    scopeId: string,
    config: Omit<WallpaperConfig, 'scopeId' | 'userId' | 'updatedAt'>
  ) => Promise<void>;
  resetWallpaperConfig: (scopeId: string) => Promise<void>;
  uploadCustomWallpaper: (
    blob: Blob,
    name: string,
    onProgress: (pct: number) => void
  ) => Promise<CustomWallpaper>;
  deleteCustomWallpaper: (wallpaper: CustomWallpaper) => Promise<void>;
  // Custom stickers state & actions
  customStickers: CustomSticker[];
  createCustomSticker: (params: {
    name: string;
    emojiTag?: string;
    packName?: string;
    imageBlobOrDataUrl: Blob | string;
  }) => Promise<CustomSticker>;
  deleteCustomSticker: (stickerId: string) => Promise<void>;
  // Call state
  activeCall: CallSession | null;
  incomingCall: CallSession | null;
  callHistory: CallSession[];
  callConnectionState: CallConnectionState;
  isCallMinimized: boolean;
  setIsCallMinimized: (minimized: boolean) => void;
  localStream: MediaStream | null;
  localCameraStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  remoteStream: MediaStream | null;
  isAudioMuted: boolean;
  isVideoMuted: boolean;
  isScreenSharing: boolean;
  isSpeakerOn: boolean;
  cameraFacingMode: 'user' | 'environment';
  availableCameras: MediaDeviceInfo[];
  selectedCameraId: string;
  availableMics: MediaDeviceInfo[];
  selectedMicId: string;
  callMicError: string | null;
  groupCallParticipants: GroupCallParticipant[];
  // Offline & Sync state
  isOnline: boolean;
  isCheckingNetwork: boolean;
  serverReachable: boolean;
  remoteOrigin: string;
  pendingOutboxCount: number;
  isSyncingOutbox: boolean;
  isAutoSyncing: boolean;
  autoSyncEnabled: boolean;
  setAutoSyncEnabled: (enabled: boolean) => void;
  lastSyncedAt: number | null;
  checkNetworkNow: () => Promise<boolean>;
  syncOfflineOutboxNow: () => Promise<void>;
  refreshPageDataNow: (opts?: { force?: boolean }) => Promise<void>;
  retryOutboxMessage: (messageId: string) => Promise<void>;
  discardOutboxMessage: (messageId: string) => Promise<void>;
  // Actions
  setActiveTab: (tab: 'chats' | 'feed' | 'people' | 'video' | 'music' | 'calls' | 'channels' | 'settings' | 'menu') => void;
  setActiveChatId: (chatId: string | null) => void;
  setSearchQuery: (q: string) => void;
  startDirectChatWithUser: (peerUser: UserPublic) => Promise<string>;
  startDirectChatByContact: (emailOrUsername: string, customName?: string) => Promise<string>;
  createGroupOrChannel: (params: {
    type: 'group' | 'channel';
    visibility: VisibilityType;
    joinByRequest?: boolean;
    name: string;
    description: string;
    memberUsers: UserPublic[];
    avatarFile?: File | null;
  }) => Promise<string>;
  updateGroupOrChannelSettings: (
    chatId: string,
    params: { visibility: VisibilityType; joinByRequest: boolean }
  ) => Promise<{ visibility: VisibilityType; joinByRequest: boolean; inviteCode: string }>;
  updateGroupOrChannelAvatar: (chatId: string, avatarFile: File) => Promise<string>;
  joinPublicChat: (chat: Chat) => Promise<void>;
  leaveChat: (chatId: string, opts?: { serverAlreadyHandled?: boolean }) => Promise<void>;
  addMemberToChat: (
    chatId: string,
    contactOrUser: UserPublic | string,
    role?: 'admin' | 'moderator' | 'member'
  ) => Promise<void>;
  updateMemberRole: (
    chatId: string,
    memberUid: string,
    newRole: 'admin' | 'moderator' | 'member'
  ) => Promise<void>;
  removeMemberFromChat: (chatId: string, memberUid: string) => Promise<void>;
  togglePinChat: (chatId: string) => Promise<void>;
  pinChatMessage: (chatId: string, messageId: string | null) => Promise<void>;
  toggleMuteChat: (chatId: string) => Promise<void>;
  toggleArchiveChat: (chatId: string) => Promise<void>;
  deleteChatForMe: (chatId: string) => Promise<void>;
  deleteChatForBoth: (chatId: string) => Promise<void>;
  setChatTyping: (chatId: string, isTyping: boolean) => Promise<void>;
  sendMessage: (params: {
    content: string;
    type?: MessageType;
    mediaBlobOrFile?: Blob | File | null;
    mediaItems?: { file: File; type: 'image' | 'video' }[];
    mediaUrl?: string;
    mediaName?: string;
    mediaSize?: number;
    duration?: number;
    replyTo?: { messageId: string; senderName: string; content: string } | null;
    forwardedFromName?: string;
  }) => Promise<void>;
  editMessage: (messageId: string, newContent: string) => Promise<void>;
  deleteMessage: (messageId: string) => Promise<void>;
  deleteMessageForMe: (msg: Message) => Promise<void>;
  deleteMessageForEveryone: (messageId: string) => Promise<void>;
  likeMessage: (msg: Message) => Promise<void>;
  reactToMessage: (msg: Message, emoji: string) => Promise<void>;
  forwardMessageToTarget: (msg: Message, target: Chat | UserPublic) => Promise<void>;
  // Feed & Profile Folders actions
  myProfileFolders: ProfileFolder[];
  viewedUserProfile: UserPublic | null;
  viewedUserFolders: ProfileFolder[];
  openUserProfile: (userOrUid: UserPublic | string) => Promise<void>;
  closeUserProfile: () => void;
  createProfileFolder: (name: string) => Promise<string>;
  deleteProfileFolder: (folderId: string) => Promise<void>;
  togglePostInFolder: (folderId: string, postId: string) => Promise<void>;
  createPost: (params: {
    content: string;
    visibility?: VisibilityType;
    mediaFile?: File | null;
    mediaFiles?: File[];
    preUploadedMedia?: PostMediaItem[];
    mediaLayout?: 'carousel' | 'grid';
    folderId?: string | null;
    repostOf?: Post | null;
  }) => Promise<void>;
  editPost: (postId: string, newContent: string) => Promise<void>;
  deletePost: (postId: string) => Promise<void>;
  toggleLikePost: (post: Post) => Promise<void>;
  loadCommentsForPost: (postId: string, postVisibility: VisibilityType) => void;
  addCommentToPost: (
    post: Post,
    content: string,
    options?: {
      parentCommentId?: string;
      replyToAuthorName?: string;
      mediaUrl?: string;
      mediaType?: CommentMediaType;
      mediaFile?: File | null;
    }
  ) => Promise<void>;
  editComment: (post: Post, comment: PostComment, newContent: string) => Promise<void>;
  deleteComment: (post: Post, comment: PostComment) => Promise<void>;
  toggleLikeComment: (commentId: string) => void;
  // Real WebRTC Call actions
  startCall: (type: 'audio' | 'video', targetChat?: Chat | null) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  declineOrEndCall: () => Promise<void>;
  toggleMuteAudio: () => void;
  toggleMuteVideo: () => Promise<void>;
  toggleScreenShare: (options?: ScreenShareOptions) => Promise<boolean>;
  startScreenShare: (options?: ScreenShareOptions) => Promise<boolean>;
  stopScreenShare: () => Promise<void>;
  switchCamera: (targetDeviceId?: string) => Promise<void>;
  refreshAvailableCameras: () => Promise<void>;
  switchMicrophone: (targetDeviceId?: string) => Promise<void>;
  refreshAvailableMics: () => Promise<void>;
  retryMicrophoneAccess: () => Promise<boolean>;
  reconnectCall: () => Promise<void>;
  toggleSpeakerphone: () => void;
  activeCallChat: Chat | null;
  activeCallChatMessages: CallChatMessage[];
  sendCallChatMessage: (content: string) => Promise<void>;
  setChatCallChatEnabled: (chatId: string, enabled: boolean) => Promise<boolean>;
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    firebaseUser,
    profile,
    privateData,
    isAuthReady,
    isCloudSession,
    relaySyncToken,
    getSyncAuthHeader,
    isEmailVerificationPending,
    verifySecurityPinAction,
    menderPlus,
  } = useAuth();
  const hasCloudAuth = Boolean(
    isCloudSession && firebaseUser && auth.currentUser && auth.currentUser.uid === firebaseUser.uid
  );

  const [usersDirectory, setUsersDirectory] = useState<UserPublic[]>([]);
  const [memberships, setMemberships] = useState<Record<string, UserMembership>>({});
  const [ownedChatsMap, setOwnedChatsMap] = useState<Record<string, Chat>>({});
  const [peerChatsMap, setPeerChatsMap] = useState<Record<string, Chat>>({});
  const [publicChatsMap, setPublicChatsMap] = useState<Record<string, Chat>>({});
  const [memberFetchedChatsMap, setMemberFetchedChatsMap] = useState<Record<string, Chat>>({});

  const [wallpaperConfigs, setWallpaperConfigs] = useState<Record<string, WallpaperConfig>>({});
  const [customWallpapers, setCustomWallpapers] = useState<CustomWallpaper[]>([]);
  const [customStickers, setCustomStickers] = useState<CustomSticker[]>([]);

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const activeChatIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);
  const [activeChatMembers, setActiveChatMembers] = useState<ChatMember[]>([]);
  const [rawMessages, setRawMessages] = useState<Message[]>([]);
  const [messagesLimit, setMessagesLimit] = useState<number>(80);
  const [rawTypingMap, setRawTypingMap] = useState<Record<string, TypingStatus[]>>({});
  const [typingNowMs, setTypingNowMs] = useState<number>(() => Date.now());
  const [chatPrefs, setChatPrefs] = useState<
    Record<
      string,
      {
        isPinned?: boolean;
        isMuted?: boolean;
        isArchived?: boolean;
        isHidden?: boolean;
        hasLeft?: boolean;
        clearedAtMs?: number;
      }
    >
  >({});
  const [messageLikesByMe, setMessageLikesByMe] = useState<Record<string, boolean>>({});
  const [messageReactions, setMessageReactions] = useState<Record<string, string>>({});
  const [deletedForMeMessageIds, setDeletedForMeMessageIds] = useState<Record<string, boolean>>({});

  const [posts, setPosts] = useState<Post[]>([]);
  const [postLikesByMe, setPostLikesByMe] = useState<Record<string, boolean>>({});
  const [postComments, setPostComments] = useState<Record<string, PostComment[]>>({});
  const [commentLikesByMe, setCommentLikesByMe] = useState<Record<string, boolean>>({});
  const [commentLikesCount, setCommentLikesCount] = useState<Record<string, number>>({});

  useEffect(() => {
    const uid = firebaseUser?.uid;
    setMessageLikesByMe(readUidScopedStorageJson('mender_message_likes_me', uid, {}));
    setMessageReactions(readUidScopedStorageJson('mender_message_reactions', uid, {}));
    setDeletedForMeMessageIds(readUidScopedStorageJson('mender_deleted_msgs_for_me', uid, {}));
    setCommentLikesByMe(readUidScopedStorageJson('mender_comment_likes_me', uid, {}));
    setCommentLikesCount(readUidScopedStorageJson('mender_comment_likes_count', uid, {}));
  }, [firebaseUser?.uid]);

  useEffect(() => {
    setMessagesLimit(80);
  }, [activeChatId]);

  const [activeTab, setActiveTab] = useState<'chats' | 'feed' | 'people' | 'video' | 'music' | 'calls' | 'channels' | 'settings' | 'menu'>('chats');
  const [searchQuery, setSearchQuery] = useState('');
  const [chatFolders, setChatFolders] = useState<ChatFolder[]>([]);
  const [unreadCountByChat, setUnreadCountByChat] = useState<Record<string, number>>({});
  const [myProfileFolders, setMyProfileFolders] = useState<ProfileFolder[]>([]);
  const myProfileFoldersRef = useRef<ProfileFolder[]>([]);
  useEffect(() => {
    myProfileFoldersRef.current = myProfileFolders;
  }, [myProfileFolders]);
  const [viewedUserProfile, setViewedUserProfile] = useState<UserPublic | null>(null);
  const [viewedUserFolders, setViewedUserFolders] = useState<ProfileFolder[]>([]);

  // WebRTC Call State
  const [activeCall, setActiveCall] = useState<CallSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [callHistory, setCallHistory] = useState<CallSession[]>([]);
  const [callConnectionState, setCallConnectionState] = useState<CallConnectionState>('idle');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [isVideoMuted, setIsVideoMuted] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [isCallMinimized, setIsCallMinimized] = useState(false);
  const [cameraFacingMode, setCameraFacingMode] = useState<'user' | 'environment'>('user');
  const [availableCameras, setAvailableCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [availableMics, setAvailableMics] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [callMicError, setCallMicError] = useState<string | null>(null);
  const [groupCallParticipants, setGroupCallParticipants] = useState<GroupCallParticipant[]>([]);
  const [activeCallChatDirect, setActiveCallChatDirect] = useState<Chat | null>(null);
  const [activeCallChatMessages, setActiveCallChatMessages] = useState<CallChatMessage[]>([]);

  // Offline & Automatic Firebase Outbox Sync State
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isCheckingNetwork, setIsCheckingNetwork] = useState<boolean>(false);
  const [serverReachable, setServerReachable] = useState<boolean>(false);
  const [remoteOrigin, setRemoteOrigin] = useState<string>(() => getActiveApiOrigin());
  const [pendingOutbox, setPendingOutbox] = useState<OfflineOutboxMessage[]>([]);
  const [isSyncingOutbox, setIsSyncingOutbox] = useState(false);
  const [isAutoSyncing, setIsAutoSyncing] = useState(false);
  const [autoSyncEnabled, setAutoSyncEnabledState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('mender_auto_sync_global');
      return saved !== '0';
    } catch {
      return true;
    }
  });
  const [hydratedSnapshotUid, setHydratedSnapshotUid] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [visibilityTick, setVisibilityTick] = useState<number>(0);
  const [secChatPreview, setSecChatPreview] = useState<{
    text: string;
    updatedAtSec: number;
  } | null>(null);

  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const activeCallRef = useRef<CallSession | null>(null);
  const isAudioMutedRef = useRef<boolean>(false);
  const isVideoMutedRef = useRef<boolean>(false);
  const isScreenSharingRef = useRef<boolean>(false);
  const isSpeakerOnRef = useRef<boolean>(true);
  const isOnlineRef = useRef<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const groupCallParticipantsRef = useRef<GroupCallParticipant[]>([]);
  const iceRestartAttemptedRef = useRef<boolean>(false);
  const reconnectRetryTimerRef = useRef<number | null>(null);
  const reconnectAttemptCountRef = useRef<number>(0);
  const callConnectedAtMsRef = useRef<number>(0);
  const latestIdTokenRef = useRef<string>('');
  const reconnectCallRef = useRef<((forceIceRestart?: boolean) => Promise<void>) | null>(null);
  const toggleMuteAudioRef = useRef<(() => void) | null>(null);
  const toggleMuteVideoRef = useRef<(() => Promise<void>) | null>(null);
  const toggleSpeakerphoneRef = useRef<(() => void) | null>(null);
  const declineOrEndCallRef = useRef<(() => Promise<void>) | null>(null);
  const checkNetworkNowRef = useRef<(() => Promise<boolean>) | null>(null);
  const commentUnsubsRef = useRef<Record<string, () => void>>({});
  const callUnsubRef = useRef<(() => void) | null>(null);
  const candidatesUnsubRef = useRef<(() => void) | null>(null);
  const groupCallUnsubsRef = useRef<(() => void)[]>([]);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const isFlushingOutboxRef = useRef<boolean>(false);
  const isAcceptingCallRef = useRef<boolean>(false);
  const syncOutboxTriggerRef = useRef<(() => Promise<void>) | null>(null);
  const notifiedChatStateRef = useRef<
    Record<string, { msgMs: number; signature: string }>
  >({});
  const notifBaselineUidRef = useRef<string | null>(null);
  const sessionStartTimeMsRef = useRef<number>(Date.now());
  const isCheckingNetworkRef = useRef<boolean>(false);
  const isRefreshingPageRef = useRef<boolean>(false);
  const lastAutoRefreshMsRef = useRef<number>(0);
  const lastPassiveSyncStampRef = useRef<number>(0);
  const wasOfflineRef = useRef<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const viewedUserFoldersUnsubRef = useRef<(() => void) | null>(null);
  const readAtMsByChatRef = useRef<Record<string, number>>({});
  const readAtBaselineInitRef = useRef<boolean>(false);
  const lastSeenIncomingMsgMsRef = useRef<Record<string, number>>({});
  const activeUnreadUidRef = useRef<string | undefined>(undefined);
  const profileRef = useRef<UserPublic | null>(profile);
  const chatsRef = useRef<Chat[]>([]);
  const chatPrefsRef = useRef(chatPrefs);
  const chatFoldersRef = useRef<ChatFolder[]>(chatFolders);
  const autoSyncEnabledRef = useRef<boolean>(autoSyncEnabled);
  const rawMessagesRef = useRef<Message[]>(rawMessages);
  const deletedMessageIdsRef = useRef<Set<string>>(new Set());
  const editedMessagesOverlayRef = useRef<
    Map<string, { content: string; updatedAtSec: number }>
  >(new Map());
  const isSyncingServerStateRef = useRef<boolean>(false);
  const draftSyncTimerRef = useRef<number | null>(null);
  const chatStableMetaRef = useRef<
    Record<
      string,
      {
        sortMs: number;
        updatedAt: any;
        msgSig: string;
        metaSig: string;
      }
    >
  >({});

  const serverClockOffsetMsRef = useRef<number>((() => {
    try {
      const raw = localStorage.getItem('mender_server_clock_offset_ms');
      const parsed = raw ? Number(raw) : 0;
      return Number.isFinite(parsed) ? parsed : 0;
    } catch {
      return 0;
    }
  })());
  const onlineSendClientMsRef = useRef<Map<string, number>>(new Map());
  const committedOptimisticMsgsRef = useRef<
    Map<string, { msg: Message; committedAtMs: number }>
  >(new Map());

  const calibrateServerClockOffset = useCallback((serverMs: number, clientSampleMs = Date.now()) => {
    if (!Number.isFinite(serverMs) || serverMs < 1_700_000_000_000) return;
    const rawOffset = Math.round(serverMs - clientSampleMs);
    const maxOffset = 30 * 24 * 60 * 60 * 1000;
    if (Math.abs(rawOffset) > maxOffset) return;
    const nextOffset = Math.abs(rawOffset) <= 1500 ? 0 : rawOffset;
    if (Math.abs(nextOffset - serverClockOffsetMsRef.current) >= 1000 || (nextOffset === 0 && serverClockOffsetMsRef.current !== 0)) {
      serverClockOffsetMsRef.current = nextOffset;
      try {
        localStorage.setItem('mender_server_clock_offset_ms', String(nextOffset));
      } catch {
        // ignore storage errors
      }
    }
  }, []);

  const getSyncedNowMs = useCallback(() => {
    return Date.now() + serverClockOffsetMsRef.current;
  }, []);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    chatPrefsRef.current = chatPrefs;
  }, [chatPrefs]);

  useEffect(() => {
    chatFoldersRef.current = chatFolders;
  }, [chatFolders]);

  useEffect(() => {
    autoSyncEnabledRef.current = autoSyncEnabled;
  }, [autoSyncEnabled]);

  useEffect(() => {
    rawMessagesRef.current = rawMessages;
  }, [rawMessages]);

  const markCloudSynced = useCallback(
    (force = false) => {
      const now = Date.now();
      if (!force && now - lastPassiveSyncStampRef.current < 2500) {
        return;
      }
      lastPassiveSyncStampRef.current = now;
      setLastSyncedAt(now);
      const uid = firebaseUser?.uid;
      if (uid) {
        try {
          localStorage.setItem(`mender_last_synced_${uid}`, String(now));
        } catch {
          // ignore storage errors
        }
      }
    },
    [firebaseUser?.uid]
  );

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) {
      setLastSyncedAt(null);
      return;
    }
    try {
      const savedPref = localStorage.getItem(`mender_auto_sync_${uid}`);
      if (savedPref === '0' || savedPref === '1') {
        setAutoSyncEnabledState(savedPref !== '0');
      } else {
        const globalPref = localStorage.getItem('mender_auto_sync_global');
        setAutoSyncEnabledState(globalPref !== '0');
      }
      const savedSynced = Number(localStorage.getItem(`mender_last_synced_${uid}`) || '0');
      setLastSyncedAt(Number.isFinite(savedSynced) && savedSynced > 0 ? savedSynced : null);

      const savedDeletedRaw = localStorage.getItem(`mender_deleted_msg_ids_${uid}`);
      if (savedDeletedRaw) {
        const parsedDeleted = JSON.parse(savedDeletedRaw);
        deletedMessageIdsRef.current = new Set(
          Array.isArray(parsedDeleted) ? parsedDeleted.slice(-300).map(String) : []
        );
      } else {
        deletedMessageIdsRef.current = new Set();
      }
      editedMessagesOverlayRef.current.clear();
    } catch {
      // ignore storage errors
    }
  }, [firebaseUser?.uid]);

  const checkNetworkNow = useCallback(async (): Promise<boolean> => {
    if (isCheckingNetworkRef.current) {
      return typeof navigator !== 'undefined' ? navigator.onLine : true;
    }
    isCheckingNetworkRef.current = true;
    setIsCheckingNetwork(true);
    try {
      const bridge = getMenderDesktop();
      if (bridge?.checkNetworkConnection) {
        const res = await bridge.checkNetworkConnection();
        const originUrl = res.remoteOrigin || getActiveApiOrigin() || REMOTE_MENDER_ORIGIN;
        setRemoteOrigin(originUrl);
        setServerReachable(Boolean(res.serverReachable));
        const onlineNow = Boolean(res.online || res.serverReachable);
        setIsOnline(onlineNow);
        if (onlineNow && wasOfflineRef.current) {
          void syncOutboxTriggerRef.current?.();
        }
        wasOfflineRef.current = !onlineNow;
        return onlineNow;
      }

      const tryHealthFetch = async (url: string): Promise<boolean> => {
        try {
          const reqStartMs = Date.now();
          const r = await fetch(url, {
            method: 'GET',
            cache: 'no-store',
            signal: AbortSignal.timeout(4500),
          });
          const reqEndMs = Date.now();
          if (!r.ok) return false;
          const ct = (r.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('application/json')) {
            const j = (await r.json().catch(() => null)) as Record<string, any> | null;
            if (j && (j.offline === true || j.ok === false)) return false;
            if (j && typeof j.serverTimeMs === 'number') {
              calibrateServerClockOffset(j.serverTimeMs, Math.round((reqStartMs + reqEndMs) / 2));
            }
          }
          return true;
        } catch {
          return false;
        }
      };

      const desktopLocalOk = await tryHealthFetch('/api/desktop-network');
      if (desktopLocalOk) {
        setRemoteOrigin(getActiveApiOrigin());
        setServerReachable(true);
        setIsOnline(true);
        if (wasOfflineRef.current) {
          void syncOutboxTriggerRef.current?.();
        }
        wasOfflineRef.current = false;
        return true;
      }

      const activeOrigin = getActiveApiOrigin();
      setRemoteOrigin(activeOrigin);
      const localApiOk = await tryHealthFetch(resolveApiUrl('/api/health'));
      const remoteOk =
        localApiOk || (await tryHealthFetch(`${activeOrigin}/api/health`));
      setServerReachable(remoteOk);
      const navOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
      const onlineNow = Boolean(remoteOk || navOnline);
      setIsOnline(onlineNow);
      if (onlineNow && wasOfflineRef.current) {
        void syncOutboxTriggerRef.current?.();
      }
      wasOfflineRef.current = !onlineNow;
      return onlineNow;
    } finally {
      isCheckingNetworkRef.current = false;
      setIsCheckingNetwork(false);
    }
  }, []);

  useEffect(() => {
    void checkNetworkNow();

    const onOnline = () => {
      setIsOnline(true);
      void checkNetworkNow().then(online => {
        if (online) void syncOutboxTriggerRef.current?.();
      });
    };
    const onOffline = () => {
      wasOfflineRef.current = true;
      setIsOnline(false);
      setServerReachable(false);
      void checkNetworkNow();
    };
    const onFocus = () => {
      setVisibilityTick(t => t + 1);
      void checkNetworkNow();
    };
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        setVisibilityTick(t => t + 1);
        window.dispatchEvent(new CustomEvent('mender:visibility-resume'));
      }
    };
    const onOriginChanged = (e: Event) => {
      const next = (e as CustomEvent<string>).detail;
      if (next) setRemoteOrigin(next);
      void checkNetworkNow();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('mender:api-origin-changed', onOriginChanged);

    const desktop = getMenderDesktop();
    const unsubNotificationClick = desktop?.onNotificationClick?.(payload => {
      if (payload?.chatId) {
        setActiveTab('chats');
        setActiveChatId(payload.chatId);
      }
    });

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('mender:api-origin-changed', onOriginChanged);
      if (typeof unsubNotificationClick === 'function') unsubNotificationClick();
      if (viewedUserFoldersUnsubRef.current) {
        viewedUserFoldersUnsubRef.current();
        viewedUserFoldersUnsubRef.current = null;
      }
    };
  }, [checkNetworkNow]);

  useEffect(() => {
    const intervalMs = !isOnline || !serverReachable ? 12000 : 45000;
    const timer = setInterval(() => {
      void checkNetworkNow();
    }, intervalMs);

    return () => {
      clearInterval(timer);
    };
  }, [checkNetworkNow, isOnline, serverReachable]);

  // Load pending offline outbox messages when user logs in
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) {
      setPendingOutbox([]);
      return;
    }
    let active = true;
    listOutboxMessages(uid).then(items => {
      if (active) setPendingOutbox(items);
    });
    return () => {
      active = false;
    };
  }, [firebaseUser?.uid]);

  // Hydrate saved chats, users, memberships, and feed posts immediately from local IndexedDB snapshots for offline startup
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) {
      setHydratedSnapshotUid(null);
      return;
    }
    let active = true;
    setHydratedSnapshotUid(null);
    Promise.all([
      loadOfflineSnapshot<UserPublic[]>(`users_${uid}`),
      loadOfflineSnapshot<Record<string, UserMembership>>(`memberships_${uid}`),
      loadOfflineSnapshot<Record<string, Chat>>(`owned_chats_${uid}`),
      loadOfflineSnapshot<Record<string, Chat>>(`peer_chats_${uid}`),
      loadOfflineSnapshot<Record<string, Chat>>(`member_chats_${uid}`),
      loadOfflineSnapshot<Record<string, Chat>>(`public_chats_${uid}`),
      loadOfflineSnapshot<Post[]>(`posts_${uid}`),
      loadOfflineSnapshot<ChatFolder[]>(`chat_folders_${uid}`),
      loadOfflineSnapshot<ProfileFolder[]>(`profile_folders_${uid}`),
    ])
      .then(([uSnap, mSnap, ownSnap, peerSnap, memChatSnap, pubChatSnap, postSnap, chatFoldersSnap, profileFoldersSnap]) => {
        if (!active) return;
        if (uSnap?.length) setUsersDirectory(prev => (prev.length === 0 ? uSnap : prev));
        if (mSnap && Object.keys(mSnap).length > 0) {
          setMemberships(prev => (Object.keys(prev).length === 0 ? mSnap : prev));
        }
        if (ownSnap && Object.keys(ownSnap).length > 0) {
          setOwnedChatsMap(prev => (Object.keys(prev).length === 0 ? ownSnap : prev));
        }
        if (peerSnap && Object.keys(peerSnap).length > 0) {
          setPeerChatsMap(prev => (Object.keys(prev).length === 0 ? peerSnap : prev));
        }
        if (memChatSnap && Object.keys(memChatSnap).length > 0) {
          setMemberFetchedChatsMap(prev => (Object.keys(prev).length === 0 ? memChatSnap : prev));
        }
        if (pubChatSnap && Object.keys(pubChatSnap).length > 0) {
          setPublicChatsMap(prev => (Object.keys(prev).length === 0 ? pubChatSnap : prev));
        }
        if (postSnap?.length) {
          setPosts(prev => (prev.length === 0 ? postSnap : prev));
        }
        if (chatFoldersSnap?.length) {
          setChatFolders(prev => (prev.length === 0 ? chatFoldersSnap : prev));
        } else {
          const localFolders = readUidScopedStorageJson<ChatFolder[]>('mender_chat_folders', uid, []);
          if (localFolders.length > 0) {
            setChatFolders(prev => (prev.length === 0 ? localFolders : prev));
          }
        }
        if (profileFoldersSnap?.length) {
          setMyProfileFolders(prev => (prev.length === 0 ? profileFoldersSnap : prev));
        } else {
          const localProfileFolders = readUidScopedStorageJson<ProfileFolder[]>('mender_profile_folders', uid, []);
          if (localProfileFolders.length > 0) {
            setMyProfileFolders(prev => (prev.length === 0 ? localProfileFolders : prev));
          }
        }
        setHydratedSnapshotUid(uid);
      })
      .catch(() => {
        if (active) setHydratedSnapshotUid(uid);
      });
    return () => {
      active = false;
    };
  }, [firebaseUser?.uid]);

  // Persist local snapshots whenever live Firestore data updates (never overwrite saved data before hydration completes)
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || hydratedSnapshotUid !== uid) return;
    if (usersDirectory.length > 0) {
      void saveOfflineSnapshot(`users_${uid}`, sanitizeForSnapshot(usersDirectory));
    }
  }, [firebaseUser?.uid, hydratedSnapshotUid, usersDirectory]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || hydratedSnapshotUid !== uid) return;
    if (Object.keys(memberships).length > 0) {
      void saveOfflineSnapshot(`memberships_${uid}`, sanitizeForSnapshot(memberships));
    }
  }, [firebaseUser?.uid, hydratedSnapshotUid, memberships]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || hydratedSnapshotUid !== uid) return;
    if (Object.keys(ownedChatsMap).length > 0) {
      void saveOfflineSnapshot(`owned_chats_${uid}`, sanitizeForSnapshot(ownedChatsMap));
    }
    if (Object.keys(peerChatsMap).length > 0) {
      void saveOfflineSnapshot(`peer_chats_${uid}`, sanitizeForSnapshot(peerChatsMap));
    }
    if (Object.keys(memberFetchedChatsMap).length > 0) {
      void saveOfflineSnapshot(`member_chats_${uid}`, sanitizeForSnapshot(memberFetchedChatsMap));
    }
    if (Object.keys(publicChatsMap).length > 0) {
      void saveOfflineSnapshot(`public_chats_${uid}`, sanitizeForSnapshot(publicChatsMap));
    }
  }, [firebaseUser?.uid, hydratedSnapshotUid, ownedChatsMap, peerChatsMap, memberFetchedChatsMap, publicChatsMap]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || hydratedSnapshotUid !== uid) return;
    if (posts.length > 0) {
      void saveOfflineSnapshot(`posts_${uid}`, sanitizeForSnapshot(posts.slice(0, 60)));
    }
  }, [firebaseUser?.uid, hydratedSnapshotUid, posts]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || hydratedSnapshotUid !== uid) return;
    writeUidScopedStorageJson('mender_chat_folders', uid, chatFolders);
    void saveOfflineSnapshot(`chat_folders_${uid}`, sanitizeForSnapshot(chatFolders));
  }, [firebaseUser?.uid, hydratedSnapshotUid, chatFolders]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || hydratedSnapshotUid !== uid) return;
    writeUidScopedStorageJson('mender_profile_folders', uid, myProfileFolders);
    void saveOfflineSnapshot(`profile_folders_${uid}`, sanitizeForSnapshot(myProfileFolders));
  }, [firebaseUser?.uid, hydratedSnapshotUid, myProfileFolders]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    isAudioMutedRef.current = isAudioMuted;
  }, [isAudioMuted]);

  useEffect(() => {
    isVideoMutedRef.current = isVideoMuted;
  }, [isVideoMuted]);

  useEffect(() => {
    isScreenSharingRef.current = isScreenSharing;
  }, [isScreenSharing]);

  useEffect(() => {
    isSpeakerOnRef.current = isSpeakerOn;
  }, [isSpeakerOn]);

  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);

  useEffect(() => {
    groupCallParticipantsRef.current = groupCallParticipants;
  }, [groupCallParticipants]);

  useEffect(() => {
    checkNetworkNowRef.current = checkNetworkNow;
  }, [checkNetworkNow]);

  useEffect(() => {
    if (!hasCloudAuth || !auth.currentUser) {
      latestIdTokenRef.current = '';
      return;
    }
    let active = true;
    const refreshToken = () => {
      auth.currentUser
        ?.getIdToken?.()
        .then(tok => {
          if (active && tok) latestIdTokenRef.current = tok;
        })
        .catch(() => {});
    };
    refreshToken();
    const timer = window.setInterval(refreshToken, 15 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [hasCloudAuth, firebaseUser?.uid, activeCall?.callId]);

  useEffect(() => {
    if (!firebaseUser?.uid) {
      setChatPrefs({});
      return;
    }
    try {
      const saved = localStorage.getItem(`mender_chat_prefs_${firebaseUser.uid}`);
      setChatPrefs(saved ? JSON.parse(saved) : {});
    } catch {
      setChatPrefs({});
    }
  }, [firebaseUser?.uid]);

  useEffect(() => {
    const clearAllCommentSubscriptions = () => {
      Object.values(commentUnsubsRef.current).forEach(unsub => {
        try {
          unsub();
        } catch {
          // ignore
        }
      });
      commentUnsubsRef.current = {};
    };

    if (!isAuthReady || !firebaseUser?.uid || !profileRef.current) {
      clearAllCommentSubscriptions();
      setUsersDirectory([]);
      setMemberships({});
      setOwnedChatsMap({});
      setPeerChatsMap({});
      setPublicChatsMap({});
      setMemberFetchedChatsMap({});
      setWallpaperConfigs({});
      setCustomWallpapers([]);
      setCustomStickers([]);
      setPosts([]);
      setPostComments({});
      setCallHistory([]);
      return;
    }

    const uid = firebaseUser.uid;
    const currentProfile = profileRef.current;

    const getLocalUsersMap = (): Map<string, UserPublic> => {
      const map = new Map<string, UserPublic>();
      try {
        const rawLocal = localStorage.getItem('mender_local_accounts_v1');
        if (rawLocal) {
          const parsed = JSON.parse(rawLocal);
          if (parsed && typeof parsed === 'object') {
            Object.values(parsed).forEach((rec: any) => {
              if (rec?.publicDoc?.uid) {
                map.set(rec.publicDoc.uid, rec.publicDoc as UserPublic);
              }
            });
          }
        }
      } catch {
        // ignore
      }
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('mender_offline_profile_')) {
            const rawPub = localStorage.getItem(key);
            if (rawPub) {
              const pub = JSON.parse(rawPub) as UserPublic;
              if (pub?.uid) map.set(pub.uid, pub);
            }
          }
        }
      } catch {
        // ignore
      }
      return map;
    };

    if (!hasCloudAuth) {
      clearAllCommentSubscriptions();
      loadOfflineSnapshot<CustomSticker[]>(`custom_stickers_${uid}`).then(savedStickers => {
        if (savedStickers && savedStickers.length > 0) {
          setCustomStickers(savedStickers);
        }
      });
      const localMap = getLocalUsersMap();
      localMap.set(uid, currentProfile);
      setUsersDirectory(Array.from(localMap.values()));
      loadOfflineSnapshot<Record<string, Chat>>(`owned_chats_${uid}`).then(savedOwned => {
        if (!savedOwned || Object.keys(savedOwned).length === 0) {
          const notesId = sanitizeId(`local_notes_${uid.slice(0, 20)}`);
          const nowTs = { seconds: Math.floor(Date.now() / 1000) };
          const notesChat: Chat = {
            chatId: notesId,
            type: 'direct',
            visibility: 'private',
            name: 'Избранное',
            description: 'Локальные заметки, фото, музыка и файлы на этом компьютере',
            avatarUrl: currentProfile.avatarUrl,
            ownerId: uid,
            peerUserId: uid,
            membersCount: 1,
            lastMessageText: 'Локальный чат готов к работе онлайн и офлайн',
            lastMessageType: 'text',
            lastMessageSenderId: uid,
            createdAt: nowTs,
            updatedAt: nowTs,
          };
          setOwnedChatsMap(prev => (Object.keys(prev).length === 0 ? { [notesId]: notesChat } : prev));
        }
      });
      return;
    }

    // Users Directory (deduplicated strictly by uid so distinct users with same name never disappear)
    const usersQuery = query(
      collection(db, 'users'),
      where('status', 'in', ['online', 'offline', 'busy']),
      limit(2000)
    );
    const unsubUsers = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          usersQuery,
          snap => {
            const byUid = new Map<string, UserPublic>();
            const latestProfile = profileRef.current;
            if (latestProfile?.uid === uid) {
              byUid.set(uid, latestProfile);
            }
            snap.docs.forEach(d => {
              const u = d.data() as UserPublic;
              if (u?.uid) {
                byUid.set(u.uid, u);
              }
            });
            setUsersDirectory(Array.from(byUid.values()));
            if (!snap.metadata?.fromCache) markCloudSynced();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    // User's own memberships
    const memQuery = query(
      collection(db, 'users', uid, 'memberships'),
      where('userId', '==', uid)
    );
    const unsubMem = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          memQuery,
          snap => {
            const map: Record<string, UserMembership> = {};
            snap.docs.forEach(d => {
              const data = d.data() as UserMembership;
              map[data.chatId] = data;
            });
            setMemberships(map);
            if (!snap.metadata?.fromCache) markCloudSynced();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, `users/${uid}/memberships`)
    );

    // User's wallpaper configs
    const wpConfigQuery = query(
      collection(db, 'users', uid, 'wallpaper_configs'),
      where('userId', '==', uid)
    );
    const unsubWpConfig = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          wpConfigQuery,
          snap => {
            const map: Record<string, WallpaperConfig> = {};
            snap.docs.forEach(d => {
              const data = d.data() as WallpaperConfig;
              map[data.scopeId] = data;
            });
            setWallpaperConfigs(map);
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, `users/${uid}/wallpaper_configs`)
    );

    // User's custom wallpapers
    const customWpQuery = query(
      collection(db, 'users', uid, 'custom_wallpapers'),
      where('userId', '==', uid)
    );
    const unsubCustomWp = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          customWpQuery,
          snap => {
            const list = snap.docs
              .map(d => d.data() as CustomWallpaper)
              .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
            setCustomWallpapers(list);
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, `users/${uid}/custom_wallpapers`)
    );

    // User's custom stickers (loaded from offline snapshot first, synced in real time via Firestore)
    loadOfflineSnapshot<CustomSticker[]>(`custom_stickers_${uid}`).then(cached => {
      if (cached && cached.length > 0) {
        setCustomStickers(prev => (prev.length === 0 ? cached : prev));
      }
    });
    const customStickersQuery = query(
      collection(db, 'users', uid, 'custom_stickers'),
      where('userId', '==', uid)
    );
    const unsubCustomStickers = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          customStickersQuery,
          snap => {
            const list = snap.docs
              .map(d => d.data() as CustomSticker)
              .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
            setCustomStickers(list);
            void saveOfflineSnapshot(`custom_stickers_${uid}`, sanitizeForSnapshot(list));
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, `users/${uid}/custom_stickers`)
    );

    // Owned chats
    const ownedQuery = query(collection(db, 'chats'), where('ownerId', '==', uid), limit(200));
    const unsubOwned = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          ownedQuery,
          snap => {
            const map: Record<string, Chat> = {};
            snap.docs.forEach(d => {
              const data = d.data() as Chat;
              map[data.chatId] = data;
            });
            setOwnedChatsMap(map);
            if (!snap.metadata?.fromCache) markCloudSynced();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, 'chats (ownerId)')
    );

    // Direct peer chats
    const peerQuery = query(collection(db, 'chats'), where('peerUserId', '==', uid), limit(200));
    const unsubPeer = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          peerQuery,
          snap => {
            const map: Record<string, Chat> = {};
            snap.docs.forEach(d => {
              const data = d.data() as Chat;
              map[data.chatId] = data;
            });
            setPeerChatsMap(map);
            if (!snap.metadata?.fromCache) markCloudSynced();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, 'chats (peerUserId)')
    );

    // Public channels & groups
    const publicQuery = query(collection(db, 'chats'), where('visibility', '==', 'public'), limit(150));
    const unsubPublic = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          publicQuery,
          snap => {
            const map: Record<string, Chat> = {};
            snap.docs.forEach(d => {
              const data = d.data() as Chat;
              map[data.chatId] = data;
            });
            setPublicChatsMap(map);
            if (!snap.metadata?.fromCache) markCloudSynced();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, 'chats (public)')
    );

    // Real-time automatic posts feed (public posts + user's own posts)
    const publicPostsQuery = query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(100));
    const myPostsQuery = query(collection(db, 'posts'), where('authorId', '==', uid), limit(100));

    let pubPostsList: Post[] = [];
    let ownPostsList: Post[] = [];

    const syncMergedPosts = () => {
      const mergedMap = new Map<string, Post>();
      [...pubPostsList, ...ownPostsList].forEach(p => {
        mergedMap.set(p.postId, p);
      });
      const sorted = Array.from(mergedMap.values()).sort((a, b) => {
        const ta = extractTimestampMs(a.createdAt, a.postId);
        const tb = extractTimestampMs(b.createdAt, b.postId);
        return tb - ta;
      });
      setPosts(sorted);
    };

    const likedPostsQuery = query(collection(db, 'users', uid, 'liked_posts'), limit(200));
    const unsubLikedPosts = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          likedPostsQuery,
          snap => {
            const likesMap: Record<string, boolean> = {};
            snap.docs.forEach(d => {
              likesMap[d.id] = true;
            });
            setPostLikesByMe(likesMap);
          },
          onErr
        ),
      () => {}
    );

    const unsubPosts = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          publicPostsQuery,
          { includeMetadataChanges: true },
          snap => {
            pubPostsList = snap.docs.map(d => d.data() as Post);
            syncMergedPosts();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, 'posts')
    );

    const unsubMyPosts = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          myPostsQuery,
          { includeMetadataChanges: true },
          snap => {
            ownPostsList = snap.docs.map(d => d.data() as Post);
            syncMergedPosts();
          },
          onErr
        )
    );

    // Outgoing & incoming calls
    const callerCallsQuery = query(collection(db, 'calls'), where('callerId', '==', uid), limit(100));
    const calleeCallsQuery = query(collection(db, 'calls'), where('calleeId', '==', uid), limit(150));

    let callerCalls: CallSession[] = [];
    let calleeCalls: CallSession[] = [];

    const syncCalls = () => {
      const mergedMap = new Map<string, CallSession>();
      [...callerCalls, ...calleeCalls].forEach(c => mergedMap.set(c.callId, c));
      const allCalls = Array.from(mergedMap.values()).sort((a, b) => {
        const ta = extractTimestampMs(a.createdAt, a.callId);
        const tb = extractTimestampMs(b.createdAt, b.callId);
        return tb - ta;
      });
      setCallHistory(allCalls);

      const nowMs = Date.now();
      const sortedIncoming = calleeCalls
        .filter(c => {
          if (c.calleeId !== uid || c.callerId === uid || c.status !== 'ringing') return false;
          const createdMs = extractTimestampMs(c.createdAt, c.callId);
          if (createdMs > 0 && nowMs - createdMs > 2 * 60 * 60 * 1000) return false;
          return true;
        })
        .sort(
          (a, b) =>
            extractTimestampMs(b.createdAt, b.callId) - extractTimestampMs(a.createdAt, a.callId)
        );
      setIncomingCall(sortedIncoming[0] || null);
    };

    const unsubCallerCalls = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          callerCallsQuery,
          snap => {
            callerCalls = snap.docs.map(d => d.data() as CallSession);
            syncCalls();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, 'calls (caller)')
    );

    const unsubCalleeCalls = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          calleeCallsQuery,
          snap => {
            calleeCalls = snap.docs.map(d => d.data() as CallSession);
            syncCalls();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, 'calls (callee)')
    );

    // User's own profile folders
    const foldersQuery = query(
      collection(db, 'users', uid, 'profile_folders'),
      where('userId', '==', uid)
    );
    const unsubFolders = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          foldersQuery,
          snap => {
            const list = snap.docs
              .map(d => d.data() as ProfileFolder)
              .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
            setMyProfileFolders(list);
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, `users/${uid}/profile_folders`)
    );

    // User's own chat folders
    const chatFoldersQuery = query(
      collection(db, 'users', uid, 'chat_folders'),
      where('userId', '==', uid)
    );
    const unsubChatFolders = subscribeWithRecovery(
      onErr =>
        onSnapshot(
          chatFoldersQuery,
          snap => {
            const list = snap.docs
              .map(d => d.data() as ChatFolder)
              .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
            setChatFolders(list);
            if (!snap.metadata?.fromCache) markCloudSynced();
          },
          onErr
        ),
      err => handleFirestoreError(err, OperationType.LIST, `users/${uid}/chat_folders`)
    );

    return () => {
      clearAllCommentSubscriptions();
      unsubUsers();
      unsubMem();
      unsubWpConfig();
      unsubCustomWp();
      unsubCustomStickers();
      unsubOwned();
      unsubPeer();
      unsubPublic();
      unsubLikedPosts();
      unsubPosts();
      unsubMyPosts();
      unsubCallerCalls();
      unsubCalleeCalls();
      unsubFolders();
      unsubChatFolders();
    };
  }, [isAuthReady, firebaseUser?.uid, Boolean(profile), hasCloudAuth]);

  const memberOnlyChatIdsKey = React.useMemo(() => {
    return Object.keys(memberships)
      .filter(
        chatId =>
          !memberships[chatId]?.hasLeft &&
          !ownedChatsMap[chatId] &&
          !peerChatsMap[chatId] &&
          !publicChatsMap[chatId]
      )
      .sort()
      .join('|');
  }, [memberships, ownedChatsMap, peerChatsMap, publicChatsMap]);

  // Fetch private group/channel chats from memberships without tearing down on unrelated chat updates
  useEffect(() => {
    if (!firebaseUser?.uid || !profileRef.current || !hasCloudAuth) return;
    const chatIds = memberOnlyChatIdsKey ? memberOnlyChatIdsKey.split('|').filter(Boolean) : [];
    const activeSet = new Set(chatIds);

    setMemberFetchedChatsMap(prev => {
      let changed = false;
      const next: Record<string, Chat> = {};
      for (const id of Object.keys(prev)) {
        if (activeSet.has(id)) {
          next[id] = prev[id];
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    if (chatIds.length === 0) return;

    const unsubs = chatIds.map(chatId =>
      onSnapshot(
        doc(db, 'chats', chatId),
        snap => {
          if (snap.exists()) {
            setMemberFetchedChatsMap(prev => ({
              ...prev,
              [chatId]: snap.data() as Chat,
            }));
          } else {
            setMemberFetchedChatsMap(prev => {
              if (!(chatId in prev)) return prev;
              const next = { ...prev };
              delete next[chatId];
              return next;
            });
          }
        },
        () => {}
      )
    );

    return () => {
      unsubs.forEach(u => u());
    };
  }, [memberOnlyChatIdsKey, firebaseUser?.uid, Boolean(profile), hasCloudAuth]);

  const chats: Chat[] = React.useMemo(() => {
    const merged = new Map<string, Chat>();
    const addChat = (c: Chat) => {
      const mem = memberships[c.chatId];
      const localPref = chatPrefs[c.chatId];
      const hasLeft = Boolean(localPref?.hasLeft ?? mem?.hasLeft);
      if (hasLeft) {
        return;
      }
      const rawUpdatedMs = extractTimestampMs(c.updatedAt);
      const fallbackCreatedMs = extractTimestampMs(c.createdAt, c.chatId);
      const isHidden = Boolean(localPref?.isHidden ?? mem?.isHidden);
      const clearedAtMs = Number(localPref?.clearedAtMs ?? mem?.clearedAtMs ?? 0);
      if (isHidden) {
        const effectiveCheckMs = rawUpdatedMs || fallbackCreatedMs;
        if (!effectiveCheckMs || effectiveCheckMs <= clearedAtMs) {
          return;
        }
      }

      const msgSig = `${c.lastMessageText || ''}|${c.lastMessageType || ''}|${c.lastMessageSenderId || ''}`;
      const metaSig = [
        c.name || '',
        c.description || '',
        c.avatarUrl || '',
        c.visibility || '',
        c.inviteCode || '',
        String(Boolean(c.joinByRequest)),
        String(Boolean(c.hideMembersList)),
        String(Boolean(c.callChatEnabled)),
        String(c.membersCount || 0),
        c.pinnedMessageId || '',
        c.activeTransferId || '',
      ].join('|');

      const prevStable = chatStableMetaRef.current[c.chatId];
      let stableUpdatedAt = c.updatedAt;
      let stableSortMs = rawUpdatedMs || fallbackCreatedMs;

      if (prevStable) {
        if (rawUpdatedMs === 0) {
          // Latency-compensated write with pending serverTimestamp(): keep previous sort position unless a new message was written
          stableSortMs =
            msgSig !== prevStable.msgSig
              ? Math.max(prevStable.sortMs, getSyncedNowMs())
              : prevStable.sortMs;
          stableUpdatedAt =
            msgSig !== prevStable.msgSig
              ? toTimestampObject(stableSortMs)
              : prevStable.updatedAt;
        } else if (
          metaSig !== prevStable.metaSig &&
          c.lastMessageText === (prevStable.msgSig.split('|')[0] || '') &&
          c.lastMessageType === (prevStable.msgSig.split('|')[1] || '')
        ) {
          // Pure metadata update (pin message, avatar, member join, settings) should not jump the chat
          stableSortMs = prevStable.sortMs;
          stableUpdatedAt = prevStable.updatedAt;
        }
      }

      chatStableMetaRef.current[c.chatId] = {
        sortMs: stableSortMs,
        updatedAt: stableUpdatedAt,
        msgSig,
        metaSig,
      };

      let resolvedName = c.name;
      let resolvedAvatar = c.avatarUrl;

      if (c.type === 'direct') {
        const otherUid = c.ownerId === firebaseUser?.uid ? c.peerUserId : c.ownerId;
        const peerObj = usersDirectory.find(u => u.uid === otherUid);
        if (peerObj) {
          resolvedName = peerObj.displayName;
          resolvedAvatar = peerObj.avatarUrl;
        } else if (resolvedName.includes(' & ')) {
          const parts = resolvedName.split(' & ').map(s => s.trim()).filter(Boolean);
          const otherPart = parts.find(p => p !== profile?.displayName) || parts[parts.length - 1];
          if (otherPart) {
            resolvedName = otherPart;
          }
        }
      }

      merged.set(c.chatId, {
        ...c,
        updatedAt: stableUpdatedAt,
        name: resolvedName,
        avatarUrl: resolvedAvatar,
        myRole: mem?.role || (c.ownerId === firebaseUser?.uid ? 'owner' : 'member'),
        isPinned: Boolean(localPref?.isPinned ?? mem?.isPinned),
        isMuted: Boolean(localPref?.isMuted ?? mem?.isMuted),
        isArchived: Boolean(localPref?.isArchived ?? mem?.isArchived),
      });
    };

    Object.values(ownedChatsMap).forEach(addChat);
    Object.values(peerChatsMap).forEach(addChat);
    Object.values(memberFetchedChatsMap).forEach(addChat);
    Object.keys(memberships).forEach(chatId => {
      if (publicChatsMap[chatId]) {
        addChat(publicChatsMap[chatId]);
      }
    });

    if (firebaseUser?.uid) {
      const secChatId = `chat_system_security_${firebaseUser.uid}`;
      const secPref = chatPrefs[secChatId];
      const secHidden = Boolean(secPref?.isHidden);
      const localSecPreview = secChatPreview || (() => {
        const stored = getSecurityPreview(firebaseUser.uid);
        return stored ? { text: stored.lastMessageText, updatedAtSec: stored.updatedAtSec } : null;
      })();

      if (!merged.has(secChatId) && !secHidden) {
        merged.set(secChatId, {
          chatId: secChatId,
          type: 'direct',
          visibility: 'private',
          name: 'Mender Безопасность',
          description: 'Системные уведомления о безопасности, новых входах и защите аккаунта',
          avatarUrl: '/icon.svg',
          ownerId: firebaseUser.uid,
          peerUserId: 'mender_security_bot',
          membersCount: 2,
          lastMessageText:
            localSecPreview?.text || 'Системные уведомления о входе и защите аккаунта',
          lastMessageType: 'text',
          lastMessageSenderId: 'mender_security_bot',
          updatedAt: localSecPreview?.updatedAtSec
            ? { seconds: localSecPreview.updatedAtSec }
            : undefined,
          myRole: 'owner',
          isPinned: secPref?.isPinned ?? true,
          isMuted: secPref?.isMuted ?? false,
          isArchived: secPref?.isArchived ?? false,
        });
      } else if (merged.has(secChatId) && localSecPreview) {
        const existingSec = merged.get(secChatId)!;
        const existingSecMs = existingSec.updatedAt
          ? extractTimestampMs(existingSec.updatedAt, secChatId)
          : 0;
        if (localSecPreview.updatedAtSec * 1000 >= existingSecMs) {
          merged.set(secChatId, {
            ...existingSec,
            lastMessageText: localSecPreview.text,
            updatedAt: { seconds: localSecPreview.updatedAtSec },
          });
        }
      }

      const channelsChatId = `chat_system_channels_${firebaseUser.uid}`;
      const chPref = chatPrefs[channelsChatId];
      const chHidden = Boolean(chPref?.isHidden);

      if (!merged.has(channelsChatId) && !chHidden) {
        merged.set(channelsChatId, {
          chatId: channelsChatId,
          type: 'direct',
          visibility: 'private',
          name: 'Управление каналами и группами',
          description: 'Официальный бот для передачи прав владельца, уведомлений и сообществ',
          avatarUrl: '/icon.svg',
          ownerId: firebaseUser.uid,
          peerUserId: 'mender_channels_bot',
          membersCount: 2,
          lastMessageText: 'Системный бот для передачи прав владельца каналов и групп',
          lastMessageType: 'text',
          lastMessageSenderId: 'mender_channels_bot',
          updatedAt: { seconds: 1700000000 },
          myRole: 'owner',
          isPinned: chPref?.isPinned ?? true,
          isMuted: chPref?.isMuted ?? false,
          isArchived: chPref?.isArchived ?? false,
        });
      }
    }

    // Overlay latest pending offline outbox messages on chat list previews
    pendingOutbox.forEach(outItem => {
      const existingChat = merged.get(outItem.chatId);
      if (existingChat) {
        const existingMs = existingChat.updatedAt
          ? extractTimestampMs(existingChat.updatedAt, existingChat.chatId)
          : 0;
        if (outItem.createdAtMs >= existingMs) {
          merged.set(outItem.chatId, {
            ...existingChat,
            lastMessageText: `⏳ ${outItem.content.slice(0, 480)}`,
            lastMessageType: outItem.type,
            lastMessageSenderId: outItem.senderId,
            updatedAt: toTimestampObject(outItem.createdAtMs),
          });
        }
      }
    });

    return Array.from(merged.values()).sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      const ta = extractTimestampMs(a.updatedAt, a.chatId);
      const tb = extractTimestampMs(b.updatedAt, b.chatId);
      if (tb !== ta) return tb - ta;
      return a.chatId.localeCompare(b.chatId);
    });
  }, [
    ownedChatsMap,
    peerChatsMap,
    memberFetchedChatsMap,
    publicChatsMap,
    memberships,
    chatPrefs,
    firebaseUser?.uid,
    profile?.displayName,
    usersDirectory,
    pendingOutbox,
    secChatPreview,
  ]);

  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);

  // Load saved unread counts & read timestamps when switching user account
  useEffect(() => {
    const uid = firebaseUser?.uid;
    activeUnreadUidRef.current = uid;
    if (!uid) {
      readAtMsByChatRef.current = {};
      readAtBaselineInitRef.current = false;
      lastSeenIncomingMsgMsRef.current = {};
      notifiedChatStateRef.current = {};
      notifBaselineUidRef.current = null;
      setUnreadCountByChat({});
      return;
    }

    let hasSavedReadMap = false;
    try {
      hasSavedReadMap = localStorage.getItem(`mender_chat_read_at_${uid}`) !== null;
    } catch {
      hasSavedReadMap = false;
    }

    readAtMsByChatRef.current = readUidScopedStorageJson<Record<string, number>>(
      'mender_chat_read_at',
      uid,
      {}
    );
    readAtBaselineInitRef.current = hasSavedReadMap;
    lastSeenIncomingMsgMsRef.current = readUidScopedStorageJson<Record<string, number>>(
      'mender_chat_last_seen_ms',
      uid,
      {}
    );
    notifiedChatStateRef.current = readUidScopedStorageJson<
      Record<string, { msgMs: number; signature: string }>
    >('mender_notified_chats_state', uid, {});
    notifBaselineUidRef.current = null;
    setUnreadCountByChat(
      readUidScopedStorageJson<Record<string, number>>('mender_chat_unread_counts', uid, {})
    );
  }, [firebaseUser?.uid]);

  const markChatAsRead = useCallback(
    (chatId: string) => {
      const uid = firebaseUser?.uid;
      if (!uid || !chatId) return;
      const targetChat = chatsRef.current.find(c => c.chatId === chatId);
      const chatUpdatedMs = targetChat?.updatedAt ? extractTimestampMs(targetChat.updatedAt) : 0;
      const nowReadMs = Math.max(getSyncedNowMs(), chatUpdatedMs);

      readAtMsByChatRef.current[chatId] = nowReadMs;
      if (chatUpdatedMs > 0) {
        lastSeenIncomingMsgMsRef.current[chatId] = Math.max(
          lastSeenIncomingMsgMsRef.current[chatId] || 0,
          chatUpdatedMs
        );
        writeUidScopedStorageJson('mender_chat_last_seen_ms', uid, lastSeenIncomingMsgMsRef.current);
      }
      writeUidScopedStorageJson('mender_chat_read_at', uid, readAtMsByChatRef.current);

      setUnreadCountByChat(prev => {
        if (!prev[chatId]) return prev;
        const next = { ...prev };
        delete next[chatId];
        writeUidScopedStorageJson('mender_chat_unread_counts', uid, next);
        return next;
      });
    },
    [firebaseUser?.uid]
  );

  // Clear unread counter immediately when viewing a chat
  useEffect(() => {
    if (!firebaseUser?.uid || !activeChatId || activeTab !== 'chats') return;
    if (typeof document !== 'undefined' && document.hidden) return;
    markChatAsRead(activeChatId);
  }, [firebaseUser?.uid, activeChatId, activeTab, visibilityTick, markChatAsRead]);

  // Increment unread incoming counter ONLY when new incoming messages arrive
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || activeUnreadUidRef.current !== uid) return;
    if (chats.length === 0) return;

    const isWindowVisible = typeof document === 'undefined' || !document.hidden;

    // First time baseline initialization for existing chats: seed readAtMs so historical chats start with 0 badge
    if (!readAtBaselineInitRef.current) {
      const seededReadMap: Record<string, number> = { ...readAtMsByChatRef.current };
      const seededSeenMap: Record<string, number> = { ...lastSeenIncomingMsgMsRef.current };
      const nowMs = getSyncedNowMs();
      for (const c of chats) {
        const msgMs = c.updatedAt ? extractTimestampMs(c.updatedAt) : 0;
        seededReadMap[c.chatId] = Math.max(seededReadMap[c.chatId] || 0, msgMs, nowMs);
        if (msgMs > 0) {
          seededSeenMap[c.chatId] = Math.max(seededSeenMap[c.chatId] || 0, msgMs);
        }
      }
      readAtMsByChatRef.current = seededReadMap;
      lastSeenIncomingMsgMsRef.current = seededSeenMap;
      readAtBaselineInitRef.current = true;
      writeUidScopedStorageJson('mender_chat_read_at', uid, seededReadMap);
      writeUidScopedStorageJson('mender_chat_last_seen_ms', uid, seededSeenMap);
      return;
    }

    let readMapDirty = false;
    let seenMapDirty = false;
    const increments: Record<string, number> = {};

    for (const c of chats) {
      const msgMs = c.updatedAt ? extractTimestampMs(c.updatedAt) : 0;
      const isCurrentlyViewing =
        activeTab === 'chats' && activeChatId === c.chatId && isWindowVisible;

      if (isCurrentlyViewing) {
        const prevReadMs = readAtMsByChatRef.current[c.chatId] || 0;
        if (msgMs > prevReadMs) {
          readAtMsByChatRef.current[c.chatId] = Math.max(getSyncedNowMs(), msgMs);
          readMapDirty = true;
        }
        if (msgMs > (lastSeenIncomingMsgMsRef.current[c.chatId] || 0)) {
          lastSeenIncomingMsgMsRef.current[c.chatId] = msgMs;
          seenMapDirty = true;
        }
        continue;
      }

      if (!c.lastMessageSenderId || c.lastMessageSenderId === uid || msgMs <= 0) {
        if (!(c.chatId in readAtMsByChatRef.current)) {
          readAtMsByChatRef.current[c.chatId] = Math.max(getSyncedNowMs(), msgMs);
          readMapDirty = true;
        }
        if (msgMs > (lastSeenIncomingMsgMsRef.current[c.chatId] || 0)) {
          lastSeenIncomingMsgMsRef.current[c.chatId] = msgMs;
          seenMapDirty = true;
        }
        continue;
      }

      const prevReadMs = readAtMsByChatRef.current[c.chatId] || 0;
      const hasPrevSeen = c.chatId in lastSeenIncomingMsgMsRef.current;
      const prevSeenMs = lastSeenIncomingMsgMsRef.current[c.chatId] || 0;

      // If this chat appeared for the first time in lastSeen map with an already-existing message before session load,
      // record it as seen so F5 reloads never re-increment unread badges.
      if (!hasPrevSeen && msgMs <= sessionStartTimeMsRef.current) {
        lastSeenIncomingMsgMsRef.current[c.chatId] = msgMs;
        seenMapDirty = true;
        continue;
      }

      if (msgMs > prevReadMs && msgMs > prevSeenMs) {
        lastSeenIncomingMsgMsRef.current[c.chatId] = msgMs;
        seenMapDirty = true;
        if (!c.isArchived) {
          increments[c.chatId] = (increments[c.chatId] || 0) + 1;
        }
      }
    }

    if (readMapDirty) {
      writeUidScopedStorageJson('mender_chat_read_at', uid, readAtMsByChatRef.current);
    }
    if (seenMapDirty) {
      writeUidScopedStorageJson('mender_chat_last_seen_ms', uid, lastSeenIncomingMsgMsRef.current);
    }

    const incKeys = Object.keys(increments);
    if (incKeys.length > 0) {
      setUnreadCountByChat(prev => {
        const next = { ...prev };
        for (const cid of incKeys) {
          next[cid] = (next[cid] || 0) + increments[cid];
        }
        writeUidScopedStorageJson('mender_chat_unread_counts', uid, next);
        return next;
      });
    }
  }, [chats, firebaseUser?.uid, activeChatId, activeTab, visibilityTick]);

  const unreadChatsCount = React.useMemo(() => {
    let total = 0;
    for (const c of chats) {
      if (c.isArchived || c.isMuted) continue;
      total += unreadCountByChat[c.chatId] || 0;
    }
    return total;
  }, [chats, unreadCountByChat]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) {
      setSecChatPreview(null);
      return;
    }
    const stored = getSecurityPreview(uid);
    if (stored) {
      setSecChatPreview({ text: stored.lastMessageText, updatedAtSec: stored.updatedAtSec });
    }

    const onSecMessage = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.uid !== uid) return;
      if (detail.previewText) {
        setSecChatPreview({
          text: String(detail.previewText),
          updatedAtSec: Number(detail.updatedAtSec || Math.floor(Date.now() / 1000)),
        });
      }
      if (detail.chatId) {
        setChatPrefs(prev => {
          const cur = prev[detail.chatId];
          if (!cur || (!cur.isHidden && !cur.clearedAtMs)) return prev;
          const updated = {
            ...prev,
            [detail.chatId]: { ...cur, isHidden: false, clearedAtMs: 0 },
          };
          try {
            localStorage.setItem(`mender_chat_prefs_${uid}`, JSON.stringify(updated));
          } catch {
            // ignore
          }
          return updated;
        });
      }
      if (detail.message && activeChatId === detail.chatId) {
        const incomingMsg = detail.message as Message;
        setRawMessages(prev => {
          if (prev.some(m => m.messageId === incomingMsg.messageId)) return prev;
          return [...prev, incomingMsg].sort(compareMessagesChronologically);
        });
      }
    };

    const onSecCleared = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.uid !== uid) return;
      if (detail.previewText) {
        setSecChatPreview({
          text: String(detail.previewText),
          updatedAtSec: Number(detail.updatedAtSec || Math.floor(Date.now() / 1000)),
        });
      }
      if (activeChatId === detail.chatId) {
        setRawMessages([]);
      }
    };

    window.addEventListener('mender:security-message', onSecMessage);
    window.addEventListener('mender:security-cleared', onSecCleared);
    return () => {
      window.removeEventListener('mender:security-message', onSecMessage);
      window.removeEventListener('mender:security-cleared', onSecCleared);
    };
  }, [firebaseUser?.uid, activeChatId]);

  const allFilteredMessages: Message[] = React.useMemo(() => {
    if (!activeChatId) return rawMessages;
    const mem = memberships[activeChatId];
    const pref = chatPrefs[activeChatId];
    const clearedAtMs = Number(pref?.clearedAtMs ?? mem?.clearedAtMs ?? 0);

    const existingIds = new Set(rawMessages.map(m => m.messageId));
    const queuedForActive: Message[] = pendingOutbox
      .filter(item => item.chatId === activeChatId && !existingIds.has(item.messageId))
      .map(item => ({
        messageId: item.messageId,
        chatId: item.chatId,
        senderId: item.senderId,
        senderName: item.senderName,
        senderAvatar: item.senderAvatar,
        recipientId: item.recipientId,
        chatVisibility: item.chatVisibility,
        type: item.type,
        content: item.content,
        mediaUrl:
          getSyncCachedMediaUrl(item.localPreviewUrl, item.messageId) ||
          item.localPreviewUrl ||
          '',
        mediaItems: item.mediaItems?.map((mi, idx) => ({
          url:
            getSyncCachedMediaUrl(mi.localPreviewUrl, `${item.messageId}_${idx}`) ||
            mi.localPreviewUrl ||
            '',
          type: mi.type,
          name: mi.name,
          size: mi.size,
        })),
        mediaName: item.mediaFilename,
        mediaSize: item.mediaSize,
        duration: item.duration,
        status: item.attempts > 0 && item.lastError ? 'error' : 'pending',
        localError: item.lastError,
        likesCount: 0,
        replyToId: item.replyTo?.messageId,
        replyToSender: item.replyTo?.senderName,
        replyToText: item.replyTo?.content,
        forwardedFromName: item.forwardedFromName,
        createdAt: toTimestampObject(item.createdAtMs),
        updatedAt: toTimestampObject(item.createdAtMs),
      }));

    const combined = [...rawMessages, ...queuedForActive]
      .filter(m => !deletedMessageIdsRef.current.has(m.messageId))
      .map(m => {
        const overlay = editedMessagesOverlayRef.current.get(m.messageId);
        if (!overlay) return m;
        return m.content === overlay.content
          ? m
          : { ...m, content: overlay.content, updatedAt: { seconds: overlay.updatedAtSec } };
      })
      .sort(compareMessagesChronologically);

    if (!clearedAtMs) return combined;
    return combined.filter(m => extractTimestampMs(m.createdAt, m.messageId) > clearedAtMs);
  }, [rawMessages, pendingOutbox, activeChatId, memberships, chatPrefs]);

  const hasMoreMessages = allFilteredMessages.length > messagesLimit;
  const messages: Message[] = React.useMemo(() => {
    if (allFilteredMessages.length <= messagesLimit) return allFilteredMessages;
    return allFilteredMessages.slice(-messagesLimit);
  }, [allFilteredMessages, messagesLimit]);

  const loadMoreMessages = useCallback(() => {
    setMessagesLimit(prev => prev + 60);
  }, []);

  const publicChannelsAndGroups: Chat[] = React.useMemo(() => {
    return Object.values(publicChatsMap).sort((a, b) => (b.membersCount || 0) - (a.membersCount || 0));
  }, [publicChatsMap]);

  const activeChat: Chat | null = React.useMemo(() => {
    if (!activeChatId) return null;
    return (
      chats.find(c => c.chatId === activeChatId) ||
      publicChatsMap[activeChatId] ||
      null
    );
  }, [activeChatId, chats, publicChatsMap]);

  const activeCallChat: Chat | null = React.useMemo(() => {
    if (!activeCall?.chatId) return null;
    const cid = activeCall.chatId;
    const baseChat =
      activeCallChatDirect ||
      ownedChatsMap[cid] ||
      peerChatsMap[cid] ||
      memberFetchedChatsMap[cid] ||
      publicChatsMap[cid] ||
      chats.find(c => c.chatId === cid) ||
      null;
    if (!baseChat) return null;
    const resolvedRole =
      baseChat.myRole ||
      memberships[cid]?.role ||
      chats.find(c => c.chatId === cid)?.myRole ||
      (firebaseUser?.uid && baseChat.ownerId === firebaseUser.uid ? 'owner' : undefined);
    return resolvedRole ? { ...baseChat, myRole: resolvedRole } : baseChat;
  }, [
    activeCall?.chatId,
    activeCallChatDirect,
    ownedChatsMap,
    peerChatsMap,
    memberFetchedChatsMap,
    publicChatsMap,
    chats,
    memberships,
    firebaseUser?.uid,
  ]);

  // Wallpaper helpers
  const getEffectiveWallpaper = useCallback(
    (chatId?: string | null): WallpaperConfig | null => {
      if (chatId && wallpaperConfigs[chatId]) {
        return wallpaperConfigs[chatId];
      }
      return wallpaperConfigs['global'] || null;
    },
    [wallpaperConfigs]
  );

  const saveWallpaperConfig = async (
    scopeId: string,
    config: Omit<WallpaperConfig, 'scopeId' | 'userId' | 'updatedAt'>
  ) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const cleanScope = sanitizeId(scopeId);
    const docRef = doc(db, 'users', uid, 'wallpaper_configs', cleanScope);

    const payload: WallpaperConfig = {
      scopeId: cleanScope,
      userId: uid,
      wallpaperId: sanitizeId(config.wallpaperId),
      sourceType: config.sourceType,
      imageUrl: (config.imageUrl || '').slice(0, 800000),
      backgroundColor: (config.backgroundColor || '#020617').slice(0, 32),
      dimming: Math.max(0, Math.min(90, Math.round(config.dimming))),
      brightness: Math.max(50, Math.min(150, Math.round(config.brightness))),
      blur: Math.max(0, Math.min(30, Math.round(config.blur))),
      scale: Math.max(100, Math.min(300, Math.round(config.scale))),
      posX: Math.max(-100, Math.min(100, Math.round(config.posX))),
      posY: Math.max(-100, Math.min(100, Math.round(config.posY))),
      updatedAt: serverTimestamp(),
    };

    // Optimistically apply wallpaper config immediately in UI
    setWallpaperConfigs(prev => ({
      ...prev,
      [cleanScope]: payload,
    }));

    if (!hasCloudAuth) return;

    try {
      const existing = wallpaperConfigs[cleanScope];
      if (existing) {
        await updateDoc(docRef, {
          wallpaperId: payload.wallpaperId,
          sourceType: payload.sourceType,
          imageUrl: payload.imageUrl,
          backgroundColor: payload.backgroundColor,
          dimming: payload.dimming,
          brightness: payload.brightness,
          blur: payload.blur,
          scale: payload.scale,
          posX: payload.posX,
          posY: payload.posY,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(docRef, payload);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/wallpaper_configs/${cleanScope}`);
    }
  };

  const resetWallpaperConfig = async (scopeId: string) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const cleanScope = sanitizeId(scopeId);
    if (!wallpaperConfigs[cleanScope]) return;
    setWallpaperConfigs(prev => {
      const next = { ...prev };
      delete next[cleanScope];
      return next;
    });
    if (!hasCloudAuth) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'wallpaper_configs', cleanScope));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/wallpaper_configs/${cleanScope}`);
    }
  };

  const uploadCustomWallpaper = async (
    blob: Blob,
    name: string,
    onProgress: (pct: number) => void
  ): Promise<CustomWallpaper> => {
    if (!firebaseUser) throw new Error('Необходима авторизация');
    const uid = firebaseUser.uid;
    const wallpaperId = sanitizeId(`cwp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

    const { imageUrl, storagePath } = await uploadWallpaperWithProgress(
      blob,
      uid,
      wallpaperId,
      onProgress
    );

    const newWp: CustomWallpaper = {
      wallpaperId,
      userId: uid,
      name: (name || 'Мой фон').trim().slice(0, 80),
      imageUrl: imageUrl.slice(0, 800000),
      storagePath: storagePath.slice(0, 500),
      mimeType: (blob.type || 'image/jpeg').slice(0, 40),
      sizeBytes: Math.min(10485760, blob.size),
      createdAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'users', uid, 'custom_wallpapers', wallpaperId), newWp);
      return newWp;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}/custom_wallpapers/${wallpaperId}`);
    }
  };

  const deleteCustomWallpaper = async (wallpaper: CustomWallpaper) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    await deleteStorageWallpaper(wallpaper.storagePath);
    try {
      await deleteDoc(doc(db, 'users', uid, 'custom_wallpapers', wallpaper.wallpaperId));
      // Also reset any config that was using this deleted custom wallpaper
      for (const [scopeId, cfg] of Object.entries(wallpaperConfigs)) {
        if (cfg.wallpaperId === wallpaper.wallpaperId) {
          await deleteDoc(doc(db, 'users', uid, 'wallpaper_configs', scopeId));
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/custom_wallpapers/${wallpaper.wallpaperId}`);
    }
  };

  const createCustomSticker = async (params: {
    name: string;
    emojiTag?: string;
    packName?: string;
    imageBlobOrDataUrl: Blob | string;
  }): Promise<CustomSticker> => {
    if (!firebaseUser) throw new Error('Необходима авторизация');
    const uid = firebaseUser.uid;
    const stickerId = sanitizeId(`stk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

    let finalImageUrl = '';
    if (typeof params.imageBlobOrDataUrl === 'string') {
      finalImageUrl = params.imageBlobOrDataUrl;
    } else {
      finalImageUrl = await prepareStickerDataUrl(params.imageBlobOrDataUrl, 384, 190000);
    }

    if (!finalImageUrl) {
      throw new Error('Не удалось подготовить изображение стикера.');
    }

    const cleanName = (params.name || 'Мой стикер').trim().slice(0, 60) || 'Мой стикер';
    const cleanEmoji = (params.emojiTag || '✨').trim().slice(0, 16);
    const cleanPack = (params.packName || 'Мои стикеры').trim().slice(0, 60) || 'Мои стикеры';

    const localSticker: CustomSticker = {
      stickerId,
      userId: uid,
      name: cleanName,
      emojiTag: cleanEmoji,
      imageUrl: finalImageUrl.slice(0, 290000),
      packName: cleanPack,
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
    };

    setCustomStickers(prev => {
      const next = [localSticker, ...prev.filter(s => s.stickerId !== stickerId)];
      void saveOfflineSnapshot(`custom_stickers_${uid}`, sanitizeForSnapshot(next));
      return next;
    });

    if (!hasCloudAuth) {
      return localSticker;
    }

    try {
      await setDoc(doc(db, 'users', uid, 'custom_stickers', stickerId), {
        stickerId,
        userId: uid,
        name: cleanName,
        emojiTag: cleanEmoji,
        imageUrl: localSticker.imageUrl,
        packName: cleanPack,
        createdAt: serverTimestamp(),
      });
      return localSticker;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}/custom_stickers/${stickerId}`);
    }
  };

  const deleteCustomSticker = async (stickerId: string) => {
    if (!firebaseUser || !stickerId) return;
    const uid = firebaseUser.uid;
    setCustomStickers(prev => {
      const next = prev.filter(s => s.stickerId !== stickerId);
      void saveOfflineSnapshot(`custom_stickers_${uid}`, sanitizeForSnapshot(next));
      return next;
    });
    if (!hasCloudAuth) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'custom_stickers', stickerId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/custom_stickers/${stickerId}`);
    }
  };

  // Listen to activeChat members and messages in real-time + load/save offline snapshots & media cache
  useEffect(() => {
    const currentProfile = profileRef.current;
    if (!activeChat || !firebaseUser?.uid || !currentProfile) {
      setActiveChatMembers([]);
      setRawMessages([]);
      return;
    }

    const chatId = activeChat.chatId;
    const uid = firebaseUser.uid;
    const isSystemSecChat = chatId.startsWith('chat_system_security_');
    const isSystemChannelsChat = chatId.startsWith('chat_system_channels_');
    let isCurrentEffect = true;
    const secLocalMap = new Map<string, Message>();
    let cachedSecLoaded = !isSystemSecChat;
    let sentMsgs: Message[] = [];
    let receivedMsgs: Message[] = [];
    let cloudSnapshotReceived = false;

    const persistAndCacheMessages = (
      list: Message[],
      allowPersist = true,
      serverConfirmedIds?: Set<string>
    ) => {
      if (!isCurrentEffect) return;

      const listIds = new Set<string>();
      const nowRealMs = Date.now();
      for (const m of list) {
        listIds.add(m.messageId);
        if (committedOptimisticMsgsRef.current.has(m.messageId)) {
          committedOptimisticMsgsRef.current.delete(m.messageId);
        }
        const sentClientMs = onlineSendClientMsRef.current.get(m.messageId);
        if (sentClientMs && (!serverConfirmedIds || serverConfirmedIds.has(m.messageId))) {
          const serverCreatedMs = extractTimestampMs(m.createdAt);
          if (serverCreatedMs > 0) {
            onlineSendClientMsRef.current.delete(m.messageId);
            if (nowRealMs - sentClientMs < 15000) {
              calibrateServerClockOffset(serverCreatedMs, Math.round((sentClientMs + nowRealMs) / 2));
            }
          }
        }
      }

      const cleanedIncoming = list
        .filter(m => m?.messageId && !deletedMessageIdsRef.current.has(m.messageId))
        .map(m => {
          const overlay = editedMessagesOverlayRef.current.get(m.messageId);
          if (!overlay) return m;
          return m.content === overlay.content
            ? m
            : { ...m, content: overlay.content, updatedAt: { seconds: overlay.updatedAtSec } };
        });

      const bufferedForChat: Message[] = [];
      committedOptimisticMsgsRef.current.forEach((entry, id) => {
        if (deletedMessageIdsRef.current.has(id)) {
          committedOptimisticMsgsRef.current.delete(id);
          return;
        }
        if (nowRealMs - entry.committedAtMs > 25000) {
          committedOptimisticMsgsRef.current.delete(id);
          return;
        }
        if (entry.msg.chatId === chatId && !listIds.has(id)) {
          const overlay = editedMessagesOverlayRef.current.get(id);
          bufferedForChat.push(
            overlay && entry.msg.content !== overlay.content
              ? { ...entry.msg, content: overlay.content, updatedAt: { seconds: overlay.updatedAtSec } }
              : entry.msg
          );
        }
      });

      const finalList =
        bufferedForChat.length > 0
          ? [...cleanedIncoming, ...bufferedForChat].sort(compareMessagesChronologically)
          : cleanedIncoming;

      setRawMessages(finalList);
      if (allowPersist && finalList.length > 0) {
        void saveOfflineSnapshot(`chat_messages_${uid}_${chatId}`, sanitizeForSnapshot(finalList.slice(-150)));
        if (typeof navigator === 'undefined' || navigator.onLine) {
          finalList.slice(-30).forEach(m => {
            if (m.mediaUrl && /^https?:\/\//i.test(m.mediaUrl)) {
              const fallbackMime =
                m.type === 'image'
                  ? 'image/jpeg'
                  : m.type === 'voice'
                  ? 'audio/webm'
                  : m.type === 'file'
                  ? 'application/octet-stream'
                  : 'video/mp4';
              void cacheMediaUrlForOffline(m.mediaUrl, m.messageId, fallbackMime);
            }
          });
        }
      }
    };

    const mergePrivateMsgs = (serverConfirmedIds?: Set<string>) => {
      const map = new Map<string, Message>();
      if (isSystemSecChat) {
        secLocalMap.forEach((m, id) => map.set(id, m));
      }
      [...sentMsgs, ...receivedMsgs].forEach(m => map.set(m.messageId, m));
      let sorted = Array.from(map.values()).sort(compareMessagesChronologically);
      if (isSystemChannelsChat && sorted.length === 0) {
        sorted = [
          {
            messageId: `msg_chbot_welcome_${uid}`,
            chatId,
            senderId: 'mender_channels_bot',
            senderName: 'Управление каналами и группами',
            senderAvatar: '/icon.svg',
            recipientId: uid,
            chatVisibility: 'private',
            type: 'text',
            content: `👋 Привет! Я официальный бот «Управление каналами и группами» в Mender.

Я помогаю:
👑 Передавать права владельца каналов и групп другим администраторам при вашем выходе.
📨 Принимать предложения стать владельцем с кнопками «Принять» и «Отказаться».
👥 Контролировать заявки на вступление и приватные ссылки.

Чтобы передать права владельца:
1. Откройте нужный канал или группу.
2. Нажмите «Информация» ➔ «Покинуть».
3. Выберите «Покинуть и передать права» и укажите администратора.`,
            mediaUrl: '',
            duration: 0,
            status: 'delivered',
            likesCount: 0,
            createdAt: { seconds: 1700000000 },
            updatedAt: { seconds: 1700000000 },
          },
        ];
      }
      persistAndCacheMessages(sorted, cachedSecLoaded, serverConfirmedIds);
    };

    const onSecEffectMessage = (e: Event) => {
      if (!isSystemSecChat || !isCurrentEffect) return;
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.uid !== uid || detail.chatId !== chatId || !detail.message) return;
      const incomingMsg = detail.message as Message;
      secLocalMap.set(incomingMsg.messageId, incomingMsg);
      if (cloudSnapshotReceived || !hasCloudAuth) {
        mergePrivateMsgs();
      }
    };

    const onSecEffectCleared = (e: Event) => {
      if (!isSystemSecChat || !isCurrentEffect) return;
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.uid !== uid || detail.chatId !== chatId) return;
      secLocalMap.clear();
      setRawMessages([]);
    };

    if (isSystemSecChat && typeof window !== 'undefined') {
      window.addEventListener('mender:security-message', onSecEffectMessage);
      window.addEventListener('mender:security-cleared', onSecEffectCleared);
    }

    loadOfflineSnapshot<Message[]>(`chat_messages_${uid}_${chatId}`).then(cachedMsgs => {
      if (!isCurrentEffect) return;
      if (cachedMsgs && cachedMsgs.length > 0) {
        cachedMsgs.forEach(m => {
          if (!secLocalMap.has(m.messageId)) {
            secLocalMap.set(m.messageId, m);
          }
        });
      }
      cachedSecLoaded = true;
      if (isSystemSecChat) {
        mergePrivateMsgs();
      } else {
        const initialList = Array.from(secLocalMap.values()).sort(compareMessagesChronologically);
        if (!cloudSnapshotReceived && initialList.length > 0) {
          setRawMessages(initialList);
        }
      }
    });

    if (!hasCloudAuth || chatId.startsWith('local_')) {
      setActiveChatMembers([
        {
          chatId,
          userId: uid,
          role: 'owner',
          displayName: currentProfile.displayName,
          avatarUrl: currentProfile.avatarUrl,
        },
      ]);
      return () => {
        isCurrentEffect = false;
        if (isSystemSecChat && typeof window !== 'undefined') {
          window.removeEventListener('mender:security-message', onSecEffectMessage);
          window.removeEventListener('mender:security-cleared', onSecEffectCleared);
        }
      };
    }

    let unsubMembers: (() => void) | null = null;
    let unsubOwnMember: (() => void) | null = null;
    let unsubMessages1: (() => void) | null = null;
    let unsubMessages2: (() => void) | null = null;
    let unsubAllMemberMessages: (() => void) | null = null;

    const attachFullMembersQuery = () => {
      if (unsubMembers) return;
      const membersQuery = query(
        collection(db, 'chats', chatId, 'members'),
        where('chatId', '==', chatId),
        where('role', 'in', ['owner', 'admin', 'moderator', 'member'])
      );
      unsubMembers = subscribeWithRecovery(
        onErr =>
          onSnapshot(
            membersQuery,
            snap => {
              if (!isCurrentEffect) return;
              setActiveChatMembers(snap.docs.map(d => d.data() as ChatMember));
            },
            onErr
          ),
        err => handleFirestoreError(err, OperationType.LIST, `chats/${chatId}/members`)
      );
    };

    const attachFallbackOwnMessages = () => {
      if (unsubAllMemberMessages || unsubMessages1 || unsubMessages2) return;
      const sentQuery = query(
        collection(db, 'chats', chatId, 'messages'),
        where('chatId', '==', chatId),
        where('senderId', '==', uid)
      );
      const recQuery = query(
        collection(db, 'chats', chatId, 'messages'),
        where('chatId', '==', chatId),
        where('recipientId', '==', uid)
      );

      if (!isSystemSecChat) {
        unsubMessages1 = subscribeWithRecovery(
          onErr =>
            onSnapshot(
              sentQuery,
              snap => {
                cloudSnapshotReceived = true;
                const confirmed = new Set<string>();
                sentMsgs = snap.docs.map(d => {
                  const data = d.data() as Message;
                  if (!d.metadata?.hasPendingWrites) confirmed.add(data.messageId);
                  return data;
                });
                mergePrivateMsgs(confirmed);
                if (!snap.metadata?.fromCache) markCloudSynced();
              },
              onErr
            ),
          err => handleFirestoreError(err, OperationType.LIST, `chats/${chatId}/messages (sent)`)
        );
      }

      unsubMessages2 = subscribeWithRecovery(
        onErr =>
          onSnapshot(
            recQuery,
            snap => {
              cloudSnapshotReceived = true;
              const confirmed = new Set<string>();
              receivedMsgs = snap.docs.map(d => {
                const data = d.data() as Message;
                if (!d.metadata?.hasPendingWrites) confirmed.add(data.messageId);
                return data;
              });
              mergePrivateMsgs(confirmed);
              if (!snap.metadata?.fromCache) markCloudSynced();
            },
            onErr
          ),
        err => {
          if (!isSystemSecChat) {
            handleFirestoreError(err, OperationType.LIST, `chats/${chatId}/messages (received)`);
          }
        }
      );
    };

    const attachMemberAllMessagesQuery = () => {
      if (unsubAllMemberMessages) return;
      if (unsubMessages1) {
        unsubMessages1();
        unsubMessages1 = null;
      }
      if (unsubMessages2) {
        unsubMessages2();
        unsubMessages2 = null;
      }
      const memberMsgQuery = query(
        collection(db, 'chats', chatId, 'messages'),
        where('chatId', '==', chatId)
      );
      unsubAllMemberMessages = subscribeWithRecovery(
        onErr =>
          onSnapshot(
            memberMsgQuery,
            snap => {
              cloudSnapshotReceived = true;
              const confirmed = new Set<string>();
              const list = snap.docs
                .map(d => {
                  const data = d.data() as Message;
                  if (!d.metadata?.hasPendingWrites) confirmed.add(data.messageId);
                  return data;
                })
                .sort(compareMessagesChronologically);
              persistAndCacheMessages(list, true, confirmed);
              if (!snap.metadata?.fromCache) markCloudSynced();
            },
            onErr
          ),
        err => handleFirestoreError(err, OperationType.LIST, `chats/${chatId}/messages (member)`)
      );
    };

    const isRestrictedMembersView =
      activeChat.type === 'channel' ||
      (activeChat.type === 'group' && Boolean(activeChat.hideMembersList));
    const isGroupOrChannel = activeChat.type === 'group' || activeChat.type === 'channel';

    if (isSystemSecChat || isSystemChannelsChat) {
      setActiveChatMembers([
        {
          chatId,
          userId: uid,
          role: 'owner',
          displayName: currentProfile.displayName,
          avatarUrl: currentProfile.avatarUrl,
        },
      ]);
      attachFallbackOwnMessages();
    } else {
      if (!isRestrictedMembersView || activeChat.ownerId === uid) {
        attachFullMembersQuery();
      }

      if (activeChat.visibility === 'public') {
        const pubMsgQuery = query(
          collection(db, 'chats', chatId, 'messages'),
          where('chatId', '==', chatId),
          where('chatVisibility', '==', 'public')
        );
        unsubMessages1 = subscribeWithRecovery(
          onErr =>
            onSnapshot(
              pubMsgQuery,
              snap => {
                cloudSnapshotReceived = true;
                const confirmed = new Set<string>();
                const list = snap.docs
                  .map(d => {
                    const data = d.data() as Message;
                    if (!d.metadata?.hasPendingWrites) confirmed.add(data.messageId);
                    return data;
                  })
                  .sort(compareMessagesChronologically);
                persistAndCacheMessages(list, true, confirmed);
                if (!snap.metadata?.fromCache) markCloudSynced();
              },
              onErr
            ),
          err => handleFirestoreError(err, OperationType.LIST, `chats/${chatId}/messages`)
        );
      } else if (!isGroupOrChannel) {
        attachFallbackOwnMessages();
      }

      // Check own membership doc so private group/channel members receive ALL incoming messages (via isChatMember rule)
      if (isRestrictedMembersView || (isGroupOrChannel && activeChat.visibility !== 'public')) {
        const ownMemberRef = doc(db, 'chats', chatId, 'members', uid);
        unsubOwnMember = subscribeWithRecovery(
          onErr =>
            onSnapshot(
              ownMemberRef,
              ownSnap => {
                if (!isCurrentEffect) return;
                const ownMember = ownSnap.exists() ? (ownSnap.data() as ChatMember) : null;
                if (isRestrictedMembersView && activeChat.ownerId !== uid) {
                  const isStaff =
                    ownMember?.role === 'owner' ||
                    ownMember?.role === 'admin' ||
                    ownMember?.role === 'moderator';
                  if (isStaff) {
                    attachFullMembersQuery();
                  } else {
                    if (unsubMembers) {
                      unsubMembers();
                      unsubMembers = null;
                    }
                    setActiveChatMembers(ownMember ? [ownMember] : []);
                  }
                }
                if (isGroupOrChannel && activeChat.visibility !== 'public') {
                  if (ownMember) {
                    attachMemberAllMessagesQuery();
                  } else if (!unsubAllMemberMessages) {
                    attachFallbackOwnMessages();
                  }
                }
              },
              onErr
            ),
          err => handleFirestoreError(err, OperationType.GET, `chats/${chatId}/members/${uid}`)
        );
      }
    }

    let relayPollTimer: number | null = null;
    const pollRelayMessages = async () => {
      if (!isCurrentEffect || isSystemSecChat || isSystemChannelsChat) return;
      const relayMsgs = await relayReadCollection<Message>(`chats/${chatId}/messages`, 150);
      if (!isCurrentEffect || relayMsgs.length === 0) return;
      setRawMessages(prev => {
        const merged = new Map<string, Message>();
        prev.forEach(m => {
          if (m?.messageId && !deletedMessageIdsRef.current.has(m.messageId)) {
            merged.set(m.messageId, m);
          }
        });
        relayMsgs.forEach(m => {
          if (!m?.messageId || deletedMessageIdsRef.current.has(m.messageId)) return;
          const overlay = editedMessagesOverlayRef.current.get(m.messageId);
          merged.set(
            m.messageId,
            overlay && m.content !== overlay.content
              ? { ...m, content: overlay.content, updatedAt: { seconds: overlay.updatedAtSec } }
              : m
          );
        });
        const sorted = Array.from(merged.values()).sort(compareMessagesChronologically);
        void saveOfflineSnapshot(`chat_messages_${uid}_${chatId}`, sanitizeForSnapshot(sorted.slice(-150)));
        return sorted;
      });
    };

    const syncRelayPolling = (mode: 'firebase' | 'server_failover') => {
      if (mode === 'server_failover' && !isSystemSecChat && !isSystemChannelsChat) {
        void pollRelayMessages();
        if (relayPollTimer === null) {
          relayPollTimer = window.setInterval(() => {
            void pollRelayMessages();
          }, 2200);
        }
      } else if (relayPollTimer !== null) {
        window.clearInterval(relayPollTimer);
        relayPollTimer = null;
      }
    };
    syncRelayPolling(getBackendMode());
    const unsubRelayMode = subscribeBackendMode(syncRelayPolling);

    return () => {
      isCurrentEffect = false;
      unsubRelayMode();
      if (relayPollTimer !== null) window.clearInterval(relayPollTimer);
      if (isSystemSecChat && typeof window !== 'undefined') {
        window.removeEventListener('mender:security-message', onSecEffectMessage);
        window.removeEventListener('mender:security-cleared', onSecEffectCleared);
      }
      if (unsubOwnMember) unsubOwnMember();
      if (unsubMembers) unsubMembers();
      if (unsubAllMemberMessages) unsubAllMemberMessages();
      if (unsubMessages1) unsubMessages1();
      if (unsubMessages2) unsubMessages2();
    };
  }, [
    activeChat?.chatId,
    activeChat?.type,
    activeChat?.visibility,
    activeChat?.hideMembersList,
    activeChat?.ownerId,
    firebaseUser?.uid,
    Boolean(profile),
    hasCloudAuth,
  ]);

  // Automatically mark unread incoming messages as 'read' when the user actively views a chat
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || !hasCloudAuth || !isOnline || !activeChat?.chatId) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const chatId = activeChat.chatId;
    if (chatId.startsWith('local_') || chatId.startsWith('chat_system_security_') || chatId.startsWith('chat_system_channels_')) return;

    const unreadIncoming = rawMessages.filter(
      m =>
        m.chatId === chatId &&
        m.senderId !== uid &&
        m.senderId !== 'mender_security_bot' &&
        m.senderId !== 'mender_channels_bot' &&
        m.status !== 'read' &&
        m.status !== 'pending' &&
        m.status !== 'error'
    );
    if (unreadIncoming.length === 0) return;

    const batch = writeBatch(db);
    unreadIncoming.slice(0, 20).forEach(m => {
      batch.update(doc(db, 'chats', chatId, 'messages', m.messageId), {
        status: 'read',
        updatedAt: serverTimestamp(),
      });
    });
    batch.commit().catch(() => {
      // Ignore transient offline or permission errors when updating read status
    });
  }, [activeChat?.chatId, firebaseUser?.uid, hasCloudAuth, isOnline, rawMessages, visibilityTick]);

  const watchTypingIdsKey = React.useMemo(() => {
    if (!firebaseUser || !profile || !hasCloudAuth) return '';
    const ids = new Set<string>();
    if (activeChatId && !activeChatId.startsWith('chat_system_security_') && !activeChatId.startsWith('chat_system_channels_')) {
      ids.add(activeChatId);
    }
    for (const c of chats) {
      if (ids.size >= 12) break;
      if (!c.isArchived && !c.chatId.startsWith('chat_system_security_') && !c.chatId.startsWith('chat_system_channels_')) {
        ids.add(c.chatId);
      }
    }
    return Array.from(ids).sort().join('|');
  }, [activeChatId, chats, firebaseUser, profile, hasCloudAuth]);

  useEffect(() => {
    if (!watchTypingIdsKey || !firebaseUser?.uid || !hasCloudAuth) {
      setRawTypingMap({});
      return;
    }
    const uid = firebaseUser.uid;
    const chatIds = watchTypingIdsKey.split('|').filter(Boolean);
    const unsubs: (() => void)[] = [];

    chatIds.forEach(chatId => {
      const typingQuery = query(
        collection(db, 'chats', chatId, 'typing'),
        where('chatId', '==', chatId),
        where('isTyping', '==', true)
      );
      const unsub = onSnapshot(
        typingQuery,
        snap => {
          const others = snap.docs
            .map(d => d.data() as TypingStatus)
            .filter(t => t.userId !== uid && t.isTyping);
          setRawTypingMap(prev => {
            if (others.length === 0 && !(chatId in prev)) return prev;
            const next = { ...prev };
            if (others.length === 0) {
              delete next[chatId];
            } else {
              next[chatId] = others;
            }
            return next;
          });
        },
        () => {}
      );
      unsubs.push(unsub);
    });

    return () => {
      unsubs.forEach(u => u());
    };
  }, [watchTypingIdsKey, firebaseUser?.uid, hasCloudAuth]);

  const hasAnyRawTyping = React.useMemo(
    () => Object.values(rawTypingMap).some(list => list.length > 0),
    [rawTypingMap]
  );

  useEffect(() => {
    if (!hasAnyRawTyping) return;
    setTypingNowMs(Date.now());
    const timer = window.setInterval(() => {
      setTypingNowMs(Date.now());
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasAnyRawTyping]);

  const typingUsersByChat: Record<string, TypingStatus[]> = React.useMemo(() => {
    const out: Record<string, TypingStatus[]> = {};
    for (const [chatId, list] of Object.entries(rawTypingMap)) {
      const fresh = list.filter(item => {
        if (!item.isTyping) return false;
        if (!item.updatedAt) return true;
        const updatedMs = extractTimestampMs(item.updatedAt);
        return typingNowMs - updatedMs < 7000;
      });
      if (fresh.length > 0) {
        out[chatId] = fresh;
      }
    }
    return out;
  }, [rawTypingMap, typingNowMs]);

  const setChatTyping = useCallback(
    async (chatId: string, isTyping: boolean) => {
      if (!firebaseUser || !profile || !chatId || !hasCloudAuth) return;
      if (chatId.startsWith('chat_system_security_') || chatId.startsWith('local_')) return;
      const uid = firebaseUser.uid;
      const cleanChatId = sanitizeId(chatId);
      const displayName = (profile.displayName || profile.username || 'Пользователь')
        .trim()
        .slice(0, 80);
      try {
        await setDoc(doc(db, 'chats', cleanChatId, 'typing', uid), {
          chatId: cleanChatId,
          userId: uid,
          displayName: displayName || 'Пользователь',
          isTyping,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore transient typing sync failures (offline / permissions on virtual/readonly chats)
      }
    },
    [firebaseUser, profile, hasCloudAuth]
  );

  const startDirectChatWithUser = async (peerUser: UserPublic): Promise<string> => {
    if (!firebaseUser || !profile) throw new Error('Необходима авторизация');
    const myUid = firebaseUser.uid;
    const peerUid = sanitizeId(peerUser.uid);
    if (!peerUid) throw new Error('Некорректный идентификатор собеседника');

    const sortedPair = [myUid, peerUid].sort();
    const chatId = sanitizeId(`dm_${sortedPair[0].slice(0, 20)}_${sortedPair[1].slice(0, 20)}`);

    const safePeerName =
      (peerUser.displayName || peerUser.username || 'Собеседник').trim().slice(0, 100) ||
      'Собеседник';
    const safePeerMemberName = safePeerName.slice(0, 80) || 'Собеседник';
    const safePeerUsername = (peerUser.username || 'user').trim().slice(0, 40) || 'user';
    const safePeerAvatar = (peerUser.avatarUrl || '').slice(0, 2000);
    const safeMyName =
      (profile.displayName || profile.username || 'Пользователь').trim().slice(0, 80) ||
      'Пользователь';
    const safeMyAvatar = (profile.avatarUrl || '').slice(0, 2000);

    const existing = chats.find(c => c.chatId === chatId);
    if (existing) {
      if (chatPrefs[chatId]?.isHidden || memberships[chatId]?.isHidden) {
        await upsertChatPreference(chatId, { isHidden: false });
      }
      setActiveChatId(chatId);
      setActiveTab('chats');
      return chatId;
    }

    if (!hasCloudAuth) {
      const nowTs = { seconds: Math.floor(Date.now() / 1000) };
      const localChat: Chat = {
        chatId,
        type: 'direct',
        visibility: 'private',
        name: safePeerName,
        description: `Личный диалог с @${safePeerUsername}`.slice(0, 500),
        avatarUrl: safePeerAvatar,
        ownerId: myUid,
        peerUserId: peerUid,
        membersCount: 2,
        lastMessageText: 'Диалог создан',
        lastMessageType: 'text',
        lastMessageSenderId: myUid,
        createdAt: nowTs,
        updatedAt: nowTs,
      };
      setOwnedChatsMap(prev => ({ ...prev, [chatId]: localChat }));
      await upsertChatPreference(chatId, { isHidden: false });
      setActiveChatId(chatId);
      setActiveTab('chats');
      return chatId;
    }

    try {
      const chatRef = doc(db, 'chats', chatId);
      const snap = await getDoc(chatRef);
      const myMemberRef = doc(db, 'chats', chatId, 'members', myUid);
      const myMemRef = doc(db, 'users', myUid, 'memberships', chatId);

      if (!snap.exists()) {
        // Clean up any leftover own member/membership docs (e.g. after partial deleteChatForBoth)
        const [myMemberSnap, myMemSnap] = await Promise.all([
          getDoc(myMemberRef).catch(() => null),
          getDoc(myMemRef).catch(() => null),
        ]);
        if (myMemberSnap?.exists()) {
          await deleteDoc(myMemberRef).catch(() => {});
        }
        if (myMemSnap?.exists()) {
          await deleteDoc(myMemRef).catch(() => {});
        }

        const coreBatch = writeBatch(db);
        const newChat: Chat = {
          chatId,
          type: 'direct',
          visibility: 'private',
          name: safePeerName,
          description: `Личный диалог с @${safePeerUsername}`.slice(0, 500),
          avatarUrl: safePeerAvatar,
          ownerId: myUid,
          peerUserId: peerUid,
          membersCount: 2,
          lastMessageText: 'Диалог создан',
          lastMessageType: 'text',
          lastMessageSenderId: myUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        coreBatch.set(chatRef, newChat);
        coreBatch.set(myMemberRef, {
          chatId,
          userId: myUid,
          role: 'owner',
          displayName: safeMyName,
          avatarUrl: safeMyAvatar,
          joinedAt: serverTimestamp(),
        });
        coreBatch.set(myMemRef, {
          userId: myUid,
          chatId,
          role: 'owner',
          isPinned: false,
          isMuted: false,
          isHidden: false,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await coreBatch.commit();

        // Add peer member/membership separately so orphaned docs from prior deletion never abort chat creation
        if (peerUid !== myUid) {
          await Promise.all([
            setDoc(doc(db, 'chats', chatId, 'members', peerUid), {
              chatId,
              userId: peerUid,
              role: 'member',
              displayName: safePeerMemberName,
              avatarUrl: safePeerAvatar,
              joinedAt: serverTimestamp(),
            }).catch(() => {}),
            setDoc(doc(db, 'users', peerUid, 'memberships', chatId), {
              userId: peerUid,
              chatId,
              role: 'member',
              isPinned: false,
              isMuted: false,
              joinedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch(() => {}),
          ]);
        }

        const hydratedChat: Chat = {
          ...newChat,
          name: safePeerName,
          avatarUrl: safePeerAvatar,
        };
        setOwnedChatsMap(prev => ({
          ...prev,
          [chatId]: hydratedChat,
        }));
      } else {
        const existingData = snap.data() as Chat;
        const hydratedExisting: Chat = {
          ...existingData,
          name: safePeerName,
          avatarUrl: safePeerAvatar,
        };
        if (existingData.ownerId === myUid) {
          setOwnedChatsMap(prev => ({ ...prev, [chatId]: hydratedExisting }));
        } else if (existingData.peerUserId === myUid) {
          setPeerChatsMap(prev => ({ ...prev, [chatId]: hydratedExisting }));
        } else {
          setMemberFetchedChatsMap(prev => ({ ...prev, [chatId]: hydratedExisting }));
        }

        // Ensure own membership is present and unhidden so the reopened chat stays visible
        const myMemSnap = await getDoc(myMemRef).catch(() => null);
        if (myMemSnap?.exists()) {
          if (myMemSnap.data()?.isHidden) {
            await updateDoc(myMemRef, {
              isHidden: false,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        } else {
          await setDoc(myMemRef, {
            userId: myUid,
            chatId,
            role: existingData.ownerId === myUid ? 'owner' : 'member',
            isPinned: false,
            isMuted: false,
            isHidden: false,
            joinedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      if (chatPrefs[chatId]?.isHidden) {
        await upsertChatPreference(chatId, { isHidden: false });
      }
      setActiveChatId(chatId);
      setActiveTab('chats');
      return chatId;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}`);
    }
  };

  const startDirectChatByContact = async (
    emailOrUsername: string,
    customName?: string
  ): Promise<string> => {
    if (!firebaseUser || !profile) throw new Error('Необходима авторизация');
    const cleanInput = emailOrUsername.trim().toLowerCase().replace(/^@/, '');
    if (!cleanInput) throw new Error('Введите почту или @username собеседника');

    // 1. Check if user exists in in-memory usersDirectory by username or displayName
    const existingByUsername = usersDirectory.find(
      u =>
        u.uid !== firebaseUser.uid &&
        (u.username.toLowerCase() === cleanInput ||
          u.displayName.toLowerCase() === cleanInput)
    );
    if (existingByUsername) {
      return await startDirectChatWithUser(existingByUsername);
    }

    // 2. Check local storage offline profiles cache
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('mender_offline_profile_')) {
          const raw = localStorage.getItem(key);
          if (raw) {
            const u = JSON.parse(raw) as UserPublic;
            if (
              u &&
              u.uid &&
              u.uid !== firebaseUser.uid &&
              ((u.username || '').toLowerCase() === cleanInput ||
                (u.displayName || '').toLowerCase() === cleanInput)
            ) {
              return await startDirectChatWithUser(u);
            }
          }
        }
      }
    } catch {
      // ignore
    }

    // 3. Query Firestore users directory directly
    try {
      const usersSnap = await getDocs(
        query(
          collection(db, 'users'),
          limit(1000)
        )
      );
      const freshUsers = usersSnap.docs.map(d => d.data() as UserPublic);
      const remoteMatch = freshUsers.find(
        u =>
          u.uid &&
          u.uid !== firebaseUser.uid &&
          ((u.username || '').toLowerCase() === cleanInput ||
            (u.displayName || '').toLowerCase() === cleanInput)
      );
      if (remoteMatch) {
        setUsersDirectory(prev => {
          const byUid = new Map(prev.map(u => [u.uid, u]));
          byUid.set(remoteMatch.uid, remoteMatch);
          return Array.from(byUid.values());
        });
        return await startDirectChatWithUser(remoteMatch);
      }
    } catch {
      // Fall through to error
    }

    // 4. NO FAKE USERS! If user is not found, throw an error stating the person does not exist.
    throw new Error(`Такого человека или @${cleanInput} не существует в системе.`);
  };

  const createGroupOrChannel = async (params: {
    type: 'group' | 'channel';
    visibility: VisibilityType;
    joinByRequest?: boolean;
    name: string;
    description: string;
    memberUsers: UserPublic[];
    avatarFile?: File | null;
  }): Promise<string> => {
    if (!firebaseUser || !profile) throw new Error('Необходима авторизация');
    const myUid = firebaseUser.uid;
    const chatId = sanitizeId(`${params.type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    const effectiveJoinByRequest =
      params.visibility === 'public'
        ? false
        : typeof params.joinByRequest === 'boolean'
        ? params.joinByRequest
        : true;
    const inviteCode = generateInviteCode();

    const fallbackAvatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(
      params.name.trim() || 'M'
    )}&background=6366f1&color=fff&bold=true`;
    let avatarUrl = fallbackAvatarUrl;

    if (params.avatarFile) {
      const uploaded = await uploadMediaFile(params.avatarFile, myUid, 'avatars', params.avatarFile.name);
      if (uploaded && uploaded.length <= 2000) {
        avatarUrl = uploaded;
      } else {
        const tinyDataUrl = await compressImageToDataUrl(params.avatarFile, 72, 0.5, 1850).catch(() => '');
        avatarUrl = tinyDataUrl && tinyDataUrl.length <= 2000 ? tinyDataUrl : fallbackAvatarUrl;
      }
    }

    const cleanName = params.name.trim().slice(0, 100);
    const cleanDescription = (params.description || '').trim().slice(0, 500);
    const cleanAvatar = avatarUrl.slice(0, 2000);

    if (!hasCloudAuth) {
      const nowTs = { seconds: Math.floor(Date.now() / 1000) };
      const localChatDoc: Chat = {
        chatId,
        type: params.type,
        visibility: params.visibility,
        joinByRequest: effectiveJoinByRequest,
        inviteCode,
        name: cleanName,
        description: cleanDescription,
        avatarUrl: cleanAvatar,
        ownerId: myUid,
        peerUserId: myUid,
        membersCount: 1,
        lastMessageText: params.type === 'channel' ? 'Канал создан' : 'Группа создана',
        lastMessageType: 'text',
        lastMessageSenderId: myUid,
        createdAt: nowTs,
        updatedAt: nowTs,
      };
      saveLocalInviteRecord({
        inviteCode,
        chatId,
        chatType: params.type,
        name: cleanName,
        description: cleanDescription,
        avatarUrl: cleanAvatar,
        visibility: params.visibility,
        joinByRequest: effectiveJoinByRequest,
        membersCount: 1,
        ownerId: myUid,
        adminIds: [myUid],
        createdBy: myUid,
        isActive: true,
      });
      setOwnedChatsMap(prev => ({ ...prev, [chatId]: localChatDoc }));
      if (params.visibility === 'public') {
        setPublicChatsMap(prev => ({ ...prev, [chatId]: localChatDoc }));
      }
      setActiveChatId(chatId);
      setActiveTab('chats');
      return chatId;
    }

    try {
      const batch = writeBatch(db);
      const chatDoc: Chat = {
        chatId,
        type: params.type,
        visibility: params.visibility,
        joinByRequest: effectiveJoinByRequest,
        inviteCode,
        name: cleanName,
        description: cleanDescription,
        avatarUrl: cleanAvatar,
        ownerId: myUid,
        peerUserId: myUid,
        membersCount: 1,
        lastMessageText: params.type === 'channel' ? 'Канал создан' : 'Группа создана',
        lastMessageType: 'text',
        lastMessageSenderId: myUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      batch.set(doc(db, 'chats', chatId), chatDoc);
      batch.set(doc(db, 'chats', chatId, 'members', myUid), {
        chatId,
        userId: myUid,
        role: 'owner',
        displayName: profile.displayName.slice(0, 80),
        avatarUrl: profile.avatarUrl.slice(0, 2000),
        joinedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'users', myUid, 'memberships', chatId), {
        userId: myUid,
        chatId,
        role: 'owner',
        isPinned: false,
        isMuted: false,
        isHidden: false,
        hasLeft: false,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Commit chat first so firestore.rules exists(/chats/$(chatId)) passes for chat_invites create
      await batch.commit();

      await setDoc(doc(db, 'chat_invites', inviteCode), {
        inviteCode,
        chatId,
        chatType: params.type,
        name: cleanName,
        description: cleanDescription,
        avatarUrl: cleanAvatar,
        visibility: params.visibility,
        joinByRequest: effectiveJoinByRequest,
        membersCount: 1,
        ownerId: myUid,
        adminIds: [myUid],
        createdBy: myUid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      saveLocalInviteRecord({
        inviteCode,
        chatId,
        chatType: params.type,
        name: cleanName,
        description: cleanDescription,
        avatarUrl: cleanAvatar,
        visibility: params.visibility,
        joinByRequest: effectiveJoinByRequest,
        membersCount: 1,
        ownerId: myUid,
        adminIds: [myUid],
        createdBy: myUid,
        isActive: true,
      });

      setActiveChatId(chatId);
      setActiveTab('chats');
      return chatId;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}`);
    }
  };

  const updateGroupOrChannelSettings = async (
    chatId: string,
    params: { visibility: VisibilityType; joinByRequest: boolean }
  ) => {
    const targetChat =
      chats.find(c => c.chatId === chatId) ||
      ownedChatsMap[chatId] ||
      memberFetchedChatsMap[chatId] ||
      publicChatsMap[chatId];
    if (!targetChat) {
      throw new Error('Чат не найден');
    }
    const membersList = activeChatId === chatId ? activeChatMembers : [];
    const res = await updateChatAccessSettings({
      chat: targetChat,
      visibility: params.visibility,
      joinByRequest: params.joinByRequest,
      currentUid: firebaseUser?.uid,
      members: membersList,
      hasCloudAuth,
    });
    return {
      visibility: res.visibility,
      joinByRequest: res.joinByRequest,
      inviteCode: res.inviteCode,
    };
  };

  const updateGroupOrChannelAvatar = async (chatId: string, avatarFile: File): Promise<string> => {
    if (!firebaseUser) throw new Error('Требуется авторизация');
    const myUid = firebaseUser.uid;
    const targetChat =
      chats.find(c => c.chatId === chatId) ||
      ownedChatsMap[chatId] ||
      memberFetchedChatsMap[chatId] ||
      publicChatsMap[chatId];
    if (!targetChat) throw new Error('Чат не найден');

    const uploadedUrl = await uploadMediaFile(avatarFile, myUid, 'avatars', avatarFile.name);
    let cleanAvatar = uploadedUrl;
    if (!cleanAvatar || cleanAvatar.length > 2000) {
      const tinyDataUrl = await compressImageToDataUrl(avatarFile, 72, 0.5, 1850).catch(() => '');
      if (tinyDataUrl && tinyDataUrl.length <= 2000) {
        cleanAvatar = tinyDataUrl;
      } else {
        cleanAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(
          (targetChat.name || 'M').trim()
        )}&background=6366f1&color=fff&bold=true`.slice(0, 2000);
      }
    }

    const patch = { avatarUrl: cleanAvatar, updatedAt: { seconds: Math.floor(Date.now() / 1000) } };
    setOwnedChatsMap(prev => (prev[chatId] ? { ...prev, [chatId]: { ...prev[chatId], ...patch } } : prev));
    setPeerChatsMap(prev => (prev[chatId] ? { ...prev, [chatId]: { ...prev[chatId], ...patch } } : prev));
    setMemberFetchedChatsMap(prev => (prev[chatId] ? { ...prev, [chatId]: { ...prev[chatId], ...patch } } : prev));
    setPublicChatsMap(prev => (prev[chatId] ? { ...prev, [chatId]: { ...prev[chatId], ...patch } } : prev));
    setActiveCallChatDirect(prev => (prev?.chatId === chatId ? { ...prev, ...patch } : prev));

    emitChatUpdatedEvent({ chatId, avatarUrl: cleanAvatar });

    if (hasCloudAuth && auth.currentUser) {
      await updateDoc(doc(db, 'chats', chatId), {
        avatarUrl: cleanAvatar,
        updatedAt: serverTimestamp(),
      });
      if (targetChat.inviteCode) {
        await setDoc(
          doc(db, 'chat_invites', targetChat.inviteCode),
          { avatarUrl: cleanAvatar, updatedAt: serverTimestamp() },
          { merge: true }
        ).catch(() => {});
      }
    }
    return cleanAvatar;
  };

  const joinPublicChat = async (chat: Chat) => {
    if (!firebaseUser || !profile) return;
    const myUid = firebaseUser.uid;
    const chatId = chat.chatId;

    await upsertChatPreference(chatId, {
      isHidden: false,
      hasLeft: false,
      isArchived: false,
    });

    if (!hasCloudAuth) {
      setMemberFetchedChatsMap(prev => ({ ...prev, [chatId]: chat }));
      setMemberships(prev => ({
        ...prev,
        [chatId]: {
          userId: myUid,
          chatId,
          role: 'member',
          isPinned: false,
          isMuted: false,
          isHidden: false,
          hasLeft: false,
        },
      }));
      setActiveChatId(chatId);
      return;
    }

    try {
      const chatRef = doc(db, 'chats', chatId);
      const memberRef = doc(db, 'chats', chatId, 'members', myUid);
      const memRef = doc(db, 'users', myUid, 'memberships', chatId);
      const [chatSnap, memberSnap, memSnap] = await Promise.all([
        getDoc(chatRef),
        getDoc(memberRef).catch(() => null),
        getDoc(memRef).catch(() => null),
      ]);
      if (!chatSnap.exists()) {
        throw new Error('Чат не найден или был удалён.');
      }
      const serverChat = chatSnap.data() as Chat;
      const effectiveRole = memberSnap?.exists()
        ? ((memberSnap.data()?.role as ChatMember['role']) || 'member')
        : 'member';

      const batch = writeBatch(db);
      let hasWrites = false;

      if (!memberSnap?.exists()) {
        batch.set(memberRef, {
          chatId,
          userId: myUid,
          role: 'member',
          displayName: (profile.displayName || profile.username || 'Пользователь').trim().slice(0, 80) || 'Пользователь',
          avatarUrl: (profile.avatarUrl || '').slice(0, 2000),
          joinedAt: serverTimestamp(),
        });
        batch.update(chatRef, {
          lastMessageText: (serverChat.lastMessageText ?? '').slice(0, 500),
          lastMessageType: serverChat.lastMessageType || 'text',
          lastMessageSenderId: myUid,
          membersCount: Math.max(1, Number(serverChat.membersCount || 1)) + 1,
          updatedAt: serverTimestamp(),
        });
        hasWrites = true;
      }

      if (!memSnap?.exists()) {
        batch.set(memRef, {
          userId: myUid,
          chatId,
          role: effectiveRole,
          isPinned: false,
          isMuted: false,
          isHidden: false,
          hasLeft: false,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        hasWrites = true;
      } else if (memSnap.data()?.isHidden || memSnap.data()?.hasLeft) {
        batch.update(memRef, {
          isHidden: false,
          hasLeft: false,
          updatedAt: serverTimestamp(),
        });
        hasWrites = true;
      }

      if (hasWrites) {
        await batch.commit();
      }
      setMemberFetchedChatsMap(prev => ({ ...prev, [chatId]: serverChat }));
      setActiveChatId(chatId);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}/members/${myUid}`);
    }
  };

  const leaveChat = async (chatId: string, opts?: { serverAlreadyHandled?: boolean }) => {
    if (!firebaseUser) return;
    const myUid = firebaseUser.uid;
    const nowMs = Date.now();

    const targetChat =
      chats.find(c => c.chatId === chatId) ||
      ownedChatsMap[chatId] ||
      peerChatsMap[chatId] ||
      memberFetchedChatsMap[chatId] ||
      publicChatsMap[chatId];
    const isOwner = Boolean(targetChat && targetChat.ownerId === myUid);

    await upsertChatPreference(chatId, {
      isHidden: true,
      hasLeft: true,
      isPinned: false,
      isArchived: false,
      clearedAtMs: nowMs,
    });

    if (activeChatId === chatId) {
      setActiveChatId(null);
    }

    if (!hasCloudAuth || chatId.startsWith('local_') || opts?.serverAlreadyHandled) {
      if (!isOwner) {
        setMemberships(prev => {
          if (!(chatId in prev)) return prev;
          const next = { ...prev };
          delete next[chatId];
          return next;
        });
      }
      setMemberFetchedChatsMap(prev => {
        if (!(chatId in prev)) return prev;
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
      return;
    }

    try {
      if (isOwner) {
        // Owner leaves without transferring ownership: preserve ownerId on chat doc, remove member record & mark hidden/left
        await deleteDoc(doc(db, 'chats', chatId, 'members', myUid)).catch(() => {});
        const memRef = doc(db, 'users', myUid, 'memberships', chatId);
        const existingMem = memberships[chatId];
        if (existingMem) {
          await updateDoc(memRef, {
            isPinned: false,
            isArchived: false,
            isHidden: true,
            hasLeft: true,
            clearedAtMs: Math.round(nowMs),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        } else {
          await setDoc(memRef, {
            userId: myUid,
            chatId,
            role: 'owner',
            isPinned: false,
            isMuted: false,
            isArchived: false,
            isHidden: true,
            hasLeft: true,
            clearedAtMs: Math.round(nowMs),
            joinedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      } else {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'chats', chatId, 'members', myUid));
        batch.delete(doc(db, 'users', myUid, 'memberships', chatId));
        await batch.commit();
        setMemberships(prev => {
          if (!(chatId in prev)) return prev;
          const next = { ...prev };
          delete next[chatId];
          return next;
        });
        setMemberFetchedChatsMap(prev => {
          if (!(chatId in prev)) return prev;
          const next = { ...prev };
          delete next[chatId];
          return next;
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `chats/${chatId}/members/${myUid}`);
    }
  };

  const addMemberToChat = async (
    _chatId: string,
    _contactOrUser: UserPublic | string,
    _role: 'admin' | 'moderator' | 'member' = 'member'
  ) => {
    throw new Error(
      'Добавление участников в группу возможно только по QR-коду или пригласительной ссылке'
    );
  };

  const updateMemberRole = async (
    chatId: string,
    memberUid: string,
    newRole: 'admin' | 'moderator' | 'member'
  ) => {
    if (!firebaseUser) return;
    try {
      await updateDoc(doc(db, 'chats', chatId, 'members', memberUid), {
        role: newRole,
      });
      try {
        await updateDoc(doc(db, 'users', memberUid, 'memberships', chatId), {
          role: newRole,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore if membership doc does not exist yet
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/members/${memberUid}`);
    }
  };

  const removeMemberFromChat = async (chatId: string, memberUid: string) => {
    if (!firebaseUser) return;
    try {
      await deleteDoc(doc(db, 'chats', chatId, 'members', memberUid));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `chats/${chatId}/members/${memberUid}`);
    }
  };

  const upsertChatPreference = async (
    chatId: string,
    patch: Partial<{
      isPinned: boolean;
      isMuted: boolean;
      isArchived: boolean;
      isHidden: boolean;
      hasLeft: boolean;
      clearedAtMs: number;
    }>
  ) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const mem = memberships[chatId];
    const currentChat =
      chats.find(c => c.chatId === chatId) ||
      ownedChatsMap[chatId] ||
      peerChatsMap[chatId] ||
      memberFetchedChatsMap[chatId] ||
      publicChatsMap[chatId];

    const nextPref = {
      ...(chatPrefs[chatId] || {}),
      ...patch,
    };

    setChatPrefs(prev => {
      const updated = { ...prev, [chatId]: nextPref };
      try {
        localStorage.setItem(`mender_chat_prefs_${uid}`, JSON.stringify(updated));
      } catch {
        // ignore storage errors
      }
      return updated;
    });

    const isVirtualSystemChat =
      (chatId.startsWith('chat_system_security_') || chatId.startsWith('chat_system_channels_')) &&
      !ownedChatsMap[chatId] &&
      !mem;
    if (isVirtualSystemChat) {
      return;
    }

    if (!hasCloudAuth) {
      window.setTimeout(() => {
        void syncLocalStateWithServerRef.current?.({ pushPendingOnly: true });
      }, 150);
      return;
    }

    const nextIsPinned = patch.isPinned ?? nextPref.isPinned ?? mem?.isPinned ?? false;
    const nextIsMuted = patch.isMuted ?? nextPref.isMuted ?? mem?.isMuted ?? false;
    const nextIsArchived = patch.isArchived ?? nextPref.isArchived ?? mem?.isArchived ?? false;
    const nextIsHidden = patch.isHidden ?? nextPref.isHidden ?? mem?.isHidden ?? false;
    const nextHasLeft = patch.hasLeft ?? nextPref.hasLeft ?? mem?.hasLeft ?? false;
    const nextClearedAtMs = Number(
      patch.clearedAtMs ?? nextPref.clearedAtMs ?? mem?.clearedAtMs ?? 0
    );

    const memRef = doc(db, 'users', uid, 'memberships', chatId);
    try {
      if (mem) {
        const updatePayload: Record<string, any> = {
          isPinned: nextIsPinned,
          isMuted: nextIsMuted,
          isArchived: nextIsArchived,
          isHidden: nextIsHidden,
          hasLeft: nextHasLeft,
          updatedAt: serverTimestamp(),
        };
        if (nextClearedAtMs > 0) {
          updatePayload.clearedAtMs = Math.round(nextClearedAtMs);
        }
        await updateDoc(memRef, updatePayload);
      } else if (currentChat) {
        const role =
          currentChat.ownerId === uid
            ? 'owner'
            : currentChat.myRole || 'member';
        const createPayload: Record<string, any> = {
          userId: uid,
          chatId,
          role,
          isPinned: nextIsPinned,
          isMuted: nextIsMuted,
          isArchived: nextIsArchived,
          isHidden: nextIsHidden,
          hasLeft: nextHasLeft,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (nextClearedAtMs > 0) {
          createPayload.clearedAtMs = Math.round(nextClearedAtMs);
        }
        await setDoc(memRef, createPayload);
      }
    } catch {
      // Local state & localStorage already updated cleanly
    }
  };

  const togglePinChat = async (chatId: string) => {
    const current = chats.find(c => c.chatId === chatId);
    const currentPinned = Boolean(
      chatPrefs[chatId]?.isPinned ?? memberships[chatId]?.isPinned ?? current?.isPinned
    );
    await upsertChatPreference(chatId, { isPinned: !currentPinned });
  };

  const pinChatMessage = async (chatId: string, messageId: string | null) => {
    if (!firebaseUser) return;
    const cleanMsgId = messageId ? sanitizeId(messageId) : '';
    try {
      const storageKey = `mender_pinned_msg_${chatId}`;
      if (cleanMsgId) localStorage.setItem(storageKey, cleanMsgId);
      else localStorage.removeItem(storageKey);
    } catch {
      // ignore storage errors
    }

    const patchChatMap = (setter: React.Dispatch<React.SetStateAction<Record<string, Chat>>>) => {
      setter(prev => {
        if (!prev[chatId]) return prev;
        return {
          ...prev,
          [chatId]: { ...prev[chatId], pinnedMessageId: cleanMsgId || undefined },
        };
      });
    };
    patchChatMap(setOwnedChatsMap);
    patchChatMap(setPeerChatsMap);
    patchChatMap(setMemberFetchedChatsMap);
    patchChatMap(setPublicChatsMap);

    if (chatId.startsWith('local_') || chatId.startsWith('chat_system_security_')) {
      return;
    }

    if (!hasCloudAuth || getBackendMode() === 'server_failover') {
      await relayWriteBatch([
        {
          op: 'update',
          path: `chats/${chatId}`,
          data: { pinnedMessageId: cleanMsgId, updatedAt: '__SERVER_TIMESTAMP__' },
        },
      ]);
      return;
    }

    try {
      await Promise.race([
        updateDoc(doc(db, 'chats', chatId), {
          pinnedMessageId: cleanMsgId,
          updatedAt: serverTimestamp(),
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 8000)),
      ]);
    } catch (err: any) {
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      }
      const relayed = await relayWriteBatch([
        {
          op: 'update',
          path: `chats/${chatId}`,
          data: { pinnedMessageId: cleanMsgId, updatedAt: '__SERVER_TIMESTAMP__' },
        },
      ]).catch(() => false);
      const code = String(err?.code || '').toLowerCase();
      if (!relayed && code.includes('permission-denied')) {
        handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}`);
      }
    }
  };

  const toggleMuteChat = async (chatId: string) => {
    const current = chats.find(c => c.chatId === chatId);
    const currentMuted = Boolean(
      chatPrefs[chatId]?.isMuted ?? memberships[chatId]?.isMuted ?? current?.isMuted
    );
    await upsertChatPreference(chatId, { isMuted: !currentMuted });
  };

  const toggleArchiveChat = async (chatId: string) => {
    const current = chats.find(c => c.chatId === chatId);
    const currentArchived = Boolean(
      chatPrefs[chatId]?.isArchived ?? memberships[chatId]?.isArchived ?? current?.isArchived
    );
    await upsertChatPreference(chatId, { isArchived: !currentArchived });
  };

  const deleteChatForMe = async (chatId: string) => {
    if (!firebaseUser) return;
    await upsertChatPreference(chatId, {
      isHidden: true,
      isArchived: false,
      isPinned: false,
      clearedAtMs: Date.now(),
    });
    if (activeChatId === chatId) {
      setActiveChatId(null);
    }
  };

  const deleteChatForBoth = async (chatId: string) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const targetChat =
      chats.find(c => c.chatId === chatId) ||
      ownedChatsMap[chatId] ||
      peerChatsMap[chatId] ||
      memberFetchedChatsMap[chatId] ||
      publicChatsMap[chatId];

    // Virtual system security chat or local-only mode: delete cleanly in local storage/state
    if ((chatId.startsWith('chat_system_security_') && !ownedChatsMap[chatId]) || !hasCloudAuth) {
      void saveOfflineSnapshot(`chat_messages_${uid}_${chatId}`, []);
      if (!hasCloudAuth) {
        setOwnedChatsMap(prev => {
          const next = { ...prev };
          delete next[chatId];
          return next;
        });
        setPeerChatsMap(prev => {
          const next = { ...prev };
          delete next[chatId];
          return next;
        });
        setMemberFetchedChatsMap(prev => {
          const next = { ...prev };
          delete next[chatId];
          return next;
        });
        setPublicChatsMap(prev => {
          const next = { ...prev };
          delete next[chatId];
          return next;
        });
        if (activeChatId === chatId) setActiveChatId(null);
        return;
      }
      await deleteChatForMe(chatId);
      return;
    }

    try {
      // 1. Delete readable messages in the chat
      const messageRefsMap = new Map<string, ReturnType<typeof doc>>();
      if (targetChat?.visibility === 'public') {
        const pubSnap = await getDocs(
          query(
            collection(db, 'chats', chatId, 'messages'),
            where('chatId', '==', chatId),
            where('chatVisibility', '==', 'public')
          )
        );
        pubSnap.docs.forEach(d => messageRefsMap.set(d.id, d.ref));
      } else {
        const [sentSnap, recSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'chats', chatId, 'messages'),
              where('chatId', '==', chatId),
              where('senderId', '==', uid)
            )
          ),
          getDocs(
            query(
              collection(db, 'chats', chatId, 'messages'),
              where('chatId', '==', chatId),
              where('recipientId', '==', uid)
            )
          ),
        ]);
        sentSnap.docs.forEach(d => messageRefsMap.set(d.id, d.ref));
        recSnap.docs.forEach(d => messageRefsMap.set(d.id, d.ref));
      }

      const refs = Array.from(messageRefsMap.values());
      for (let i = 0; i < refs.length; i += 400) {
        const batch = writeBatch(db);
        refs.slice(i, i + 400).forEach(ref => batch.delete(ref));
        await batch.commit();
      }

      // 2. Clean up own member + membership + typing records
      try {
        await deleteDoc(doc(db, 'chats', chatId, 'members', uid));
      } catch {
        // ignore if already missing
      }
      try {
        await deleteDoc(doc(db, 'chats', chatId, 'typing', uid));
      } catch {
        // ignore if already missing
      }
      try {
        const typingSnap = await getDocs(
          query(collection(db, 'chats', chatId, 'typing'), where('chatId', '==', chatId))
        );
        for (const d of typingSnap.docs) {
          await deleteDoc(d.ref).catch(() => {});
        }
      } catch {
        // ignore typing cleanup errors
      }
      try {
        await deleteDoc(doc(db, 'users', uid, 'memberships', chatId));
      } catch {
        // ignore if already missing
      }

      // 3. Delete chat document itself (allowed for owner or direct peer)
      await deleteDoc(doc(db, 'chats', chatId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `chats/${chatId}`);
    }

    // 4. Optimistically remove from local maps
    setOwnedChatsMap(prev => {
      if (!(chatId in prev)) return prev;
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setPeerChatsMap(prev => {
      if (!(chatId in prev)) return prev;
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setMemberFetchedChatsMap(prev => {
      if (!(chatId in prev)) return prev;
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setPublicChatsMap(prev => {
      if (!(chatId in prev)) return prev;
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setMemberships(prev => {
      if (!(chatId in prev)) return prev;
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setChatPrefs(prev => {
      if (!(chatId in prev)) return prev;
      const next = { ...prev };
      delete next[chatId];
      try {
        localStorage.setItem(`mender_chat_prefs_${uid}`, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
    if (activeChatId === chatId) {
      setActiveChatId(null);
    }
  };

  const syncOfflineOutboxNow = useCallback(async () => {
    if (!firebaseUser || !profileRef.current || !hasCloudAuth) return;
    if (!isOnlineRef.current && typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (isFlushingOutboxRef.current) return;

    const uid = firebaseUser.uid;
    const queued = await listOutboxMessages(uid);
    if (queued.length === 0) {
      setPendingOutbox([]);
      if (isOnlineRef.current) {
        markCloudSynced(true);
      }
      return;
    }

    isFlushingOutboxRef.current = true;
    setIsSyncingOutbox(true);
    try {
      for (const item of queued) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) break;
        const msgRef = doc(db, 'chats', item.chatId, 'messages', item.messageId);
        try {
          // Idempotency guard: if this message already reached Firestore, remove from outbox without duplicating
          const existingSnap = await getDoc(msgRef).catch(() => null);
          if (existingSnap?.exists()) {
            await removeOutboxMessage(item.messageId);
            setPendingOutbox(prev => prev.filter(x => x.messageId !== item.messageId));
            setLastSyncedAt(Date.now());
            continue;
          }

          let uploadedUrl = '';
          let uploadedMediaItems: MessageMediaItem[] | undefined = undefined;
          if (item.mediaItems && item.mediaItems.length > 0) {
            const perFileMaxChars = Math.min(550000, Math.floor(580000 / Math.max(1, item.mediaItems.length)));
            const results = await Promise.all(
              item.mediaItems.slice(0, 10).map(async (mi, idx) => {
                const fname = mi.name || (mi.type === 'video' ? `video_${idx}.mp4` : `photo_${idx}.jpg`);
                let url = '';
                if (mi.blob) {
                  url = await uploadMediaFile(mi.blob, uid, 'messages', fname, perFileMaxChars);
                } else if (mi.localPreviewUrl && !mi.localPreviewUrl.startsWith('blob:')) {
                  url = mi.localPreviewUrl;
                }
                return {
                  url: url.slice(0, 800000),
                  type: mi.type,
                  name: fname.slice(0, 255),
                  size: mi.size || 0,
                };
              })
            );
            const validItems = results.filter(r => r.url);
            if (validItems.length === 1) {
              uploadedUrl = validItems[0].url;
            } else if (validItems.length > 1) {
              uploadedMediaItems = validItems;
              uploadedUrl = validItems[0].url.startsWith('http') ? validItems[0].url : '';
            }
          } else if (item.mediaBlob) {
            const folder =
              item.type === 'voice'
                ? 'voice'
                : item.type === 'video_circle'
                ? 'video_circles'
                : item.type === 'file'
                ? 'documents'
                : 'messages';
            const fname = item.mediaFilename || `${item.type}_${item.createdAtMs}.webm`;
            uploadedUrl = await uploadMediaFile(item.mediaBlob, uid, folder, fname, 760000);
          } else if (
            item.localPreviewUrl &&
            (item.localPreviewUrl.startsWith('data:') || item.localPreviewUrl.startsWith('http'))
          ) {
            uploadedUrl = item.localPreviewUrl;
          }

          const safeContent = item.content.trim().slice(0, 4000) || 'Сообщение';
          const buildSyncBatch = (vis: VisibilityType) => {
            const batch = writeBatch(db);
            const safeSenderName = (item.senderName || 'Пользователь').trim().slice(0, 80) || 'Пользователь';
            const newMsg: Record<string, any> = {
              messageId: item.messageId,
              chatId: item.chatId,
              senderId: uid,
              senderName: safeSenderName,
              senderAvatar: (item.senderAvatar || '').slice(0, 2000),
              recipientId: sanitizeId(item.recipientId || uid),
              chatVisibility: vis,
              type: item.type,
              content: safeContent,
              mediaUrl: uploadedUrl.slice(0, 800000),
              duration: Math.max(0, Math.min(3600, Math.round(item.duration || 0))),
              status: 'sent',
              likesCount: 0,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (uploadedMediaItems && uploadedMediaItems.length > 0) {
              newMsg.mediaItems = uploadedMediaItems;
            }
            if (item.mediaFilename) {
              newMsg.mediaName = item.mediaFilename.slice(0, 255);
            }
            if (typeof item.mediaSize === 'number' && item.mediaSize >= 0) {
              newMsg.mediaSize = Math.round(item.mediaSize);
            }
            if (item.replyTo?.messageId) {
              newMsg.replyToId = sanitizeId(item.replyTo.messageId);
              newMsg.replyToSender = (item.replyTo.senderName || 'Собеседник').slice(0, 80);
              newMsg.replyToText = (item.replyTo.content || 'Сообщение').slice(0, 500);
            }
            if (item.forwardedFromName) {
              newMsg.forwardedFromName = item.forwardedFromName.slice(0, 80);
            }

            batch.set(msgRef, newMsg);
            batch.update(doc(db, 'chats', item.chatId), {
              lastMessageText: safeContent.slice(0, 500),
              lastMessageType: item.type,
              lastMessageSenderId: uid,
              updatedAt: serverTimestamp(),
            });
            return batch;
          };

          const commitSync = (vis: VisibilityType) =>
            Promise.race([
              buildSyncBatch(vis).commit(),
              new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Sync timeout')), 10000)),
            ]);

          try {
            await commitSync(item.chatVisibility || 'private');
          } catch (syncErr: any) {
            const syncCode = String(syncErr?.code || '').toLowerCase();
            if (syncCode.includes('not-found') || syncCode.includes('permission-denied')) {
              const chatRef = doc(db, 'chats', item.chatId);
              const chatSnap = await getDoc(chatRef).catch(() => null);
              if (!chatSnap?.exists() && item.chatId.startsWith('dm_')) {
                const peerUid = sanitizeId(item.recipientId || uid) || uid;
                const myMemberRef = doc(db, 'chats', item.chatId, 'members', uid);
                const myMemRef = doc(db, 'users', uid, 'memberships', item.chatId);
                const [myMemberSnap, myMemSnap] = await Promise.all([
                  getDoc(myMemberRef).catch(() => null),
                  getDoc(myMemRef).catch(() => null),
                ]);
                if (myMemberSnap?.exists()) await deleteDoc(myMemberRef).catch(() => {});
                if (myMemSnap?.exists()) await deleteDoc(myMemRef).catch(() => {});
                const repairBatch = writeBatch(db);
                repairBatch.set(chatRef, {
                  chatId: item.chatId,
                  type: 'direct',
                  visibility: 'private',
                  name: 'Диалог',
                  description: '',
                  avatarUrl: '',
                  ownerId: uid,
                  peerUserId: peerUid,
                  membersCount: 2,
                  lastMessageText: safeContent.slice(0, 500),
                  lastMessageType: item.type,
                  lastMessageSenderId: uid,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                repairBatch.set(myMemberRef, {
                  chatId: item.chatId,
                  userId: uid,
                  role: 'owner',
                  displayName: (item.senderName || 'Пользователь').trim().slice(0, 80) || 'Пользователь',
                  avatarUrl: (item.senderAvatar || '').slice(0, 2000),
                  joinedAt: serverTimestamp(),
                });
                repairBatch.set(myMemRef, {
                  userId: uid,
                  chatId: item.chatId,
                  role: 'owner',
                  isPinned: false,
                  isMuted: false,
                  isHidden: false,
                  joinedAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                await repairBatch.commit();
                await commitSync('private');
              } else if (chatSnap?.exists()) {
                const serverChat = chatSnap.data() as Chat;
                const serverVis = serverChat.visibility || item.chatVisibility || 'private';
                if (serverChat.type !== 'channel' && serverVis === 'public') {
                  await joinPublicChat(serverChat).catch(() => {});
                }
                await commitSync(serverVis);
              } else {
                throw syncErr;
              }
            } else {
              throw syncErr;
            }
          }

          const committedLocalMsg: Message = {
            messageId: item.messageId,
            chatId: item.chatId,
            senderId: uid,
            senderName: (item.senderName || 'Пользователь').trim().slice(0, 80) || 'Пользователь',
            senderAvatar: (item.senderAvatar || '').slice(0, 2000),
            recipientId: sanitizeId(item.recipientId || uid),
            chatVisibility: item.chatVisibility || 'private',
            type: item.type,
            content: safeContent,
            mediaUrl: uploadedUrl.slice(0, 800000),
            ...(uploadedMediaItems ? { mediaItems: uploadedMediaItems } : {}),
            ...(item.mediaFilename ? { mediaName: item.mediaFilename.slice(0, 255) } : {}),
            ...(typeof item.mediaSize === 'number' ? { mediaSize: Math.round(item.mediaSize) } : {}),
            duration: Math.max(0, Math.min(3600, Math.round(item.duration || 0))),
            status: 'sent',
            likesCount: 0,
            ...(item.replyTo?.messageId
              ? {
                  replyToId: sanitizeId(item.replyTo.messageId),
                  replyToSender: (item.replyTo.senderName || 'Собеседник').slice(0, 80),
                  replyToText: (item.replyTo.content || 'Сообщение').slice(0, 500),
                }
              : {}),
            ...(item.forwardedFromName ? { forwardedFromName: item.forwardedFromName.slice(0, 80) } : {}),
            createdAt: toTimestampObject(item.createdAtMs),
            updatedAt: toTimestampObject(item.createdAtMs),
          };
          committedOptimisticMsgsRef.current.set(item.messageId, {
            msg: committedLocalMsg,
            committedAtMs: Date.now(),
          });
          if (activeChatIdRef.current === item.chatId) {
            setRawMessages(prev =>
              prev.some(m => m.messageId === item.messageId)
                ? prev
                : [...prev, committedLocalMsg].sort(compareMessagesChronologically)
            );
          }
          await removeOutboxMessage(item.messageId);
          setPendingOutbox(prev => prev.filter(x => x.messageId !== item.messageId));
          setLastSyncedAt(Date.now());
        } catch (err: any) {
          const errCode = String(err?.code || '').toLowerCase();
          if (errCode.includes('already-exists')) {
            await removeOutboxMessage(item.messageId);
            setPendingOutbox(prev => prev.filter(x => x.messageId !== item.messageId));
            continue;
          }
          const updatedItem: OfflineOutboxMessage = {
            ...item,
            attempts: (item.attempts || 0) + 1,
            lastError: String(err?.message || err || 'Network error').slice(0, 200),
          };
          await enqueueOutboxMessage(updatedItem);
          setPendingOutbox(prev =>
            prev.map(x => (x.messageId === item.messageId ? updatedItem : x))
          );
          if (typeof navigator !== 'undefined' && !navigator.onLine) break;
        }
      }
    } finally {
      isFlushingOutboxRef.current = false;
      setIsSyncingOutbox(false);
    }
  }, [firebaseUser?.uid, hasCloudAuth]);

  useEffect(() => {
    syncOutboxTriggerRef.current = syncOfflineOutboxNow;
  }, [syncOfflineOutboxNow]);

  const retryOutboxMessage = useCallback(
    async (messageId: string) => {
      const target = pendingOutbox.find(item => item.messageId === messageId);
      if (target) {
        const resetItem: OfflineOutboxMessage = {
          ...target,
          attempts: 0,
          lastError: undefined,
        };
        await enqueueOutboxMessage(resetItem);
        setPendingOutbox(prev =>
          prev.map(x => (x.messageId === messageId ? resetItem : x))
        );
      }
      await syncOfflineOutboxNow();
    },
    [pendingOutbox, syncOfflineOutboxNow]
  );

  const discardOutboxMessage = useCallback(async (messageId: string) => {
    await removeOutboxMessage(messageId);
    setPendingOutbox(prev => prev.filter(x => x.messageId !== messageId));
  }, []);

  const syncLocalStateWithServerRef = useRef<
    ((opts?: { pushPendingOnly?: boolean }) => Promise<boolean>) | null
  >(null);

  const syncLocalStateWithServer = useCallback(
    async (opts?: { pushPendingOnly?: boolean }): Promise<boolean> => {
      const uid = firebaseUser?.uid;
      if (!uid || isSyncingServerStateRef.current) return false;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

      const authHeaders = await getSyncAuthHeader();
      if (!authHeaders.Authorization) return false;

      isSyncingServerStateRef.current = true;
      try {
        const readPendingRelayQueue = (): any[] => {
          try {
            const raw = localStorage.getItem(`mender_pending_relay_msgs_${uid}`);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        };

        const writePendingRelayQueue = (items: any[]) => {
          try {
            if (items.length === 0) {
              localStorage.removeItem(`mender_pending_relay_msgs_${uid}`);
            } else {
              localStorage.setItem(`mender_pending_relay_msgs_${uid}`, JSON.stringify(items.slice(-100)));
            }
          } catch {
            // ignore storage errors
          }
        };

        const ackedRelayMessageIds: string[] = [];

        // If running with full Firebase Cloud Auth, pull first to pick up relay messages/prefs/drafts queued by QR Desktop
        if (hasCloudAuth && !opts?.pushPendingOnly) {
          try {
            const pullRes = await fetch(resolveApiUrl('/api/sync/state'), {
              method: 'GET',
              headers: authHeaders,
              cache: 'no-store',
              signal: AbortSignal.timeout(7000),
            });
            if (pullRes.ok) {
              const pullJson = (await pullRes.json().catch(() => null)) as {
                state?: Record<string, any>;
              } | null;
              const remotePending = Array.isArray(pullJson?.state?.pendingRelayMessages)
                ? (pullJson!.state!.pendingRelayMessages as any[])
                : [];
              for (const rm of remotePending) {
                if (!rm || !rm.messageId || !rm.chatId || rm.senderId !== uid) continue;
                try {
                  const msgRef = doc(db, 'chats', String(rm.chatId), 'messages', String(rm.messageId));
                  await setDoc(msgRef, {
                    messageId: String(rm.messageId),
                    chatId: String(rm.chatId),
                    senderId: uid,
                    senderName: String(rm.senderName || profileRef.current?.displayName || 'Пользователь').slice(0, 80),
                    senderAvatar: String(rm.senderAvatar || profileRef.current?.avatarUrl || '').slice(0, 2000),
                    recipientId: String(rm.recipientId || uid),
                    chatVisibility: rm.chatVisibility === 'public' ? 'public' : 'private',
                    type: rm.type || 'text',
                    content: String(rm.content || '').slice(0, 4000),
                    mediaUrl: String(rm.mediaUrl || '').slice(0, 2000),
                    duration: Number(rm.duration || 0),
                    status: 'sent',
                    likesCount: 0,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                  await updateDoc(doc(db, 'chats', String(rm.chatId)), {
                    lastMessageText: String(rm.content || '').slice(0, 500),
                    lastMessageType: rm.type || 'text',
                    lastMessageSenderId: uid,
                    updatedAt: serverTimestamp(),
                  }).catch(() => {});
                  ackedRelayMessageIds.push(String(rm.messageId));
                } catch {
                  // leave unacked to retry next sync
                }
              }
            }
          } catch {
            // proceed with push/merge
          }
        }

        const draftsRaw = listChatDrafts(uid);
        const draftsPayload: Record<string, { text: string; updatedAtMs: number }> = {};
        const nowMs = Date.now();
        for (const [cid, txt] of Object.entries(draftsRaw)) {
          draftsPayload[cid] = { text: txt, updatedAtMs: nowMs };
        }

        const prefsPayload: Record<string, any> = {};
        for (const [cid, p] of Object.entries(chatPrefsRef.current || {})) {
          prefsPayload[cid] = { ...p, updatedAtMs: (p as any)?.updatedAtMs || nowMs };
        }

        const pendingLocalRelay = !hasCloudAuth ? readPendingRelayQueue() : [];
        const payloadBody: Record<string, any> = {
          autoSyncEnabled: autoSyncEnabledRef.current,
          chatPrefs: prefsPayload,
          drafts: draftsPayload,
          ...(ackedRelayMessageIds.length > 0 ? { ackedRelayMessageIds } : {}),
          ...(pendingLocalRelay.length > 0 ? { pendingRelayMessages: pendingLocalRelay } : {}),
        };

        if (!opts?.pushPendingOnly) {
          if (hasCloudAuth || chatsRef.current.length > 0) {
            const chatsObj: Record<string, any> = {};
            chatsRef.current
              .filter(
                c =>
                  c?.chatId &&
                  !c.chatId.startsWith('local_') &&
                  !c.chatId.startsWith('chat_system_security_') &&
                  !c.chatId.startsWith('chat_system_channels_')
              )
              .slice(0, 60)
              .forEach(c => {
                chatsObj[c.chatId] = sanitizeForSnapshot(c);
              });
            if (Object.keys(chatsObj).length > 0) {
              payloadBody.chatsSnapshot = chatsObj;
            }
          }
          if (chatFoldersRef.current.length > 0) {
            payloadBody.foldersSnapshot = sanitizeForSnapshot(chatFoldersRef.current.slice(0, 50));
          }
          const openCid = activeChatIdRef.current;
          if (
            openCid &&
            rawMessagesRef.current.length > 0 &&
            !openCid.startsWith('local_') &&
            !openCid.startsWith('chat_system_security_') &&
            !openCid.startsWith('chat_system_channels_')
          ) {
            payloadBody.recentMessagesByChat = {
              [openCid]: sanitizeForSnapshot(rawMessagesRef.current.slice(-40)),
            };
          }
        }

        const pushRes = await fetch(resolveApiUrl('/api/sync/state'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
          },
          body: JSON.stringify(payloadBody),
          signal: AbortSignal.timeout(8000),
        });
        if (!pushRes.ok) return false;

        const pushJson = (await pushRes.json().catch(() => null)) as {
          ok?: boolean;
          state?: Record<string, any>;
        } | null;
        if (!pushJson?.ok || !pushJson.state) return false;

        if (!hasCloudAuth && pendingLocalRelay.length > 0) {
          writePendingRelayQueue([]);
        }

        const srv = pushJson.state;

        // Merge server chatPrefs into local state & localStorage
        if (srv.chatPrefs && typeof srv.chatPrefs === 'object') {
          setChatPrefs(prev => {
            const merged = { ...prev, ...(srv.chatPrefs as Record<string, any>) };
            try {
              localStorage.setItem(`mender_chat_prefs_${uid}`, JSON.stringify(merged));
            } catch {
              // ignore
            }
            return merged;
          });
        }

        // Merge server drafts into localStorage and notify input composer
        if (srv.drafts && typeof srv.drafts === 'object') {
          try {
            const curDrafts = listChatDrafts(uid);
            let changed = false;
            for (const [cid, d] of Object.entries(srv.drafts as Record<string, any>)) {
              const txt = typeof d?.text === 'string' ? d.text : '';
              if (txt && curDrafts[cid] !== txt) {
                curDrafts[cid] = txt;
                changed = true;
              }
            }
            if (changed) {
              localStorage.setItem(`mender_chat_drafts_v1_${uid}`, JSON.stringify(curDrafts));
              window.dispatchEvent(new CustomEvent('mender:drafts-updated', { detail: { uid, fromServer: true } }));
            }
          } catch {
            // ignore
          }
        }

        // For QR / session_relay Desktop sessions without direct Firestore auth, apply synced chats/folders/messages from server
        if (!hasCloudAuth) {
          if (srv.chatsSnapshot && typeof srv.chatsSnapshot === 'object') {
            const incomingChats = srv.chatsSnapshot as Record<string, Chat>;
            if (Object.keys(incomingChats).length > 0) {
              setOwnedChatsMap(prev => {
                const next = { ...prev };
                for (const [cid, chat] of Object.entries(incomingChats)) {
                  if (!next[cid] || Number((chat as any)?.updatedAt?.seconds || 0) >= Number((next[cid] as any)?.updatedAt?.seconds || 0)) {
                    next[cid] = chat;
                  }
                }
                return next;
              });
            }
          }

          if (Array.isArray(srv.foldersSnapshot) && srv.foldersSnapshot.length > 0) {
            setChatFolders(prev => {
              const byId = new Map<string, ChatFolder>();
              prev.forEach(f => byId.set(f.folderId, f));
              (srv.foldersSnapshot as ChatFolder[]).forEach(f => {
                if (f?.folderId) byId.set(f.folderId, f);
              });
              return Array.from(byId.values());
            });
          }

          if (srv.recentMessagesByChat && typeof srv.recentMessagesByChat === 'object') {
            for (const [cid, msgList] of Object.entries(
              srv.recentMessagesByChat as Record<string, Message[]>
            )) {
              if (!Array.isArray(msgList) || msgList.length === 0) continue;
              const filteredRemote = msgList
                .filter(m => m?.messageId && !deletedMessageIdsRef.current.has(m.messageId))
                .map(m => {
                  const overlay = editedMessagesOverlayRef.current.get(m.messageId);
                  return overlay && m.content !== overlay.content
                    ? { ...m, content: overlay.content, updatedAt: { seconds: overlay.updatedAtSec } }
                    : m;
                });
              void saveOfflineSnapshot(`chat_messages_${uid}_${cid}`, sanitizeForSnapshot(filteredRemote.slice(-150)));
              if (activeChatIdRef.current === cid) {
                setRawMessages(prev => {
                  const byId = new Map<string, Message>();
                  prev.forEach(m => {
                    if (m?.messageId && !deletedMessageIdsRef.current.has(m.messageId)) {
                      byId.set(m.messageId, m);
                    }
                  });
                  filteredRemote.forEach(m => {
                    if (m?.messageId) byId.set(m.messageId, m);
                  });
                  return Array.from(byId.values()).sort(compareMessagesChronologically);
                });
              }
            }
          }
        }

        return true;
      } catch {
        return false;
      } finally {
        isSyncingServerStateRef.current = false;
      }
    },
    [firebaseUser?.uid, getSyncAuthHeader, hasCloudAuth]
  );

  useEffect(() => {
    syncLocalStateWithServerRef.current = syncLocalStateWithServer;
  }, [syncLocalStateWithServer]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return;
    const onDraftsUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.fromServer || (detail?.uid && detail.uid !== uid)) return;
      if (draftSyncTimerRef.current !== null) {
        window.clearTimeout(draftSyncTimerRef.current);
      }
      draftSyncTimerRef.current = window.setTimeout(() => {
        draftSyncTimerRef.current = null;
        void syncLocalStateWithServerRef.current?.({ pushPendingOnly: true });
      }, 1500);
    };
    window.addEventListener('mender:drafts-updated', onDraftsUpdated);
    return () => {
      window.removeEventListener('mender:drafts-updated', onDraftsUpdated);
      if (draftSyncTimerRef.current !== null) {
        window.clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
    };
  }, [firebaseUser?.uid]);

  const refreshPageDataNow = useCallback(
    async (opts?: { force?: boolean }) => {
      const now = Date.now();
      if (!opts?.force && now - lastAutoRefreshMsRef.current < 12000) {
        return;
      }
      if (isRefreshingPageRef.current) return;
      isRefreshingPageRef.current = true;
      lastAutoRefreshMsRef.current = now;
      setIsAutoSyncing(true);

      try {
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && !import.meta.env.DEV) {
          navigator.serviceWorker
            .getRegistration()
            .then(reg => reg?.update())
            .catch(() => {});
        }

        const onlineNow = await checkNetworkNow();
        const uid = firebaseUser?.uid;

        if (onlineNow && uid && hasCloudAuth) {
          await syncOfflineOutboxNow().catch(() => {});

          const [
            pubSnap,
            ownSnap,
            usersSnap,
            ownedChatsSnap,
            peerChatsSnap,
            publicChatsSnap,
            membershipsSnap,
            chatFoldersSnap,
            profileFoldersSnap,
          ] = await Promise.all([
            getDocs(
              query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(100))
            ).catch(() => null),
            getDocs(
              query(collection(db, 'posts'), where('authorId', '==', uid), limit(100))
            ).catch(() => null),
            getDocs(
              query(
                collection(db, 'users'),
                where('status', 'in', ['online', 'offline', 'busy']),
                limit(2000)
              )
            ).catch(() => null),
            getDocs(
              query(collection(db, 'chats'), where('ownerId', '==', uid), limit(200))
            ).catch(() => null),
            getDocs(
              query(collection(db, 'chats'), where('peerUserId', '==', uid), limit(200))
            ).catch(() => null),
            getDocs(
              query(collection(db, 'chats'), where('visibility', '==', 'public'), limit(150))
            ).catch(() => null),
            getDocs(
              query(collection(db, 'users', uid, 'memberships'), where('userId', '==', uid))
            ).catch(() => null),
            getDocs(
              query(collection(db, 'users', uid, 'chat_folders'), where('userId', '==', uid))
            ).catch(() => null),
            getDocs(
              query(collection(db, 'users', uid, 'profile_folders'), where('userId', '==', uid))
            ).catch(() => null),
          ]);

          if (usersSnap) {
            const byUid = new Map<string, UserPublic>();
            const latestProfile = profileRef.current;
            if (latestProfile?.uid === uid) {
              byUid.set(uid, latestProfile);
            }
            usersSnap.docs.forEach(d => {
              const u = d.data() as UserPublic;
              if (u?.uid) {
                byUid.set(u.uid, u);
              }
            });
            setUsersDirectory(Array.from(byUid.values()));
          }

          if (ownedChatsSnap) {
            const map: Record<string, Chat> = {};
            ownedChatsSnap.docs.forEach(d => {
              const data = d.data() as Chat;
              if (data?.chatId) map[data.chatId] = data;
            });
            setOwnedChatsMap(map);
          }

          if (peerChatsSnap) {
            const map: Record<string, Chat> = {};
            peerChatsSnap.docs.forEach(d => {
              const data = d.data() as Chat;
              if (data?.chatId) map[data.chatId] = data;
            });
            setPeerChatsMap(map);
          }

          if (publicChatsSnap) {
            const map: Record<string, Chat> = {};
            publicChatsSnap.docs.forEach(d => {
              const data = d.data() as Chat;
              if (data?.chatId) map[data.chatId] = data;
            });
            setPublicChatsMap(map);
          }

          if (membershipsSnap) {
            const map: Record<string, UserMembership> = {};
            membershipsSnap.docs.forEach(d => {
              const data = d.data() as UserMembership;
              if (data?.chatId) map[data.chatId] = data;
            });
            setMemberships(map);
          }

          if (chatFoldersSnap) {
            const list = chatFoldersSnap.docs
              .map(d => d.data() as ChatFolder)
              .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
            setChatFolders(list);
          }

          if (profileFoldersSnap) {
            const list = profileFoldersSnap.docs
              .map(d => d.data() as ProfileFolder)
              .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
            setMyProfileFolders(list);
          }

          if (pubSnap || ownSnap) {
            const mergedMap = new Map<string, Post>();
            pubSnap?.docs.forEach(d => {
              const p = d.data() as Post;
              if (p?.postId) mergedMap.set(p.postId, p);
            });
            ownSnap?.docs.forEach(d => {
              const p = d.data() as Post;
              if (p?.postId) mergedMap.set(p.postId, p);
            });
            if (mergedMap.size > 0) {
              setPosts(prev => {
                const combined = new Map<string, Post>();
                prev.forEach(p => {
                  if (p?.postId) combined.set(p.postId, p);
                });
                mergedMap.forEach((p, id) => combined.set(id, p));
                return Array.from(combined.values()).sort((a, b) => {
                  const ta = extractTimestampMs(a.createdAt, a.postId);
                  const tb = extractTimestampMs(b.createdAt, b.postId);
                  return tb - ta;
                });
              });
            }
          }

          // On explicit forced sync, also pull fresh messages for the active open chat
          const openCid = activeChatIdRef.current;
          if (
            opts?.force &&
            openCid &&
            !openCid.startsWith('local_') &&
            !openCid.startsWith('chat_system_security_') &&
            !openCid.startsWith('chat_system_channels_')
          ) {
            const openChatObj = chatsRef.current.find(c => c.chatId === openCid) || null;
            if (openChatObj) {
              let fetchedMsgs: Message[] = [];
              if (openChatObj.visibility === 'public') {
                const mSnap = await getDocs(
                  query(
                    collection(db, 'chats', openCid, 'messages'),
                    where('chatId', '==', openCid),
                    where('chatVisibility', '==', 'public')
                  )
                ).catch(() => null);
                if (mSnap) fetchedMsgs = mSnap.docs.map(d => d.data() as Message);
              } else if (openChatObj.type === 'group' || openChatObj.type === 'channel') {
                const mSnap = await getDocs(
                  query(collection(db, 'chats', openCid, 'messages'), where('chatId', '==', openCid))
                ).catch(() => null);
                if (mSnap) fetchedMsgs = mSnap.docs.map(d => d.data() as Message);
              } else {
                const [sSnap, rSnap] = await Promise.all([
                  getDocs(
                    query(
                      collection(db, 'chats', openCid, 'messages'),
                      where('chatId', '==', openCid),
                      where('senderId', '==', uid)
                    )
                  ).catch(() => null),
                  getDocs(
                    query(
                      collection(db, 'chats', openCid, 'messages'),
                      where('chatId', '==', openCid),
                      where('recipientId', '==', uid)
                    )
                  ).catch(() => null),
                ]);
                const byId = new Map<string, Message>();
                sSnap?.docs.forEach(d => {
                  const m = d.data() as Message;
                  if (m?.messageId) byId.set(m.messageId, m);
                });
                rSnap?.docs.forEach(d => {
                  const m = d.data() as Message;
                  if (m?.messageId) byId.set(m.messageId, m);
                });
                fetchedMsgs = Array.from(byId.values());
              }
              if (fetchedMsgs.length > 0 && activeChatIdRef.current === openCid) {
                setRawMessages(prev => {
                  const merged = new Map<string, Message>();
                  prev.forEach(m => merged.set(m.messageId, m));
                  fetchedMsgs.forEach(m => {
                    if (m?.messageId) merged.set(m.messageId, m);
                  });
                  const sorted = Array.from(merged.values()).sort(compareMessagesChronologically);
                  void saveOfflineSnapshot(
                    `chat_messages_${uid}_${openCid}`,
                    sanitizeForSnapshot(sorted.slice(-150))
                  );
                  return sorted;
                });
              }
            }
          }

          await syncLocalStateWithServer().catch(() => {});
          markCloudSynced(true);
        } else if (onlineNow && uid) {
          const syncedRelay = await syncLocalStateWithServer().catch(() => false);
          if (syncedRelay) {
            markCloudSynced(true);
          }
        }

        setVisibilityTick(t => t + 1);
        window.dispatchEvent(new CustomEvent('mender:app-refreshed'));
      } finally {
        isRefreshingPageRef.current = false;
        setIsAutoSyncing(false);
      }
    },
    [checkNetworkNow, firebaseUser?.uid, hasCloudAuth, markCloudSynced, syncLocalStateWithServer, syncOfflineOutboxNow]
  );

  const setAutoSyncEnabled = useCallback(
    (enabled: boolean) => {
      setAutoSyncEnabledState(enabled);
      try {
        localStorage.setItem('mender_auto_sync_global', enabled ? '1' : '0');
        if (firebaseUser?.uid) {
          localStorage.setItem(`mender_auto_sync_${firebaseUser.uid}`, enabled ? '1' : '0');
        }
      } catch {
        // ignore storage errors
      }
      if (enabled) {
        void refreshPageDataNow({ force: true });
      }
    },
    [firebaseUser?.uid, refreshPageDataNow]
  );

  // Immediately sync newly registered or deleted users in usersDirectory and chats
  useEffect(() => {
    const handleUserRegistered = (e: Event) => {
      const regUser = (e as CustomEvent)?.detail?.user as UserPublic | undefined;
      if (regUser?.uid) {
        setUsersDirectory(prev => {
          const byUid = new Map(prev.map(u => [u.uid, u]));
          byUid.set(regUser.uid, regUser);
          return Array.from(byUid.values());
        });
      }
      void refreshPageDataNow({ force: true });
    };
    const handleUserDeleted = (e: Event) => {
      const deletedUid = String((e as CustomEvent)?.detail?.uid || '').trim();
      if (!deletedUid) return;
      setUsersDirectory(prev => prev.filter(u => u.uid !== deletedUid));
      if (firebaseUser?.uid === deletedUid) {
        setOwnedChatsMap({});
        setPeerChatsMap({});
        setPublicChatsMap({});
        setMemberFetchedChatsMap({});
        setMemberships({});
        setPosts([]);
        setActiveChatId(null);
      }
    };
    window.addEventListener('mender:user-registered', handleUserRegistered);
    window.addEventListener('mender:user-deleted', handleUserDeleted);
    return () => {
      window.removeEventListener('mender:user-registered', handleUserRegistered);
      window.removeEventListener('mender:user-deleted', handleUserDeleted);
    };
  }, [firebaseUser?.uid, refreshPageDataNow]);

  // Automatically synchronize data on app entry, resume, reconnect, and periodic visible heartbeat
  useEffect(() => {
    if (!firebaseUser?.uid || !profileRef.current) return;
    if (autoSyncEnabled) {
      void refreshPageDataNow();
    }

    const handleResume = () => {
      if (autoSyncEnabled) {
        void refreshPageDataNow();
      }
    };
    window.addEventListener('mender:visibility-resume', handleResume);
    window.addEventListener('pageshow', handleResume);
    window.addEventListener('online', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('mender:api-origin-changed', handleResume);

    const periodicTimer =
      autoSyncEnabled && isOnline && (hasCloudAuth || Boolean(relaySyncToken))
        ? window.setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            void refreshPageDataNow();
          }, 45000)
        : null;

    return () => {
      window.removeEventListener('mender:visibility-resume', handleResume);
      window.removeEventListener('pageshow', handleResume);
      window.removeEventListener('online', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('mender:api-origin-changed', handleResume);
      if (periodicTimer !== null) window.clearInterval(periodicTimer);
    };
  }, [firebaseUser?.uid, Boolean(profile), autoSyncEnabled, isOnline, hasCloudAuth, relaySyncToken, refreshPageDataNow]);

  // Keep local state synchronized when privacy/invite settings or invite-join events happen
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return;

    const handleChatUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail?.chatId) return;
      const cid = String(detail.chatId);

      const applyPatch = (c: Chat): Chat => ({
        ...c,
        ...(detail.visibility !== undefined ? { visibility: detail.visibility } : {}),
        ...(detail.joinByRequest !== undefined ? { joinByRequest: detail.joinByRequest } : {}),
        ...(detail.hideMembersList !== undefined ? { hideMembersList: Boolean(detail.hideMembersList) } : {}),
        ...(detail.callChatEnabled !== undefined ? { callChatEnabled: Boolean(detail.callChatEnabled) } : {}),
        ...(detail.reactionsMode !== undefined ? { reactionsMode: detail.reactionsMode } : {}),
        ...(Array.isArray(detail.allowedReactions) ? { allowedReactions: detail.allowedReactions } : {}),
        ...(typeof detail.maxReactionsPerMessage === 'number'
          ? { maxReactionsPerMessage: detail.maxReactionsPerMessage }
          : {}),
        ...(Array.isArray(detail.tags) ? { tags: detail.tags } : {}),
        ...(detail.memberTags && typeof detail.memberTags === 'object'
          ? { memberTags: detail.memberTags }
          : {}),
        ...(detail.inviteCode !== undefined ? { inviteCode: detail.inviteCode } : {}),
        ...(typeof detail.membersCount === 'number' ? { membersCount: detail.membersCount } : {}),
        ...(detail.name !== undefined ? { name: detail.name } : {}),
        ...(detail.description !== undefined ? { description: detail.description } : {}),
      });

      setOwnedChatsMap(prev => (prev[cid] ? { ...prev, [cid]: applyPatch(prev[cid]) } : prev));
      setPeerChatsMap(prev => (prev[cid] ? { ...prev, [cid]: applyPatch(prev[cid]) } : prev));
      setActiveCallChatDirect(prev => (prev?.chatId === cid ? applyPatch(prev) : prev));
      setMemberFetchedChatsMap(prev =>
        prev[cid] ? { ...prev, [cid]: applyPatch(prev[cid]) } : prev
      );
      setPublicChatsMap(prev => {
        if (detail.visibility === 'private') {
          if (!(cid in prev)) return prev;
          const next = { ...prev };
          delete next[cid];
          return next;
        }
        if (prev[cid]) {
          return { ...prev, [cid]: applyPatch(prev[cid]) };
        }
        return prev;
      });
    };

    const handleChatJoined = async (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const cid = String(detail?.chatId || '').trim();
      if (!cid) return;

      await upsertChatPreference(cid, {
        hasLeft: false,
        isHidden: false,
        isArchived: false,
      }).catch(() => {});

      if (detail?.chat) {
        const joinedChat = detail.chat as Chat;
        setMemberFetchedChatsMap(prev => ({ ...prev, [cid]: joinedChat }));
        setMemberships(prev =>
          prev[cid]
            ? { ...prev, [cid]: { ...prev[cid], hasLeft: false, isHidden: false } }
            : {
                ...prev,
                [cid]: {
                  userId: uid,
                  chatId: cid,
                  role: joinedChat.ownerId === uid ? 'owner' : 'member',
                  isPinned: false,
                  isMuted: false,
                  isHidden: false,
                  hasLeft: false,
                },
              }
        );
      } else if (hasCloudAuth && auth.currentUser) {
        try {
          const [cSnap, mSnap] = await Promise.all([
            getDoc(doc(db, 'chats', cid)).catch(() => null),
            getDoc(doc(db, 'users', uid, 'memberships', cid)).catch(() => null),
          ]);
          if (cSnap?.exists()) {
            setMemberFetchedChatsMap(prev => ({ ...prev, [cid]: cSnap.data() as Chat }));
          }
          if (mSnap?.exists()) {
            setMemberships(prev => ({ ...prev, [cid]: mSnap.data() as UserMembership }));
          } else {
            setMemberships(prev => ({
              ...prev,
              [cid]: prev[cid] || {
                userId: uid,
                chatId: cid,
                role: 'member',
                isPinned: false,
                isMuted: false,
                isHidden: false,
                hasLeft: false,
              },
            }));
          }
        } catch {
          // ignore
        }
      }
    };

    const handleChatMemberAdded = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const cid = String(detail?.chatId || '').trim();
      const member = detail?.member as ChatMember | undefined;
      if (!cid || !member?.userId) return;
      if (activeChatIdRef.current === cid) {
        setActiveChatMembers(prev =>
          prev.some(m => m.userId === member.userId) ? prev : [...prev, member]
        );
      }
    };

    window.addEventListener('mender:chat-updated', handleChatUpdated);
    window.addEventListener('mender:chat-joined', handleChatJoined);
    window.addEventListener('mender:chat-member-added', handleChatMemberAdded);
    return () => {
      window.removeEventListener('mender:chat-updated', handleChatUpdated);
      window.removeEventListener('mender:chat-joined', handleChatJoined);
      window.removeEventListener('mender:chat-member-added', handleChatMemberAdded);
    };
  }, [firebaseUser?.uid, hasCloudAuth]);

  // Automatically flush offline outbox whenever network returns or pending items exist
  useEffect(() => {
    if (!isOnline || !firebaseUser?.uid || !profileRef.current || !hasCloudAuth) return;
    void syncOfflineOutboxNow();
    if (pendingOutbox.length === 0) return;
    const timer = window.setInterval(() => {
      void syncOfflineOutboxNow();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [isOnline, firebaseUser?.uid, Boolean(profile), hasCloudAuth, pendingOutbox.length, syncOfflineOutboxNow]);

  // Trigger browser/native notifications and custom notification sound ONLY for genuinely new unmuted incoming events
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || !isOnline || chats.length === 0) return;

    const isInitialBaseline = notifBaselineUidRef.current !== uid;
    if (isInitialBaseline) {
      notifBaselineUidRef.current = uid;
    }

    const desktop = getMenderDesktop();
    const hasBrowserPermission =
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted';
    const canShowPopup =
      privateData?.notificationsEnabled !== false &&
      Boolean(desktop?.showNativeNotification || hasBrowserPermission);
    const canPlaySound =
      privateData?.notificationsEnabled !== false && privateData?.soundEnabled !== false;

    let stateDirty = false;

    for (const c of chats) {
      const msgMs = extractTimestampMs(c.updatedAt, c.chatId);
      if (msgMs <= 0 || !c.lastMessageSenderId) continue;

      const signature = `${c.lastMessageSenderId}::${(c.lastMessageText || '').trim().slice(0, 140)}`;
      const prev = notifiedChatStateRef.current[c.chatId];

      // Never notify for our own messages, already-processed signatures, or historical items during initial F5 load
      if (c.lastMessageSenderId === uid) {
        if (!prev || msgMs > prev.msgMs || signature !== prev.signature) {
          notifiedChatStateRef.current[c.chatId] = { msgMs, signature };
          stateDirty = true;
        }
        continue;
      }

      // First snapshot after F5/reload: baseline historical messages without notifying, even for system bots
      if (isInitialBaseline && (!prev || msgMs <= sessionStartTimeMsRef.current)) {
        if (!prev || msgMs > prev.msgMs || signature !== prev.signature) {
          notifiedChatStateRef.current[c.chatId] = { msgMs, signature };
          stateDirty = true;
        }
        continue;
      }

      // Deduplicate repeated onSnapshot emits (e.g. serverTimestamp latency compensation or cache+live emit)
      if (prev && (signature === prev.signature || msgMs <= prev.msgMs)) {
        if (msgMs > prev.msgMs && signature === prev.signature) {
          notifiedChatStateRef.current[c.chatId] = { msgMs, signature };
          stateDirty = true;
        }
        continue;
      }

      // Also skip stale historical records older than session start unless they weren't seen before and are truly recent
      if (!prev && msgMs < sessionStartTimeMsRef.current - 5000) {
        notifiedChatStateRef.current[c.chatId] = { msgMs, signature };
        stateDirty = true;
        continue;
      }

      notifiedChatStateRef.current[c.chatId] = { msgMs, signature };
      stateDirty = true;

      // Strictly respect muted chats (channels, groups, bots, and personal DMs)
      if (c.isMuted || c.isArchived) {
        continue;
      }

      const isBackgroundOrOtherChat = document.hidden || c.chatId !== activeChatId;
      if (isBackgroundOrOtherChat) {
        if (canPlaySound) {
          playNotificationTone(privateData?.notificationToneId as NotificationToneId | undefined, uid);
        }
        if (canShowPopup) {
          void showBrowserOrNativeNotification({
            title: c.name,
            body: c.lastMessageText || 'Новое сообщение',
            chatId: c.chatId,
            tag: `${c.chatId}_${msgMs}`,
            silent: !canPlaySound,
          });
        }
      }
    }

    if (stateDirty) {
      writeUidScopedStorageJson('mender_notified_chats_state', uid, notifiedChatStateRef.current);
    }
  }, [
    chats,
    firebaseUser?.uid,
    isOnline,
    activeChatId,
    privateData?.notificationsEnabled,
    privateData?.soundEnabled,
    privateData?.notificationToneId,
  ]);

  // Play selected incoming call ringtone while ringing (respecting sound settings & muted DMs)
  useEffect(() => {
    if (!incomingCall || activeCall) {
      stopIncomingCallRingtone();
      return;
    }
    if (privateData?.notificationsEnabled === false || privateData?.soundEnabled === false) {
      stopIncomingCallRingtone();
      return;
    }
    const directChatWithCaller = chats.find(
      c =>
        c.type === 'direct' &&
        (c.peerUserId === incomingCall.callerId || c.ownerId === incomingCall.callerId)
    );
    if (directChatWithCaller?.isMuted) {
      stopIncomingCallRingtone();
      return;
    }
    startIncomingCallRingtone(
      privateData?.callRingtoneId as CallRingtoneId | undefined,
      firebaseUser?.uid
    );
    return () => {
      stopIncomingCallRingtone();
    };
  }, [
    incomingCall?.callId,
    activeCall?.callId,
    privateData?.notificationsEnabled,
    privateData?.soundEnabled,
    privateData?.callRingtoneId,
    chats,
    firebaseUser?.uid,
  ]);

  const sendMessage = async (params: {
    content: string;
    type?: MessageType;
    mediaBlobOrFile?: Blob | File | null;
    mediaItems?: { file: File; type: 'image' | 'video' }[];
    mediaUrl?: string;
    mediaName?: string;
    mediaSize?: number;
    duration?: number;
    replyTo?: { messageId: string; senderName: string; content: string } | null;
    forwardedFromName?: string;
  }) => {
    if (!firebaseUser || !profile || !activeChat) return;
    const myUid = firebaseUser.uid;
    const chatId = activeChat.chatId;
    const createdAtMs = getSyncedNowMs();
    const messageId = sanitizeId(`msg_${createdAtMs}_${Math.random().toString(36).slice(2, 7)}`);
    const rawRecipientId =
      activeChat.ownerId === myUid ? activeChat.peerUserId || myUid : activeChat.ownerId;
    const recipientId = sanitizeId(rawRecipientId || myUid);
    const msgType: MessageType = params.type || 'text';

    const safeMyName =
      (profile.displayName || profile.username || 'Пользователь').trim().slice(0, 80) ||
      'Пользователь';
    const safeMyAvatar = (profile.avatarUrl || '').slice(0, 2000);
    const hasMediaItems = Boolean(params.mediaItems && params.mediaItems.length > 0);
    const filesToUpload = hasMediaItems ? params.mediaItems!.slice(0, 10) : [];
    const finalMsgType: MessageType = hasMediaItems
      ? filesToUpload.some(m => m.type === 'image')
        ? 'image'
        : 'video'
      : params.type || 'text';

    const trimmedInput = (params.content || '').trim();
    if (!trimmedInput && !hasMediaItems && !params.mediaBlobOrFile && !params.mediaUrl) {
      return;
    }

    const cleanContent =
      (
        trimmedInput ||
        (filesToUpload.length > 1
          ? `Медиаальбом (${filesToUpload.length} файла)`
          : finalMsgType === 'video'
          ? 'Видеозапись'
          : finalMsgType === 'image'
          ? 'Фотография'
          : finalMsgType === 'sticker'
          ? 'Стикер'
          : finalMsgType === 'voice'
          ? 'Голосовое сообщение'
          : finalMsgType === 'video_circle'
          ? 'Видеокружочек'
          : finalMsgType === 'file'
          ? params.mediaName?.trim() || 'Документ'
          : 'Сообщение')
      )
        .trim()
        .slice(0, 4000) || 'Сообщение';

    // Interactive command handling inside Mender Управление каналами и группами
    if (chatId.startsWith('chat_system_channels_')) {
      const userCommandMsg: Message = {
        messageId,
        chatId,
        senderId: myUid,
        senderName: safeMyName,
        senderAvatar: safeMyAvatar,
        recipientId: 'mender_channels_bot',
        chatVisibility: 'private',
        type: 'text',
        content: cleanContent,
        mediaUrl: '',
        duration: 0,
        status: 'sent',
        likesCount: 0,
        createdAt: { seconds: Math.floor(createdAtMs / 1000) },
        updatedAt: { seconds: Math.floor(createdAtMs / 1000) },
      };

      const replyId = sanitizeId(`msg_chbot_reply_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const replyMsg: Message = {
        messageId: replyId,
        chatId,
        senderId: 'mender_channels_bot',
        senderName: 'Управление каналами и группами',
        senderAvatar: '/icon.svg',
        recipientId: myUid,
        chatVisibility: 'private',
        type: 'text',
        content: `🤖 Бот «Управление каналами и группами»\n\nВы написали: «${cleanContent}»\n\n📌 Чтобы передать права владельца:\n1. Откройте нужный канал или группу из списка чатов.\n2. Нажмите «Информация» ➔ «Покинуть».\n3. Выберите «Покинуть и передать права» и укажите нужного администратора.\n\nКогда вам предложат стать владельцем, предложение с кнопками «Принять» и «Отказаться» появится прямо в этом диалоге.`,
        mediaUrl: '',
        duration: 0,
        status: 'delivered',
        likesCount: 0,
        createdAt: { seconds: Math.floor(Date.now() / 1000) + 1 },
        updatedAt: { seconds: Math.floor(Date.now() / 1000) + 1 },
      };

      setRawMessages(prev => [...prev, userCommandMsg, replyMsg]);
      void saveOfflineSnapshot(`chat_messages_${myUid}_${chatId}`, [...rawMessages, userCommandMsg, replyMsg].slice(-150));
      return;
    }

    // Interactive command handling inside Mender Безопасность
    if (chatId.startsWith('chat_system_security_')) {
      const userCommandMsg: Message = {
        messageId,
        chatId,
        senderId: myUid,
        senderName: safeMyName,
        senderAvatar: safeMyAvatar,
        recipientId: 'mender_security_bot',
        chatVisibility: 'private',
        type: 'text',
        content: cleanContent,
        mediaUrl: '',
        duration: 0,
        status: 'sent',
        likesCount: 0,
        createdAt: { seconds: Math.floor(createdAtMs / 1000) },
        updatedAt: { seconds: Math.floor(createdAtMs / 1000) },
      };
      await appendLocalSecurityMessage(myUid, userCommandMsg, cleanContent);

      const cmd = cleanContent.toLowerCase().trim();
      const digitsOnly = cleanContent.replace(/\D/g, '');
      const hasPinConfigured = Boolean(privateData?.pinHash && privateData?.pinSalt);
      const is2FaEnabled = Boolean(hasPinConfigured && privateData?.twoFactorEnabled !== false);

      if (
        hasPinConfigured &&
        digitsOnly.length >= 4 &&
        digitsOnly.length <= 8 &&
        (cmd === digitsOnly || cmd.startsWith('код ') || cmd.startsWith('code ') || cmd.startsWith('пин '))
      ) {
        const pinRes = await verifySecurityPinAction(digitsOnly);
        if (pinRes.ok) {
          const otp = generateSecurity6Code();
          await sendSecurityBotMessage({
            uid: myUid,
            messageIdPrefix: 'msg_qr',
            lastPreviewText: `🔑 Подтверждённый резервный 6-код: ${otp}`,
            content:
              `🔐 Личность подтверждена защитным кодом!\n\n` +
              `• Одноразовый резервный 6-код: ${otp}\n` +
              `• Срок действия: 3 минуты\n` +
              `• Статус запроса кода при входе: ${is2FaEnabled ? 'Включён' : 'Выключен'}\n\n` +
              `Никому не передавайте этот код.`,
          });
        } else {
          await sendSecurityBotMessage({
            uid: myUid,
            messageIdPrefix: 'msg_alert',
            lastPreviewText: pinRes.locked
              ? `⏳ Превышен лимит попыток (пауза ${pinRes.lockoutSecondsLeft} с)`
              : '🚨 Неверный защитный 6-код!',
            content: pinRes.locked
              ? `⏳ Сработала защита от перебора 2FA PIN!\n\nСлишком много неверных попыток подряд. Проверка заблокирована на ${pinRes.lockoutSecondsLeft} сек.`
              : `🚨 Введён неверный защитный код (2FA PIN)! Осталось попыток: ${pinRes.attemptsLeft}.\n\nДоступ к генерации резервного кода отклонён. Проверьте ваш 6-значный код в разделе Настройки → Пароль и 2FA.`,
          });
        }
      } else if (cmd === 'код' || cmd === 'code' || cmd.includes('6-код') || cmd.includes('пин')) {
        await sendSecurityBotMessage({
          uid: myUid,
          messageIdPrefix: 'msg_sec',
          lastPreviewText: '🔒 Защита от взлома: простое слово «код» отключено',
          content:
            `🔒 Защита от взлома активирована: по простому слову «код» секретный код не выдаётся!\n\n` +
            `• Запрос 6-кода при входе: ${is2FaEnabled ? '✅ ВКЛЮЧЁН (запрашивается при каждом входе)' : hasPinConfigured ? '⚠️ ВЫКЛЮЧЕН тумблером в настройках' : '⚠️ НЕ НАСТРОЕН'}\n` +
            `• Запрос 6-кода при входе по QR: ${privateData?.qr6CodeEnabled ? '✅ ВКЛЮЧЁН' : 'ℹ️ ВЫКЛЮЧЕН'}\n\n` +
            `${
              hasPinConfigured
                ? 'Чтобы получить резервный одноразовый код здесь, введите ваш личный защитный 6-код (например: «код 123456»). Управление тумблерами защиты находится в Настройки → Пароль и 2FA.'
                : 'Откройте Настройки → Пароль и 2FA, установите ваш 6-значный защитный код и включите тумблер «Запрашивать 6-код при входе».'
            }`,
        });
      } else if (cmd.includes('статус') || cmd.includes('провер') || cmd.includes('защит') || cmd.includes('audit')) {
        await sendSecurityEventNotification(myUid, {
          type: 'audit',
          summary: {
            hasPin: is2FaEnabled,
            qr6CodeEnabled: Boolean(privateData?.qr6CodeEnabled),
            isCloudSession: hasCloudAuth,
            emailVerified: Boolean(hasCloudAuth && !isEmailVerificationPending),
          },
        });
      } else {
        await sendSecurityBotMessage({
          uid: myUid,
          messageIdPrefix: 'msg_sec_help',
          lastPreviewText: '🛡️ Центр управления Mender Безопасность',
          content:
            `🛡️ Центр управления Mender Безопасность:\n\n` +
            `• «статус» — полная проверка защиты аккаунта и тумблеров\n` +
            `• «код <ваш 6-код>» — выпуск резервного кода только после проверки вашего секретного кода\n` +
            `• Нажмите кнопку «Тумблеры защиты и 6-код» ниже, чтобы включить запрос 6-кода при входе и при QR-привязке.`,
        });
      }
      return;
    }

    const attachedName =
      params.mediaName ||
      (params.mediaBlobOrFile instanceof File
        ? params.mediaBlobOrFile.name
        : msgType === 'file'
        ? cleanContent.slice(0, 120)
        : `${finalMsgType}_${createdAtMs}.webm`);
    const attachedSize = params.mediaSize ?? params.mediaBlobOrFile?.size;

    const isGifAttachment =
      Boolean(params.mediaBlobOrFile?.type === 'image/gif') || /\.gif$/i.test(attachedName);

    let localPreviewUrl = params.mediaUrl || '';
    let precomputedImageDataUrl =
      params.mediaUrl && params.mediaUrl.startsWith('data:') ? params.mediaUrl : '';
    if (!hasMediaItems && params.mediaBlobOrFile && !localPreviewUrl) {
      const fallbackMime =
        msgType === 'image'
          ? isGifAttachment
            ? 'image/gif'
            : 'image/jpeg'
          : msgType === 'sticker'
          ? 'image/webp'
          : msgType === 'voice'
          ? 'audio/webm'
          : msgType === 'file'
          ? 'application/octet-stream'
          : 'video/mp4';
      localPreviewUrl = await saveLocalMediaBlobForOffline(
        messageId,
        params.mediaBlobOrFile,
        fallbackMime
      );
      if (msgType === 'image' && !isGifAttachment && params.mediaBlobOrFile.size > 0) {
        const previewDataUrl = await compressImageToDataUrl(
          params.mediaBlobOrFile,
          1080,
          0.76,
          280000
        );
        if (previewDataUrl) {
          localPreviewUrl = previewDataUrl;
          precomputedImageDataUrl = previewDataUrl;
        }
      }
    }

    // Prepare local offline previews & cached blobs for multi-media album items (1..10)
    const stagedMediaItems = hasMediaItems
      ? await Promise.all(
          filesToUpload.map(async (item, idx) => {
            const fname = item.file.name || (item.type === 'video' ? `video_${idx}.mp4` : `photo_${idx}.jpg`);
            const itemIsGif = item.file.type === 'image/gif' || /\.gif$/i.test(fname);
            const fallbackMime =
              item.type === 'video' ? 'video/mp4' : itemIsGif ? 'image/gif' : 'image/jpeg';
            let preview = await saveLocalMediaBlobForOffline(
              `${messageId}_${idx}`,
              item.file,
              fallbackMime
            );
            if (item.type === 'image' && !itemIsGif && item.file.size > 0 && filesToUpload.length <= 4) {
              const thumb = await compressImageToDataUrl(
                item.file,
                720,
                0.7,
                Math.floor(240000 / filesToUpload.length)
              );
              if (thumb) preview = thumb;
            }
            return {
              file: item.file,
              type: item.type,
              name: fname.slice(0, 255),
              size: item.file.size || 0,
              previewUrl: preview,
            };
          })
        )
      : [];

    if (stagedMediaItems.length > 0 && !localPreviewUrl) {
      localPreviewUrl = stagedMediaItems[0].previewUrl;
    }

    const outboxItem: OfflineOutboxMessage = {
      messageId,
      chatId,
      chatVisibility: activeChat.visibility,
      senderId: myUid,
      senderName: safeMyName,
      senderAvatar: safeMyAvatar,
      recipientId: sanitizeId(recipientId),
      type: finalMsgType,
      content: cleanContent,
      mediaBlob: params.mediaBlobOrFile || null,
      mediaItems:
        stagedMediaItems.length > 0
          ? stagedMediaItems.map(m => ({
              blob: m.file,
              type: m.type,
              name: m.name,
              size: m.size,
              localPreviewUrl: m.previewUrl,
            }))
          : undefined,
      mediaFilename: attachedName,
      mediaMimeType: params.mediaBlobOrFile?.type || '',
      mediaSize: typeof attachedSize === 'number' ? Math.round(attachedSize) : undefined,
      localPreviewUrl,
      duration: Math.max(0, Math.min(3600, Math.round(params.duration || 0))),
      replyTo: params.replyTo || null,
      forwardedFromName: params.forwardedFromName,
      createdAtMs,
      attempts: 0,
    };

    const saveToOfflineQueue = async () => {
      await enqueueOutboxMessage(outboxItem);
      setPendingOutbox(prev => [...prev.filter(x => x.messageId !== messageId), outboxItem]);
    };

    if (!hasCloudAuth) {
      const localMsg: Message = {
        messageId,
        chatId,
        senderId: myUid,
        senderName: safeMyName,
        senderAvatar: safeMyAvatar,
        recipientId: sanitizeId(recipientId),
        chatVisibility: activeChat.visibility,
        type: finalMsgType,
        content: cleanContent,
        mediaUrl: stagedMediaItems.length > 1 ? '' : localPreviewUrl,
        mediaItems:
          stagedMediaItems.length > 1
            ? stagedMediaItems.map(m => ({
                url: m.previewUrl,
                type: m.type,
                name: m.name,
                size: m.size,
              }))
            : undefined,
        mediaName: finalMsgType === 'file' || isGifAttachment ? attachedName.slice(0, 255) : undefined,
        mediaSize: finalMsgType === 'file' && typeof attachedSize === 'number' ? Math.round(attachedSize) : undefined,
        duration: Math.max(0, Math.min(3600, Math.round(params.duration || 0))),
        status: 'sent',
        likesCount: 0,
        replyToId: params.replyTo?.messageId,
        replyToSender: params.replyTo?.senderName,
        replyToText: params.replyTo
          ? (params.replyTo.content || 'Сообщение').slice(0, 500)
          : undefined,
        forwardedFromName: params.forwardedFromName,
        createdAt: { seconds: Math.floor(createdAtMs / 1000) },
        updatedAt: { seconds: Math.floor(createdAtMs / 1000) },
      };
      const updatedMsgs = [...rawMessages, localMsg];
      setRawMessages(updatedMsgs);
      void saveOfflineSnapshot(
        `chat_messages_${myUid}_${chatId}`,
        sanitizeForSnapshot(updatedMsgs.slice(-150))
      );
      const patchLocalChatPreview = (prev: Record<string, Chat>): Record<string, Chat> =>
        prev[chatId]
          ? {
              ...prev,
              [chatId]: {
                ...prev[chatId],
                lastMessageText: cleanContent.slice(0, 500),
                lastMessageType: finalMsgType,
                lastMessageSenderId: myUid,
                updatedAt: { seconds: Math.floor(createdAtMs / 1000) },
              },
            }
          : prev;
      setOwnedChatsMap(patchLocalChatPreview);
      setPeerChatsMap(patchLocalChatPreview);
      setMemberFetchedChatsMap(patchLocalChatPreview);
      setPublicChatsMap(patchLocalChatPreview);

      try {
        const qKey = `mender_pending_relay_msgs_${myUid}`;
        const existingQ = JSON.parse(localStorage.getItem(qKey) || '[]');
        const nextQ = Array.isArray(existingQ) ? existingQ : [];
        nextQ.push(sanitizeForSnapshot(localMsg));
        localStorage.setItem(qKey, JSON.stringify(nextQ.slice(-100)));
      } catch {
        // ignore queue storage error
      }
      void syncLocalStateWithServer({ pushPendingOnly: true }).then(ok => {
        if (ok) markCloudSynced(true);
      });
      return;
    }

    // Always persist to IndexedDB outbox BEFORE starting network upload/commit so crash/close never drops a message
    await saveToOfflineQueue();

    const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (!onlineNow) {
      return;
    }

    const hasActiveMembership = Boolean(memberships[chatId] && !memberships[chatId].hasLeft);
    const isAlreadyMember =
      activeChat.ownerId === myUid ||
      activeChat.peerUserId === myUid ||
      activeChatMembers.some(m => m.userId === myUid) ||
      hasActiveMembership;
    if (!isAlreadyMember && activeChat.visibility === 'public') {
      try {
        await joinPublicChat(activeChat);
      } catch {
        // continue gracefully if offline dropped mid-join or retry in commit recovery
      }
    }

    try {
      let mediaUrl = params.mediaUrl || '';
      let computedMediaItems: MessageMediaItem[] | undefined = undefined;

      if (stagedMediaItems.length > 0) {
        const perFileMaxChars = Math.min(550000, Math.floor(580000 / Math.max(1, stagedMediaItems.length)));
        const uploadedResults = await Promise.all(
          stagedMediaItems.map(async item => {
            const url = await uploadMediaFile(
              item.file,
              myUid,
              'messages',
              item.name,
              perFileMaxChars
            );
            return {
              url: url.slice(0, 800000),
              type: item.type,
              name: item.name,
              size: item.size,
            };
          })
        );
        if (uploadedResults.length === 1) {
          mediaUrl = uploadedResults[0]?.url || '';
        } else {
          computedMediaItems = uploadedResults;
          // Avoid duplicating large data: URL in both mediaUrl and mediaItems[0].url (keeps doc well under 1 MiB)
          const firstUrl = uploadedResults[0]?.url || '';
          mediaUrl = firstUrl.startsWith('http') ? firstUrl : '';
        }
      } else if (!mediaUrl && params.mediaBlobOrFile) {
        const folder =
          msgType === 'voice'
            ? 'voice'
            : msgType === 'video_circle'
            ? 'video_circles'
            : msgType === 'file'
            ? 'documents'
            : 'messages';
        mediaUrl = await uploadMediaFile(
          params.mediaBlobOrFile,
          myUid,
          folder,
          attachedName,
          760000,
          precomputedImageDataUrl || undefined
        );
      }

      let resolvedVisibility: VisibilityType = activeChat.visibility || 'private';

      const buildMsgRecord = (forRelay = false) => {
        const tsVal = forRelay ? '__SERVER_TIMESTAMP__' : serverTimestamp();
        const newMsg: Record<string, any> = {
          messageId,
          chatId,
          senderId: myUid,
          senderName: safeMyName,
          senderAvatar: safeMyAvatar,
          recipientId: sanitizeId(recipientId),
          chatVisibility: resolvedVisibility,
          type: finalMsgType,
          content: cleanContent,
          mediaUrl: mediaUrl.slice(0, 800000),
          duration: Math.max(0, Math.min(3600, Math.round(params.duration || 0))),
          status: 'sent',
          likesCount: 0,
          createdAt: tsVal,
          updatedAt: tsVal,
        };
        if (computedMediaItems && computedMediaItems.length > 0) {
          newMsg.mediaItems = computedMediaItems;
        }
        if (attachedName && (finalMsgType === 'file' || isGifAttachment)) {
          newMsg.mediaName = attachedName.slice(0, 255);
        }
        if (typeof attachedSize === 'number' && attachedSize >= 0 && finalMsgType === 'file') {
          newMsg.mediaSize = Math.round(attachedSize);
        }

        if (params.replyTo?.messageId) {
          newMsg.replyToId = sanitizeId(params.replyTo.messageId);
          newMsg.replyToSender = (params.replyTo.senderName || 'Собеседник').slice(0, 80);
          newMsg.replyToText = (params.replyTo.content || 'Сообщение').slice(0, 500);
        }
        if (params.forwardedFromName) {
          newMsg.forwardedFromName = params.forwardedFromName.slice(0, 80);
        }
        return newMsg;
      };

      const applyRelayOptimistic = () => {
        const relayLocalMsg: Message = {
          ...(buildMsgRecord(false) as Message),
          createdAt: toTimestampObject(createdAtMs),
          updatedAt: toTimestampObject(createdAtMs),
        };
        committedOptimisticMsgsRef.current.set(messageId, {
          msg: relayLocalMsg,
          committedAtMs: Date.now(),
        });
        if (activeChatIdRef.current === chatId) {
          setRawMessages(prev => {
            const next = [...prev.filter(m => m.messageId !== messageId), relayLocalMsg].sort(
              compareMessagesChronologically
            );
            void saveOfflineSnapshot(`chat_messages_${myUid}_${chatId}`, sanitizeForSnapshot(next.slice(-150)));
            return next;
          });
        }
        setOwnedChatsMap(prev =>
          prev[chatId]
            ? {
                ...prev,
                [chatId]: {
                  ...prev[chatId],
                  lastMessageText: cleanContent.slice(0, 500),
                  lastMessageType: finalMsgType,
                  lastMessageSenderId: myUid,
                  updatedAt: { seconds: Math.floor(createdAtMs / 1000) },
                },
              }
            : prev
        );
      };

      const sendViaMenderRelay = async (): Promise<boolean> => {
        const relayMsgDoc = buildMsgRecord(true);
        const ok = await relayWriteBatch([
          { op: 'set', path: `chats/${chatId}/messages/${messageId}`, data: relayMsgDoc },
          {
            op: 'update',
            path: `chats/${chatId}`,
            data: {
              lastMessageText: cleanContent.slice(0, 500),
              lastMessageType: finalMsgType,
              lastMessageSenderId: myUid,
              updatedAt: '__SERVER_TIMESTAMP__',
            },
          },
        ]);
        if (ok) {
          applyRelayOptimistic();
          await removeOutboxMessage(messageId);
          setPendingOutbox(prev => prev.filter(x => x.messageId !== messageId));
          setLastSyncedAt(Date.now());
        }
        return ok;
      };

      if (getBackendMode() === 'server_failover') {
        const relayed = await sendViaMenderRelay();
        if (relayed) return;
      }

      const buildCommitBatch = () => {
        const batch = writeBatch(db);
        const msgRef = doc(db, 'chats', chatId, 'messages', messageId);
        const newMsg = buildMsgRecord(false);
        batch.set(msgRef, newMsg);
        batch.update(doc(db, 'chats', chatId), {
          lastMessageText: cleanContent.slice(0, 500),
          lastMessageType: finalMsgType,
          lastMessageSenderId: myUid,
          updatedAt: serverTimestamp(),
        });
        return batch;
      };

      const commitWithTimeout = () =>
        Promise.race([
          buildCommitBatch().commit(),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 10000)),
        ]);

      const writeStartMs = performance.now();
      onlineSendClientMsRef.current.set(messageId, Date.now());
      try {
        await commitWithTimeout();
        markFirebaseLatency(performance.now() - writeStartMs);
      } catch (commitErr: any) {
        const commitCode = String(commitErr?.code || '').toLowerCase();
        if (isFirebaseDegradedError(commitErr)) {
          markFirebaseFailure(commitErr);
          const relayed = await sendViaMenderRelay();
          if (relayed) return;
        }
        // Recover from missing direct chat doc, stale visibility, or missing public membership
        // Note: Firestore returns permission-denied (not just not-found) when exists(/chats/chatId) is false!
        if (commitCode.includes('not-found') || commitCode.includes('permission-denied')) {
          const chatDocRef = doc(db, 'chats', chatId);
          const chatSnap = await getDoc(chatDocRef).catch(() => null);
          if (!chatSnap?.exists() && activeChat.type === 'direct') {
            const peerUid = sanitizeId(recipientId) || myUid;
            const myMemberRef = doc(db, 'chats', chatId, 'members', myUid);
            const myMemRef = doc(db, 'users', myUid, 'memberships', chatId);
            const [myMemberSnap, myMemSnap] = await Promise.all([
              getDoc(myMemberRef).catch(() => null),
              getDoc(myMemRef).catch(() => null),
            ]);
            if (myMemberSnap?.exists()) {
              await deleteDoc(myMemberRef).catch(() => {});
            }
            if (myMemSnap?.exists()) {
              await deleteDoc(myMemRef).catch(() => {});
            }
            const repairBatch = writeBatch(db);
            repairBatch.set(chatDocRef, {
              chatId,
              type: 'direct',
              visibility: 'private',
              name: (activeChat.name || 'Диалог').trim().slice(0, 100) || 'Диалог',
              description: (activeChat.description || '').slice(0, 500),
              avatarUrl: (activeChat.avatarUrl || '').slice(0, 2000),
              ownerId: myUid,
              peerUserId: peerUid,
              membersCount: 2,
              lastMessageText: cleanContent.slice(0, 500),
              lastMessageType: finalMsgType,
              lastMessageSenderId: myUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            repairBatch.set(myMemberRef, {
              chatId,
              userId: myUid,
              role: 'owner',
              displayName: safeMyName,
              avatarUrl: safeMyAvatar,
              joinedAt: serverTimestamp(),
            });
            repairBatch.set(myMemRef, {
              userId: myUid,
              chatId,
              role: 'owner',
              isPinned: false,
              isMuted: false,
              isHidden: false,
              joinedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            await repairBatch.commit();
            resolvedVisibility = 'private';
            await commitWithTimeout();
          } else if (chatSnap?.exists()) {
            const serverChat = chatSnap.data() as Chat;
            let didRepair = false;
            if (serverChat.visibility && serverChat.visibility !== resolvedVisibility) {
              resolvedVisibility = serverChat.visibility;
              didRepair = true;
            }
            const myMemberRef = doc(db, 'chats', chatId, 'members', myUid);
            const memberSnap = await getDoc(myMemberRef).catch(() => null);
            if (!memberSnap?.exists() && serverChat.type !== 'channel') {
              const canAutoJoin =
                serverChat.visibility === 'public' ||
                (Boolean(serverChat.inviteCode) && !serverChat.joinByRequest);
              if (canAutoJoin) {
                await joinPublicChat(serverChat);
                didRepair = true;
              }
            }
            if (
              typeof serverChat.avatarUrl === 'string' &&
              serverChat.avatarUrl.length > 2000 &&
              (serverChat.ownerId === myUid ||
                memberSnap?.data()?.role === 'owner' ||
                memberSnap?.data()?.role === 'admin')
            ) {
              await updateDoc(chatDocRef, {
                avatarUrl: '',
                updatedAt: serverTimestamp(),
              }).catch(() => {});
              didRepair = true;
            }
            if (didRepair) {
              await commitWithTimeout();
            } else {
              throw commitErr;
            }
          } else {
            throw commitErr;
          }
        } else {
          throw commitErr;
        }
      }

      const committedLocalMsg: Message = {
        ...(buildMsgRecord(false) as Message),
        createdAt: toTimestampObject(createdAtMs),
        updatedAt: toTimestampObject(createdAtMs),
      };
      committedOptimisticMsgsRef.current.set(messageId, {
        msg: committedLocalMsg,
        committedAtMs: Date.now(),
      });
      if (activeChatIdRef.current === chatId) {
        setRawMessages(prev =>
          prev.some(m => m.messageId === messageId)
            ? prev
            : [...prev, committedLocalMsg].sort(compareMessagesChronologically)
        );
      }

      await removeOutboxMessage(messageId);
      setPendingOutbox(prev => prev.filter(x => x.messageId !== messageId));
      setLastSyncedAt(Date.now());
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      const msg = String(err?.message || '').toLowerCase();
      const isNetworkIssue =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        code.includes('unavailable') ||
        code.includes('deadline-exceeded') ||
        msg.includes('network') ||
        msg.includes('offline') ||
        msg.includes('timeout');
      if (isNetworkIssue) {
        await saveToOfflineQueue();
        return;
      }
      await removeOutboxMessage(messageId);
      setPendingOutbox(prev => prev.filter(x => x.messageId !== messageId));
      handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}/messages/${messageId}`);
    }
  };

  const editMessage = async (messageId: string, newContent: string) => {
    if (!activeChat || !firebaseUser) return;
    const myUid = firebaseUser.uid;
    const chatId = activeChat.chatId;
    const msg = messages.find(m => m.messageId === messageId) || rawMessages.find(m => m.messageId === messageId);
    // Редактировать можно только свои собственные сообщения
    if (!msg || msg.senderId !== myUid) return;
    const cleanContent = newContent.trim().slice(0, 4000);
    if (!cleanContent) return;

    const outboxMatch = pendingOutbox.find(x => x.messageId === messageId);
    const isPendingOnly =
      Boolean(outboxMatch) && !rawMessages.some(m => m.messageId === messageId);
    const isLatest =
      (allFilteredMessages[allFilteredMessages.length - 1]?.messageId ||
        rawMessages[rawMessages.length - 1]?.messageId) === messageId;
    const updatedAtSec = Math.floor(Date.now() / 1000);
    editedMessagesOverlayRef.current.set(messageId, { content: cleanContent, updatedAtSec });

    const updatedList = rawMessages.map(m =>
      m.messageId === messageId
        ? { ...m, content: cleanContent, updatedAt: { seconds: updatedAtSec } }
        : m
    );
    setRawMessages(updatedList);
    if (outboxMatch) {
      const updatedOutboxItem = { ...outboxMatch, content: cleanContent };
      setPendingOutbox(prev =>
        prev.map(x => (x.messageId === messageId ? updatedOutboxItem : x))
      );
      void enqueueOutboxMessage(updatedOutboxItem).catch(() => {});
    }
    if (committedOptimisticMsgsRef.current.has(messageId)) {
      const entry = committedOptimisticMsgsRef.current.get(messageId)!;
      committedOptimisticMsgsRef.current.set(messageId, {
        ...entry,
        msg: { ...entry.msg, content: cleanContent, updatedAt: { seconds: updatedAtSec } },
      });
    }
    void saveOfflineSnapshot(
      `chat_messages_${myUid}_${chatId}`,
      sanitizeForSnapshot(updatedList.slice(-150))
    );

    if (isLatest) {
      const patchPreview = (prev: Record<string, Chat>): Record<string, Chat> =>
        prev[chatId]
          ? {
              ...prev,
              [chatId]: {
                ...prev[chatId],
                lastMessageText: cleanContent.slice(0, 500),
                lastMessageType: msg.type,
              },
            }
          : prev;
      setOwnedChatsMap(patchPreview);
      setPeerChatsMap(patchPreview);
      setMemberFetchedChatsMap(patchPreview);
      setPublicChatsMap(patchPreview);
    }

    if (chatId.startsWith('local_') || chatId.startsWith('chat_system_') || isPendingOnly) {
      return;
    }

    const relayEdit = () =>
      relayWriteBatch([
        {
          op: 'update',
          path: `chats/${chatId}/messages/${messageId}`,
          data: {
            content: cleanContent,
            senderId: myUid,
            updatedAt: '__SERVER_TIMESTAMP__',
          },
        },
        ...(isLatest
          ? [
              {
                op: 'update' as const,
                path: `chats/${chatId}`,
                data: {
                  lastMessageText: cleanContent.slice(0, 500),
                  lastMessageType: msg.type,
                  lastMessageSenderId: myUid,
                  updatedAt: '__SERVER_TIMESTAMP__',
                },
              },
            ]
          : []),
      ]);

    if (!hasCloudAuth || getBackendMode() === 'server_failover') {
      await relayEdit();
      return;
    }

    try {
      await Promise.race([
        updateDoc(doc(db, 'chats', chatId, 'messages', messageId), {
          content: cleanContent,
          updatedAt: serverTimestamp(),
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 8000)),
      ]);
      if (isLatest) {
        void updateDoc(doc(db, 'chats', chatId), {
          lastMessageText: cleanContent.slice(0, 500),
          lastMessageType: msg.type,
          lastMessageSenderId: myUid,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      }
      const relayed = await relayEdit().catch(() => false);
      if (!relayed && code.includes('permission-denied')) {
        editedMessagesOverlayRef.current.delete(messageId);
        setRawMessages(rawMessages);
        handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${messageId}`);
      }
    }
  };

  const deleteMessageForMe = async (msg: Message) => {
    if (!firebaseUser) return;
    const myUid = firebaseUser.uid;
    const chatId = msg.chatId || activeChat?.chatId;
    const nextMap = { ...deletedForMeMessageIds, [msg.messageId]: true };
    setDeletedForMeMessageIds(nextMap);
    writeUidScopedStorageJson('mender_deleted_msgs_for_me', myUid, nextMap);

    if (!chatId || chatId.startsWith('local_') || chatId.startsWith('chat_system_')) {
      return;
    }

    const nextList = Array.from(new Set([...(msg.deletedForUserIds || []), myUid]));
    if (!hasCloudAuth || getBackendMode() === 'server_failover') {
      void relayWriteBatch([
        {
          op: 'update',
          path: `chats/${chatId}/messages/${msg.messageId}`,
          data: {
            deletedForUserIds: nextList,
            updatedAt: '__SERVER_TIMESTAMP__',
          },
        },
      ]);
      return;
    }

    try {
      await Promise.race([
        updateDoc(doc(db, 'chats', chatId, 'messages', msg.messageId), {
          deletedForUserIds: nextList,
          updatedAt: serverTimestamp(),
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 8000)),
      ]);
    } catch (err) {
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      }
      void relayWriteBatch([
        {
          op: 'update',
          path: `chats/${chatId}/messages/${msg.messageId}`,
          data: {
            deletedForUserIds: nextList,
            updatedAt: '__SERVER_TIMESTAMP__',
          },
        },
      ]);
    }
  };

  const deleteMessageForEveryone = async (messageId: string) => {
    if (!activeChat || !firebaseUser) return;
    const myUid = firebaseUser.uid;
    const chatId = activeChat.chatId;
    const msg =
      messages.find(m => m.messageId === messageId) ||
      rawMessages.find(m => m.messageId === messageId);
    if (!msg) return;

    const wasOnlyPendingOutbox =
      !rawMessages.some(m => m.messageId === messageId) &&
      pendingOutbox.some(x => x.messageId === messageId);
    const isLatest =
      (allFilteredMessages[allFilteredMessages.length - 1]?.messageId ||
        rawMessages[rawMessages.length - 1]?.messageId) === messageId;
    const prevRawList = rawMessages;
    const filteredList = rawMessages.filter(m => m.messageId !== messageId);
    const remainingVisible = allFilteredMessages.filter(m => m.messageId !== messageId);
    const prevMsg = remainingVisible[remainingVisible.length - 1] || filteredList[filteredList.length - 1];

    deletedMessageIdsRef.current.add(messageId);
    editedMessagesOverlayRef.current.delete(messageId);
    try {
      localStorage.setItem(
        `mender_deleted_msg_ids_${myUid}`,
        JSON.stringify(Array.from(deletedMessageIdsRef.current).slice(-300))
      );
    } catch {
      // ignore storage errors
    }

    committedOptimisticMsgsRef.current.delete(messageId);
    setRawMessages(filteredList);
    setPendingOutbox(prev => prev.filter(x => x.messageId !== messageId));
    void removeOutboxMessage(messageId).catch(() => {});
    void saveOfflineSnapshot(
      `chat_messages_${myUid}_${chatId}`,
      sanitizeForSnapshot(filteredList.slice(-150))
    );

    if (isLatest) {
      const nextPreviewText = prevMsg
        ? (prevMsg.content || 'Медиасообщение').slice(0, 500)
        : 'История очищена';
      const nextPreviewType = prevMsg ? prevMsg.type : 'text';
      const patchPreview = (prev: Record<string, Chat>): Record<string, Chat> =>
        prev[chatId]
          ? {
              ...prev,
              [chatId]: {
                ...prev[chatId],
                lastMessageText: nextPreviewText,
                lastMessageType: nextPreviewType,
              },
            }
          : prev;
      setOwnedChatsMap(patchPreview);
      setPeerChatsMap(patchPreview);
      setMemberFetchedChatsMap(patchPreview);
      setPublicChatsMap(patchPreview);
    }

    if (chatId.startsWith('local_') || chatId.startsWith('chat_system_') || wasOnlyPendingOutbox) {
      return;
    }

    const myMember = activeChatMembers.find(m => m.userId === myUid);
    const effectiveRole = myMember?.role || activeChat.myRole;
    const isAdminActor =
      activeChat.ownerId === myUid ||
      effectiveRole === 'owner' ||
      effectiveRole === 'admin' ||
      effectiveRole === 'moderator';

    const relayDelete = () =>
      relayWriteBatch([
        {
          op: 'delete',
          path: `chats/${chatId}/messages/${messageId}`,
          data: {
            senderId: msg.senderId,
            isAdminActor,
          },
        },
        ...(isLatest
          ? [
              {
                op: 'update' as const,
                path: `chats/${chatId}`,
                data: {
                  lastMessageText: prevMsg
                    ? (prevMsg.content || 'Медиасообщение').slice(0, 500)
                    : 'История очищена',
                  lastMessageType: prevMsg ? prevMsg.type : 'text',
                  lastMessageSenderId: prevMsg?.senderId || myUid,
                  updatedAt: '__SERVER_TIMESTAMP__',
                },
              },
            ]
          : []),
      ]);

    if (!hasCloudAuth || getBackendMode() === 'server_failover') {
      await relayDelete();
      return;
    }

    try {
      await Promise.race([
        deleteDoc(doc(db, 'chats', chatId, 'messages', messageId)),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 8000)),
      ]);
      if (isLatest) {
        void updateDoc(doc(db, 'chats', chatId), {
          lastMessageText: prevMsg
            ? (prevMsg.content || 'Медиасообщение').slice(0, 500)
            : 'История очищена',
          lastMessageType: prevMsg ? prevMsg.type : 'text',
          lastMessageSenderId: myUid,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      if (code.includes('not-found')) {
        void relayDelete();
        return;
      }
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      }
      const relayed = await relayDelete().catch(() => false);
      if (!relayed && code.includes('permission-denied')) {
        deletedMessageIdsRef.current.delete(messageId);
        setRawMessages(prevRawList);
        handleFirestoreError(err, OperationType.DELETE, `chats/${chatId}/messages/${messageId}`);
      }
    }
  };

  const deleteMessage = async (messageId: string) => {
    await deleteMessageForEveryone(messageId);
  };

  const reactToMessage = async (msg: Message, emoji: string) => {
    if (!activeChat) return;
    const cleanEmoji = String(emoji || '').trim().slice(0, 16) || '❤️';
    const chatId = msg.chatId || activeChat.chatId;
    const targetChatObj =
      (activeChat.chatId === chatId ? activeChat : undefined) ||
      ownedChatsMap[chatId] ||
      peerChatsMap[chatId] ||
      memberFetchedChatsMap[chatId] ||
      publicChatsMap[chatId] ||
      activeChat;

    const myActorUid = firebaseUser?.uid || profile?.uid || '__local_user__';

    // Normalize existing structured reactions map (+ legacy reaction fallback)
    const normalizedMap = normalizeMessageReactionsMap(
      msg.reactions,
      msg.reactionEmoji || messageReactions[msg.messageId],
      messageLikesByMe[msg.messageId] !== undefined
        ? messageLikesByMe[msg.messageId]
          ? Math.max(1, msg.likesCount || 1)
          : 0
        : msg.likesCount,
      myActorUid
    );

    const existingListForEmoji = normalizedMap[cleanEmoji] || [];
    const hasMyEmojiReaction = existingListForEmoji.includes(myActorUid);

    if (!hasMyEmojiReaction) {
      const myDistinctReactionsCount = Object.values(normalizedMap).filter(list =>
        Array.isArray(list) && list.includes(myActorUid)
      ).length;
      const myReactionLimit = menderPlus?.reactionLimit ?? 1;
      if (myDistinctReactionsCount >= myReactionLimit) {
        throw new Error(
          menderPlus?.isActive
            ? `С Mender+ можно поставить до ${myReactionLimit} разных реакций на одно сообщение`
            : 'На бесплатном тарифе можно поставить только 1 реакцию на сообщение (с Mender+ — до 3)'
        );
      }
    }

    if (targetChatObj.type === 'group' || targetChatObj.type === 'channel') {
      const policy = resolveAvailableReactionsForChat(DEFAULT_QUICK_REACTIONS, targetChatObj);
      if (!policy.enabled) {
        if (!hasMyEmojiReaction) {
          throw new Error('В этом чате реакции отключены администратором');
        }
      } else if (!hasMyEmojiReaction) {
        if (policy.mode === 'selected' && !policy.emojis.includes(cleanEmoji)) {
          throw new Error('Эта реакция не разрешена в данном чате');
        }
        const distinctCount = Object.keys(normalizedMap).length;
        if (!normalizedMap[cleanEmoji] && distinctCount >= policy.maxPerMessage) {
          throw new Error(`Максимум ${policy.maxPerMessage} разных реакций на одно сообщение`);
        }
      }
    } else if (!hasMyEmojiReaction && !normalizedMap[cleanEmoji]) {
      if (Object.keys(normalizedMap).length >= MAX_CHAT_MAX_REACTIONS) {
        throw new Error(`Максимум ${MAX_CHAT_MAX_REACTIONS} разных реакций на одно сообщение`);
      }
    }

    const nextReactions: Record<string, string[]> = { ...normalizedMap };
    if (hasMyEmojiReaction) {
      const filtered = existingListForEmoji.filter(uid => uid !== myActorUid && uid !== '__legacy__');
      if (filtered.length > 0) {
        nextReactions[cleanEmoji] = filtered;
      } else {
        delete nextReactions[cleanEmoji];
      }
    } else {
      const merged = Array.from(
        new Set([...existingListForEmoji.filter(uid => uid !== '__legacy__'), myActorUid])
      ).slice(0, 200);
      nextReactions[cleanEmoji] = merged;
    }

    // Derive legacy compatibility fields (likesCount, reactionEmoji)
    const entries = Object.entries(nextReactions).filter(([, list]) => list.length > 0);
    const nextLikesCount = entries.reduce((acc, [, list]) => acc + list.length, 0);
    const myEmojis = entries
      .filter(([, list]) => list.includes(myActorUid))
      .map(([em]) => em);
    const sortedEntries = entries.slice().sort((a, b) => b[1].length - a[1].length);
    const nextPrimaryEmoji = sortedEntries[0]?.[0] || '';
    const nextLikedByMe = myEmojis.length > 0;
    const nextMyPrimaryEmoji = myEmojis[0] || nextPrimaryEmoji;

    const updatedLikesMap = { ...messageLikesByMe, [msg.messageId]: nextLikedByMe };
    const updatedReactionsMap = { ...messageReactions, [msg.messageId]: nextMyPrimaryEmoji };
    setMessageLikesByMe(updatedLikesMap);
    setMessageReactions(updatedReactionsMap);
    const updatedList = rawMessages.map(m =>
      m.messageId === msg.messageId
        ? {
            ...m,
            likesCount: nextLikesCount,
            reactionEmoji: nextPrimaryEmoji,
            reactions: nextReactions,
          }
        : m
    );
    setRawMessages(updatedList);

    if (committedOptimisticMsgsRef.current.has(msg.messageId)) {
      const entry = committedOptimisticMsgsRef.current.get(msg.messageId)!;
      committedOptimisticMsgsRef.current.set(msg.messageId, {
        ...entry,
        msg: {
          ...entry.msg,
          likesCount: nextLikesCount,
          reactionEmoji: nextPrimaryEmoji,
          reactions: nextReactions,
        },
      });
    }

    writeUidScopedStorageJson('mender_message_likes_me', firebaseUser?.uid, updatedLikesMap);
    writeUidScopedStorageJson('mender_message_reactions', firebaseUser?.uid, updatedReactionsMap);
    if (firebaseUser?.uid) {
      void saveOfflineSnapshot(
        `chat_messages_${firebaseUser.uid}_${chatId}`,
        sanitizeForSnapshot(updatedList.slice(-150))
      );
    }

    if (!firebaseUser || chatId.startsWith('local_') || chatId.startsWith('chat_system_')) return;

    const relayReact = () =>
      relayWriteBatch([
        {
          op: 'update',
          path: `chats/${chatId}/messages/${msg.messageId}`,
          data: {
            status: msg.status,
            likesCount: nextLikesCount,
            reactionEmoji: nextPrimaryEmoji,
            reactions: nextReactions,
            updatedAt: '__SERVER_TIMESTAMP__',
          },
        },
      ]);

    if (!hasCloudAuth || getBackendMode() === 'server_failover') {
      void relayReact();
      return;
    }

    try {
      await Promise.race([
        updateDoc(doc(db, 'chats', chatId, 'messages', msg.messageId), {
          status: msg.status,
          likesCount: nextLikesCount,
          reactionEmoji: nextPrimaryEmoji,
          reactions: nextReactions,
          updatedAt: serverTimestamp(),
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 8000)),
      ]);
    } catch (err) {
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      }
      void relayReact();
    }
  };

  const likeMessage = async (msg: Message) => {
    await reactToMessage(msg, '❤️');
  };

  const forwardMessageToTarget = async (msg: Message, target: Chat | UserPublic) => {
    if (!firebaseUser || !profile) return;
    const myUid = firebaseUser.uid;

    let targetChatId: string;
    let targetChatObj: Chat | undefined;

    if ('chatId' in target) {
      targetChatId = target.chatId;
      targetChatObj = target;
    } else {
      targetChatId = await startDirectChatWithUser(target);
      targetChatObj = chats.find(c => c.chatId === targetChatId) || {
        chatId: targetChatId,
        type: 'direct',
        visibility: 'private',
        name: target.displayName,
        description: '',
        avatarUrl: target.avatarUrl,
        ownerId: myUid,
        peerUserId: target.uid,
        membersCount: 2,
        lastMessageText: '',
        lastMessageType: 'text',
        lastMessageSenderId: myUid,
      };
    }

    const messageId = sanitizeId(`msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    const recipientId =
      targetChatObj.ownerId === myUid
        ? targetChatObj.peerUserId || myUid
        : targetChatObj.ownerId;
    const cleanContent = (msg.content || 'Пересланное сообщение').trim().slice(0, 4000);
    const forwardedPreview = `↪ ${cleanContent}`.slice(0, 500);

    if (!hasCloudAuth) {
      const nowSec = Math.floor(Date.now() / 1000);
      const localForwardedMsg: Message = {
        messageId,
        chatId: targetChatId,
        senderId: myUid,
        senderName: profile.displayName.slice(0, 80),
        senderAvatar: profile.avatarUrl.slice(0, 2000),
        recipientId: sanitizeId(recipientId),
        chatVisibility: targetChatObj.visibility || 'private',
        type: msg.type,
        content: cleanContent,
        mediaUrl: (msg.mediaUrl || '').slice(0, 800000),
        duration: Math.max(0, Math.min(3600, Math.round(msg.duration || 0))),
        status: 'sent',
        likesCount: 0,
        forwardedFromName: (msg.forwardedFromName || msg.senderName || 'Пользователь').slice(0, 80),
        createdAt: { seconds: nowSec },
        updatedAt: { seconds: nowSec },
      };

      const existingSnap = await loadOfflineSnapshot<Message[]>(
        `chat_messages_${myUid}_${targetChatId}`
      );
      const mergedMsgs = [...(existingSnap || []), localForwardedMsg].slice(-150);
      await saveOfflineSnapshot(
        `chat_messages_${myUid}_${targetChatId}`,
        sanitizeForSnapshot(mergedMsgs)
      );
      if (activeChatId === targetChatId) {
        setRawMessages(mergedMsgs);
      }
      setOwnedChatsMap(prev =>
        prev[targetChatId]
          ? {
              ...prev,
              [targetChatId]: {
                ...prev[targetChatId],
                lastMessageText: forwardedPreview,
                lastMessageType: msg.type,
                lastMessageSenderId: myUid,
                updatedAt: { seconds: nowSec },
              },
            }
          : prev
      );
      setActiveChatId(targetChatId);
      return;
    }

    try {
      const safeMyName =
        (profile.displayName || profile.username || 'Пользователь').trim().slice(0, 80) ||
        'Пользователь';
      const safeMyAvatar = (profile.avatarUrl || '').slice(0, 2000);
      const buildForwardBatch = (vis: VisibilityType) => {
        const batch = writeBatch(db);
        const msgRef = doc(db, 'chats', targetChatId, 'messages', messageId);
        const forwardedMsg: Record<string, any> = {
          messageId,
          chatId: targetChatId,
          senderId: myUid,
          senderName: safeMyName,
          senderAvatar: safeMyAvatar,
          recipientId: sanitizeId(recipientId || myUid),
          chatVisibility: vis,
          type: msg.type,
          content: cleanContent || 'Пересланное сообщение',
          mediaUrl: (msg.mediaUrl || '').slice(0, 800000),
          duration: Math.max(0, Math.min(3600, Math.round(msg.duration || 0))),
          status: 'sent',
          likesCount: 0,
          forwardedFromName: (msg.forwardedFromName || msg.senderName || 'Пользователь').slice(0, 80),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        batch.set(msgRef, forwardedMsg);
        batch.update(doc(db, 'chats', targetChatId), {
          lastMessageText: forwardedPreview,
          lastMessageType: msg.type,
          lastMessageSenderId: myUid,
          updatedAt: serverTimestamp(),
        });
        return batch;
      };

      try {
        await buildForwardBatch(targetChatObj.visibility || 'private').commit();
      } catch (fwdErr: any) {
        const fwdCode = String(fwdErr?.code || '').toLowerCase();
        if (fwdCode.includes('not-found') || fwdCode.includes('permission-denied')) {
          const chatSnap = await getDoc(doc(db, 'chats', targetChatId)).catch(() => null);
          if (chatSnap?.exists()) {
            const serverChat = chatSnap.data() as Chat;
            if (serverChat.type !== 'channel' && serverChat.visibility === 'public') {
              await joinPublicChat(serverChat).catch(() => {});
            }
            await buildForwardBatch(serverChat.visibility || 'private').commit();
          } else {
            throw fwdErr;
          }
        } else {
          throw fwdErr;
        }
      }
      setActiveChatId(targetChatId);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `chats/${targetChatId}/messages/${messageId}`);
    }
  };

  const openUserProfile = async (userOrUid: UserPublic | string) => {
    let targetUser: UserPublic | null = null;
    if (typeof userOrUid === 'string') {
      const uid = userOrUid.trim();
      if (!uid) return;
      const inDir = usersDirectory.find(u => u.uid === uid);
      if (inDir) {
        targetUser = inDir;
      } else if (profile && profile.uid === uid) {
        targetUser = profile;
      } else if (hasCloudAuth) {
        try {
          const snap = await getDoc(doc(db, 'users', uid));
          if (snap.exists()) {
            targetUser = snap.data() as UserPublic;
          }
        } catch {
          // ignore
        }
      }
    } else {
      targetUser = userOrUid;
    }

    if (!targetUser) return;
    setViewedUserProfile(targetUser);
    setViewedUserFolders([]);

    if (!hasCloudAuth) {
      if (firebaseUser && targetUser.uid === firebaseUser.uid) {
        setViewedUserFolders(myProfileFolders);
      }
      return;
    }

    if (viewedUserFoldersUnsubRef.current) {
      viewedUserFoldersUnsubRef.current();
      viewedUserFoldersUnsubRef.current = null;
    }

    try {
      const qFolders = query(
        collection(db, 'users', targetUser.uid, 'profile_folders'),
        where('userId', '==', targetUser.uid)
      );
      viewedUserFoldersUnsubRef.current = onSnapshot(
        qFolders,
        snap => {
          const list = snap.docs
            .map(d => d.data() as ProfileFolder)
            .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
          setViewedUserFolders(list);
        },
        () => {}
      );
    } catch {
      // ignore
    }
  };

  const closeUserProfile = () => {
    if (viewedUserFoldersUnsubRef.current) {
      viewedUserFoldersUnsubRef.current();
      viewedUserFoldersUnsubRef.current = null;
    }
    setViewedUserProfile(null);
    setViewedUserFolders([]);
  };

  const createProfileFolder = async (name: string): Promise<string> => {
    if (!firebaseUser) throw new Error('Необходима авторизация');
    const cleanName = name.trim().slice(0, 60);
    if (!cleanName) throw new Error('Введите название папки');
    const uid = firebaseUser.uid;
    const folderId = sanitizeId(`fld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    const nowSec = Math.floor(Date.now() / 1000);
    const optimisticFolder: ProfileFolder = {
      folderId,
      userId: uid,
      name: cleanName,
      postIds: [],
      createdAt: { seconds: nowSec },
      updatedAt: { seconds: nowSec },
    };

    const nextList = [...myProfileFoldersRef.current, optimisticFolder];
    myProfileFoldersRef.current = nextList;
    setMyProfileFolders(nextList);

    if (!hasCloudAuth) {
      return folderId;
    }

    try {
      await setDoc(doc(db, 'users', uid, 'profile_folders', folderId), {
        folderId,
        userId: uid,
        name: cleanName,
        postIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return folderId;
    } catch (err) {
      const rolledBack = myProfileFoldersRef.current.filter(f => f.folderId !== folderId);
      myProfileFoldersRef.current = rolledBack;
      setMyProfileFolders(rolledBack);
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}/profile_folders/${folderId}`);
      throw err;
    }
  };

  const deleteProfileFolder = async (folderId: string) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const prevList = myProfileFoldersRef.current;
    const nextList = prevList.filter(f => f.folderId !== folderId);
    myProfileFoldersRef.current = nextList;
    setMyProfileFolders(nextList);
    if (!hasCloudAuth) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'profile_folders', folderId));
    } catch (err) {
      myProfileFoldersRef.current = prevList;
      setMyProfileFolders(prevList);
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/profile_folders/${folderId}`);
    }
  };

  const togglePostInFolder = async (folderId: string, postId: string) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const prevList = myProfileFoldersRef.current;
    const folder = prevList.find(f => f.folderId === folderId);
    if (!folder) return;

    const currentIds = Array.isArray(folder.postIds) ? folder.postIds : [];
    const exists = currentIds.includes(postId);
    const nextIds = exists ? currentIds.filter(id => id !== postId) : [...currentIds, postId];

    const nextList = prevList.map(f =>
      f.folderId === folderId
        ? { ...f, postIds: nextIds, updatedAt: { seconds: Math.floor(Date.now() / 1000) } }
        : f
    );
    myProfileFoldersRef.current = nextList;
    setMyProfileFolders(nextList);
    if (!hasCloudAuth) return;

    try {
      await updateDoc(doc(db, 'users', uid, 'profile_folders', folderId), {
        folderId: folder.folderId,
        userId: uid,
        name: folder.name,
        postIds: nextIds,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      myProfileFoldersRef.current = prevList;
      setMyProfileFolders(prevList);
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/profile_folders/${folderId}`);
    }
  };

  const createChatFolder = async (params: {
    name: string;
    icon?: string;
    chatIds?: string[];
    includeTypes?: ChatType[];
  }): Promise<string> => {
    if (!firebaseUser) throw new Error('Необходима авторизация');
    const cleanName = params.name.trim().slice(0, 40);
    if (!cleanName) throw new Error('Введите название папки');
    const uid = firebaseUser.uid;
    const folderId = sanitizeId(`cfld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    const cleanIcon = (params.icon || '📁').trim().slice(0, 40) || '📁';
    const cleanChatIds = Array.from(new Set(params.chatIds || [])).slice(0, 300);
    const allowedTypes = new Set<ChatType>(['direct', 'group', 'channel']);
    const cleanIncludeTypes = Array.from(
      new Set((params.includeTypes || []).filter((t): t is ChatType => allowedTypes.has(t)))
    ).slice(0, 5);
    const nowSec = Math.floor(Date.now() / 1000);

    const optimisticFolder: ChatFolder = {
      folderId,
      userId: uid,
      name: cleanName,
      icon: cleanIcon,
      chatIds: cleanChatIds,
      includeTypes: cleanIncludeTypes,
      createdAt: { seconds: nowSec },
      updatedAt: { seconds: nowSec },
    };
    setChatFolders(prev => [...prev, optimisticFolder]);

    if (!hasCloudAuth) {
      window.setTimeout(() => {
        void syncLocalStateWithServer({ pushPendingOnly: true });
      }, 150);
      return folderId;
    }

    try {
      await setDoc(doc(db, 'users', uid, 'chat_folders', folderId), {
        folderId,
        userId: uid,
        name: cleanName,
        icon: cleanIcon,
        chatIds: cleanChatIds,
        includeTypes: cleanIncludeTypes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return folderId;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}/chat_folders/${folderId}`);
      throw err;
    }
  };

  const updateChatFolder = async (
    folderId: string,
    patch: {
      name?: string;
      icon?: string;
      chatIds?: string[];
      includeTypes?: ChatType[];
    }
  ): Promise<void> => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const existing = chatFolders.find(f => f.folderId === folderId);
    if (!existing) return;

    const cleanName = (patch.name !== undefined ? patch.name : existing.name).trim().slice(0, 40);
    if (!cleanName) throw new Error('Введите название папки');
    const cleanIcon = ((patch.icon !== undefined ? patch.icon : existing.icon) || '📁')
      .trim()
      .slice(0, 40) || '📁';
    const cleanChatIds = Array.from(
      new Set(patch.chatIds !== undefined ? patch.chatIds : existing.chatIds || [])
    ).slice(0, 300);
    const allowedTypes = new Set<ChatType>(['direct', 'group', 'channel']);
    const cleanIncludeTypes = Array.from(
      new Set(
        (patch.includeTypes !== undefined ? patch.includeTypes : existing.includeTypes || []).filter(
          (t): t is ChatType => allowedTypes.has(t)
        )
      )
    ).slice(0, 5);
    const nowSec = Math.floor(Date.now() / 1000);

    setChatFolders(prev =>
      prev.map(f =>
        f.folderId === folderId
          ? {
              ...f,
              name: cleanName,
              icon: cleanIcon,
              chatIds: cleanChatIds,
              includeTypes: cleanIncludeTypes,
              updatedAt: { seconds: nowSec },
            }
          : f
      )
    );

    if (!hasCloudAuth) return;

    try {
      await updateDoc(doc(db, 'users', uid, 'chat_folders', folderId), {
        name: cleanName,
        icon: cleanIcon,
        chatIds: cleanChatIds,
        includeTypes: cleanIncludeTypes,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/chat_folders/${folderId}`);
      throw err;
    }
  };

  const deleteChatFolder = async (folderId: string): Promise<void> => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    setChatFolders(prev => prev.filter(f => f.folderId !== folderId));
    if (!hasCloudAuth) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'chat_folders', folderId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/chat_folders/${folderId}`);
    }
  };

  const toggleChatInFolder = async (folderId: string, chatId: string): Promise<void> => {
    const folder = chatFolders.find(f => f.folderId === folderId);
    if (!folder) return;
    const currentIds = Array.isArray(folder.chatIds) ? folder.chatIds : [];
    const exists = currentIds.includes(chatId);
    const nextIds = exists ? currentIds.filter(id => id !== chatId) : [...currentIds, chatId];
    await updateChatFolder(folderId, { chatIds: nextIds });
  };

  const createPost = async (params: {
    content: string;
    visibility?: VisibilityType;
    mediaFile?: File | null;
    mediaFiles?: File[];
    preUploadedMedia?: PostMediaItem[];
    mediaLayout?: 'carousel' | 'grid';
    folderId?: string | null;
    repostOf?: Post | null;
  }) => {
    if (!firebaseUser || !profile) return;
    const myUid = firebaseUser.uid;
    const postId = sanitizeId(`post_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

    const filesToUpload: File[] =
      params.mediaFiles && params.mediaFiles.length > 0
        ? params.mediaFiles.slice(0, 9)
        : params.mediaFile
        ? [params.mediaFile]
        : [];

    const preUploaded: PostMediaItem[] = (params.preUploadedMedia || [])
      .filter(m => Boolean(m?.url))
      .slice(0, 9);

    const maxCharsPerFile =
      filesToUpload.length + preUploaded.length > 1
        ? Math.floor(680000 / Math.max(1, filesToUpload.length + preUploaded.length))
        : 380000;

    const hasVideoFile = filesToUpload.some(
      file =>
        file.type.startsWith('video/') ||
        /\.(mp4|webm|mov|mkv|m4v|ogg)$/i.test(file.name)
    );

    const queuePostForLater = async (reasonMsg: string) => {
      const primaryVideo =
        filesToUpload.find(
          file =>
            file.type.startsWith('video/') ||
            /\.(mp4|webm|mov|mkv|m4v|ogg)$/i.test(file.name)
        ) || filesToUpload[0];
      if (!primaryVideo) return;
      await enqueueVideoUpload({
        id: `vq_post_${postId}`,
        uid: myUid,
        kind: 'post',
        title: params.content.trim().slice(0, 60) || 'Публикация с видео',
        fileBlob: primaryVideo,
        fileName: primaryVideo.name,
        mimeType: primaryVideo.type || 'video/mp4',
        lastError: reasonMsg,
        metadata: {
          postId,
          content: params.content.trim().slice(0, 3000),
          visibility: params.visibility || 'public',
          mediaLayout: params.mediaLayout || 'carousel',
          folderId: params.folderId || null,
          preUploadedMedia: preUploaded,
          extraFiles: filesToUpload
            .filter(f => f !== primaryVideo)
            .map(f => ({ blob: f, name: f.name, type: f.type })),
        },
      });
      throw new Error(reasonMsg);
    };

    if (hasVideoFile && !(await isNetworkOnlineNow())) {
      await queuePostForLater(
        'Нет интернета. Публикация с видео сохранена в очередь и отправится после восстановления сети.'
      );
      return;
    }

    let uploadedFileItems: PostMediaItem[] = [];
    try {
      uploadedFileItems = await Promise.all(
        filesToUpload.map(async (file, idx): Promise<PostMediaItem> => {
          const isVid =
            file.type.startsWith('video/') ||
            /\.(mp4|webm|mov|mkv|m4v|ogg)$/i.test(file.name);
          const url = isVid
            ? await uploadPostVideoWithProgress(file, myUid, `${postId}_${idx}`)
            : await uploadMediaFile(
                file,
                myUid,
                'posts',
                file.name,
                maxCharsPerFile
              );
          if (isVid && (!url || isIdbUrl(url) || !isCloudHttpUrl(url))) {
            throw new StorageUploadError(
              'Не удалось получить облачную ссылку Firebase Storage для видео.',
              'unknown',
              true,
              'no_cloud_url'
            );
          }
          const type: 'image' | 'video' = isVid ? 'video' : 'image';
          return { url: url.slice(0, 800000), type };
        })
      );
    } catch (err) {
      if (
        hasVideoFile &&
        err instanceof StorageUploadError &&
        (err.code === 'offline' || err.retryable)
      ) {
        await queuePostForLater(
          err.code === 'offline'
            ? 'Нет интернета. Публикация с видео сохранена в очередь и отправится автоматически при появлении сети.'
            : `${err.message} Публикация сохранена в очередь для повторной отправки.`
        );
        return;
      }
      throw err;
    }

    const uploadedItems: PostMediaItem[] = [...uploadedFileItems, ...preUploaded].slice(0, 9);

    const primaryUrl =
      uploadedItems.length === 1 ? uploadedItems[0].url : '';
    const primaryType: 'none' | 'image' | 'video' =
      uploadedItems[0]?.type || 'none';
    const layout: 'carousel' | 'grid' = params.mediaLayout || 'carousel';

    const cleanContent = params.content.trim().slice(0, 3000);
    const repostSource = params.repostOf || null;
    if (!cleanContent && uploadedItems.length === 0 && !repostSource) return;

    const repostRootId = repostSource?.repostOfPostId || repostSource?.postId;
    const newPostObj: Post = {
      postId,
      authorId: myUid,
      authorName: profile.displayName.slice(0, 80),
      authorUsername: profile.username.slice(0, 40),
      authorAvatar: profile.avatarUrl.slice(0, 2000),
      visibility: params.visibility || 'public',
      content: cleanContent,
      mediaUrl: primaryUrl.slice(0, 800000),
      mediaType: primaryType,
      mediaItems: uploadedItems.length === 1 ? [] : uploadedItems,
      mediaLayout: layout,
      likesCount: 0,
      commentsCount: 0,
      repostsCount: 0,
      ...(repostSource && repostRootId
        ? {
            repostOfPostId: sanitizeId(repostRootId),
            repostAuthorName: (repostSource.repostAuthorName || repostSource.authorName || 'Пользователь').slice(0, 80),
            repostAuthorUsername: (repostSource.repostAuthorUsername || repostSource.authorUsername || 'user').slice(0, 40),
            repostAuthorAvatar: (repostSource.repostAuthorAvatar || repostSource.authorAvatar || '').slice(0, 2000),
            repostContent: (repostSource.repostContent ?? repostSource.content ?? '').slice(0, 3000),
            repostMediaUrl: (
              repostSource.repostMediaUrl ||
              repostSource.mediaUrl ||
              repostSource.mediaItems?.[0]?.url ||
              ''
            ).slice(0, 900000),
            repostMediaType:
              repostSource.repostMediaType ||
              (repostSource.mediaType && repostSource.mediaType !== 'none'
                ? repostSource.mediaType
                : repostSource.mediaItems?.[0]?.type || 'none'),
          }
        : {}),
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
      updatedAt: { seconds: Math.floor(Date.now() / 1000) },
    };

    // Immediately prepend to feed state so feed updates with zero delay
    setPosts(prev => {
      const updatedPrev = repostSource
        ? prev.map(p =>
            p.postId === repostSource.postId || (repostRootId && p.postId === repostRootId)
              ? { ...p, repostsCount: (p.repostsCount || 0) + 1 }
              : p
          )
        : prev;
      return [newPostObj, ...updatedPrev.filter(p => p.postId !== postId)];
    });

    // Immediately assign post into chosen profile folder in both local & cloud modes
    let targetFolderForCloud: ProfileFolder | null = null;
    let nextFolderPostIds: string[] = [];
    if (params.folderId) {
      const targetFolder = myProfileFoldersRef.current.find(f => f.folderId === params.folderId);
      if (targetFolder) {
        nextFolderPostIds = Array.from(new Set([...(targetFolder.postIds || []), postId]));
        targetFolderForCloud = targetFolder;
        const nextFolders = myProfileFoldersRef.current.map(f =>
          f.folderId === targetFolder.folderId
            ? { ...f, postIds: nextFolderPostIds, updatedAt: { seconds: Math.floor(Date.now() / 1000) } }
            : f
        );
        myProfileFoldersRef.current = nextFolders;
        setMyProfileFolders(nextFolders);
      }
    }

    if (!hasCloudAuth) return;

    try {
      const batch = writeBatch(db);
      const { createdAt: _c, updatedAt: _u, ...restFields } = newPostObj;
      batch.set(doc(db, 'posts', postId), {
        ...restFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (repostSource && repostSource.visibility === 'public') {
        const targetPost = posts.find(p => p.postId === repostSource.postId) || repostSource;
        batch.update(doc(db, 'posts', repostSource.postId), {
          repostsCount: (targetPost.repostsCount || 0) + 1,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      if (targetFolderForCloud) {
        await updateDoc(doc(db, 'users', myUid, 'profile_folders', targetFolderForCloud.folderId), {
          folderId: targetFolderForCloud.folderId,
          userId: myUid,
          name: targetFolderForCloud.name,
          postIds: nextFolderPostIds,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `posts/${postId}`);
    }
  };

  // Register background upload queue processor for offline News posts with video
  useEffect(() => {
    if (!hasCloudAuth || !firebaseUser?.uid || !profile) return;
    const myUid = firebaseUser.uid;

    registerVideoUploadProcessor('post', async (item, helpers) => {
      const m = item.metadata as {
        postId: string;
        content: string;
        visibility: VisibilityType;
        mediaLayout: 'carousel' | 'grid';
        folderId?: string | null;
        preUploadedMedia?: PostMediaItem[];
        extraFiles?: Array<{ blob: Blob; name: string; type: string }>;
      };
      const postId = sanitizeId(m.postId || item.id);
      const primaryFile = new File([item.fileBlob], item.fileName, {
        type: item.mimeType || 'video/mp4',
      });
      const primaryCloudUrl = await uploadPostVideoWithProgress(
        primaryFile,
        myUid,
        `${postId}_0`,
        pct => void helpers.setProgress(pct)
      );
      if (!isCloudHttpUrl(primaryCloudUrl)) {
        throw new StorageUploadError(
          'Firebase Storage не вернул облачный URL для видео поста.',
          'unknown',
          true,
          'no_cloud_url'
        );
      }

      const uploadedItems: PostMediaItem[] = [{ url: primaryCloudUrl, type: 'video' }];
      if (Array.isArray(m.extraFiles)) {
        for (let idx = 0; idx < m.extraFiles.length; idx++) {
          const ef = m.extraFiles[idx];
          const isVid =
            ef.type?.startsWith('video/') ||
            /\.(mp4|webm|mov|mkv|m4v|ogg)$/i.test(ef.name || '');
          const f = new File([ef.blob], ef.name || `media_${idx}`, { type: ef.type || undefined });
          const url = isVid
            ? await uploadPostVideoWithProgress(f, myUid, `${postId}_${idx + 1}`)
            : await uploadMediaFile(f, myUid, 'posts', f.name, 380000);
          uploadedItems.push({ url: url.slice(0, 800000), type: isVid ? 'video' : 'image' });
        }
      }
      if (Array.isArray(m.preUploadedMedia)) {
        uploadedItems.push(...m.preUploadedMedia.filter(p => p?.url && !isIdbUrl(p.url)));
      }
      const finalItems = uploadedItems.slice(0, 9);
      const primaryUrl = finalItems.length === 1 ? finalItems[0].url : '';
      const primaryType: 'none' | 'image' | 'video' = finalItems[0]?.type || 'none';

      await setDoc(doc(db, 'posts', postId), {
        postId,
        authorId: myUid,
        authorName: profile.displayName.slice(0, 80),
        authorUsername: profile.username.slice(0, 40),
        authorAvatar: profile.avatarUrl.slice(0, 2000),
        visibility: m.visibility || 'public',
        content: (m.content || '').slice(0, 3000),
        mediaUrl: primaryUrl.slice(0, 800000),
        mediaType: primaryType,
        mediaItems: finalItems.length === 1 ? [] : finalItems,
        mediaLayout: m.mediaLayout || 'carousel',
        likesCount: 0,
        commentsCount: 0,
        repostsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { remoteUrl: primaryCloudUrl };
    });

    void flushVideoUploadQueue(myUid);
  }, [hasCloudAuth, firebaseUser?.uid, profile]);

  // Non-destructive legacy idb:// post migration when authenticated & online
  useEffect(() => {
    if (!hasCloudAuth || !firebaseUser?.uid || !posts.length) return;
    const hasLegacy = posts.some(
      p =>
        p.authorId === firebaseUser.uid &&
        (isIdbUrl(p.mediaUrl) || (Array.isArray(p.mediaItems) && p.mediaItems.some(i => isIdbUrl(i.url))))
    );
    if (!hasLegacy) return;
    void migrateLegacyPosts(
      firebaseUser.uid,
      posts.map(p => ({
        postId: p.postId,
        authorId: p.authorId,
        mediaUrl: p.mediaUrl,
        mediaType: p.mediaType,
        mediaItems: p.mediaItems,
      }))
    );
  }, [hasCloudAuth, firebaseUser?.uid, posts]);

  const editPost = async (postId: string, newContent: string) => {
    if (!firebaseUser) return;
    const post = posts.find(p => p.postId === postId);
    // Редактировать можно только свои посты
    if (!post || post.authorId !== firebaseUser.uid) return;
    const hasMedia =
      (post.mediaType !== 'none' && Boolean(post.mediaUrl)) ||
      (Array.isArray(post.mediaItems) && post.mediaItems.length > 0);
    const cleanContent = newContent.trim().slice(0, 3000);
    if (!cleanContent && !hasMedia) return;

    setPosts(prev =>
      prev.map(p => (p.postId === postId ? { ...p, content: cleanContent } : p))
    );
    if (!hasCloudAuth) return;

    try {
      await updateDoc(doc(db, 'posts', postId), {
        content: cleanContent,
        visibility: post.visibility,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `posts/${postId}`);
    }
  };

  const deletePost = async (postId: string) => {
    if (!firebaseUser) return;
    const post = posts.find(p => p.postId === postId);
    // Удалять можно только свои посты
    if (post && post.authorId !== firebaseUser.uid) return;
    setPosts(prev => prev.filter(p => p.postId !== postId));

    const uid = firebaseUser.uid;
    const affectedFolders = myProfileFoldersRef.current.filter(
      f => Array.isArray(f.postIds) && f.postIds.includes(postId)
    );
    if (affectedFolders.length > 0) {
      const cleanedFolders = myProfileFoldersRef.current.map(f =>
        Array.isArray(f.postIds) && f.postIds.includes(postId)
          ? { ...f, postIds: f.postIds.filter(id => id !== postId) }
          : f
      );
      myProfileFoldersRef.current = cleanedFolders;
      setMyProfileFolders(cleanedFolders);
    }

    if (!hasCloudAuth) return;
    try {
      await deleteDoc(doc(db, 'posts', postId));
      await Promise.all(
        affectedFolders.map(folder =>
          updateDoc(doc(db, 'users', uid, 'profile_folders', folder.folderId), {
            folderId: folder.folderId,
            userId: uid,
            name: folder.name,
            postIds: (folder.postIds || []).filter(id => id !== postId),
            updatedAt: serverTimestamp(),
          }).catch(() => undefined)
        )
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `posts/${postId}`);
    }
  };

  const toggleLikePost = async (post: Post) => {
    if (!firebaseUser) return;
    const myUid = firebaseUser.uid;
    const likeRef = doc(db, 'posts', post.postId, 'likes', myUid);
    const userLikeIndexRef = doc(db, 'users', myUid, 'liked_posts', post.postId);
    const postRef = doc(db, 'posts', post.postId);
    const isLiked = Boolean(postLikesByMe[post.postId]);
    const nextLikesCount = isLiked
      ? Math.max(0, (post.likesCount || 1) - 1)
      : (post.likesCount || 0) + 1;

    setPostLikesByMe(prev => ({ ...prev, [post.postId]: !isLiked }));
    setPosts(prev =>
      prev.map(p => (p.postId === post.postId ? { ...p, likesCount: nextLikesCount } : p))
    );

    if (!hasCloudAuth) return;

    try {
      const batch = writeBatch(db);
      if (isLiked) {
        batch.delete(likeRef);
        batch.delete(userLikeIndexRef);
        batch.update(postRef, {
          likesCount: nextLikesCount,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(likeRef, {
          postId: post.postId,
          userId: myUid,
          createdAt: serverTimestamp(),
        });
        batch.set(userLikeIndexRef, {
          postId: post.postId,
          userId: myUid,
          createdAt: serverTimestamp(),
        });
        batch.update(postRef, {
          likesCount: nextLikesCount,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `posts/${post.postId}/likes/${myUid}`);
    }
  };

  const loadCommentsForPost = useCallback(
    (postId: string, postVisibility: VisibilityType) => {
      if (!firebaseUser || !hasCloudAuth) return;
      if (commentUnsubsRef.current[postId]) return;
      const q = query(
        collection(db, 'posts', postId, 'comments'),
        where('postId', '==', postId),
        where('postVisibility', '==', postVisibility)
      );
      const unsub = onSnapshot(
        q,
        { includeMetadataChanges: true },
        snap => {
          const list = snap.docs
            .map(d => d.data() as PostComment)
            .sort(
              (a, b) =>
                extractTimestampMs(a.createdAt, a.commentId) -
                extractTimestampMs(b.createdAt, b.commentId)
            );
          setPostComments(prev => ({ ...prev, [postId]: list }));
        },
        err => {
          if (!auth.currentUser || isRecoverableFirestoreWatchError(err)) {
            if (commentUnsubsRef.current[postId]) {
              try {
                commentUnsubsRef.current[postId]();
              } catch {
                // ignore
              }
              delete commentUnsubsRef.current[postId];
            }
            return;
          }
          handleFirestoreError(err, OperationType.LIST, `posts/${postId}/comments`);
        }
      );
      commentUnsubsRef.current[postId] = unsub;
    },
    [firebaseUser, hasCloudAuth]
  );

  const addCommentToPost = async (
    post: Post,
    content: string,
    options?: {
      parentCommentId?: string;
      replyToAuthorName?: string;
      mediaUrl?: string;
      mediaType?: CommentMediaType;
      mediaFile?: File | null;
    }
  ) => {
    if (!firebaseUser || !profile) return;
    const cleanText = content.trim().slice(0, 1000);
    let resolvedMediaUrl = (options?.mediaUrl || '').trim();
    let resolvedMediaType: CommentMediaType = options?.mediaType || 'none';

    if (options?.mediaFile) {
      resolvedMediaUrl = await uploadMediaFile(
        options.mediaFile,
        firebaseUser.uid,
        'posts',
        options.mediaFile.name || 'comment.gif',
        680000
      );
      if (resolvedMediaType === 'none') {
        resolvedMediaType =
          options.mediaFile.type === 'image/gif' || /\.gif$/i.test(options.mediaFile.name)
            ? 'gif'
            : 'image';
      }
    }

    if (!cleanText && !resolvedMediaUrl) return;

    const myUid = firebaseUser.uid;
    const commentId = sanitizeId(`com_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    const newComment: PostComment = {
      commentId,
      postId: post.postId,
      authorId: myUid,
      authorName: profile.displayName.slice(0, 80),
      authorAvatar: profile.avatarUrl.slice(0, 2000),
      postVisibility: post.visibility,
      content: cleanText,
      ...(resolvedMediaUrl
        ? {
            mediaUrl: resolvedMediaUrl.slice(0, 800000),
            mediaType: resolvedMediaType === 'none' ? 'sticker' : resolvedMediaType,
          }
        : {}),
      ...(options?.parentCommentId
        ? {
            parentCommentId: sanitizeId(options.parentCommentId),
            replyToAuthorName: (options.replyToAuthorName || '').slice(0, 80),
          }
        : {}),
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
    };

    setPostComments(prev => ({
      ...prev,
      [post.postId]: [...(prev[post.postId] || []).filter(c => c.commentId !== commentId), newComment],
    }));
    setPosts(prev =>
      prev.map(p =>
        p.postId === post.postId ? { ...p, commentsCount: (p.commentsCount || 0) + 1 } : p
      )
    );
    if (!hasCloudAuth) return;

    try {
      const batch = writeBatch(db);
      const { createdAt: _c, ...restComment } = newComment;
      batch.set(doc(db, 'posts', post.postId, 'comments', commentId), {
        ...restComment,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'posts', post.postId), {
        commentsCount: (post.commentsCount || 0) + 1,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `posts/${post.postId}/comments/${commentId}`);
    }
  };

  const editComment = async (post: Post, comment: PostComment, newContent: string) => {
    if (!firebaseUser) return;
    // Редактировать можно только свои комментарии
    if (comment.authorId !== firebaseUser.uid) return;
    const cleanContent = newContent.trim().slice(0, 1000);
    if (!cleanContent) return;

    setPostComments(prev => ({
      ...prev,
      [post.postId]: (prev[post.postId] || []).map(c =>
        c.commentId === comment.commentId ? { ...c, content: cleanContent } : c
      ),
    }));
    if (!hasCloudAuth) return;

    try {
      await updateDoc(doc(db, 'posts', post.postId, 'comments', comment.commentId), {
        content: cleanContent,
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `posts/${post.postId}/comments/${comment.commentId}`
      );
    }
  };

  const deleteComment = async (post: Post, comment: PostComment) => {
    if (!firebaseUser) return;
    // Удалять можно только свои комментарии
    if (comment.authorId !== firebaseUser.uid) return;

    setPostComments(prev => ({
      ...prev,
      [post.postId]: (prev[post.postId] || []).filter(c => c.commentId !== comment.commentId),
    }));
    setPosts(prev =>
      prev.map(p =>
        p.postId === post.postId
          ? { ...p, commentsCount: Math.max(0, (p.commentsCount || 1) - 1) }
          : p
      )
    );
    if (!hasCloudAuth) return;

    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'posts', post.postId, 'comments', comment.commentId));
      batch.update(doc(db, 'posts', post.postId), {
        commentsCount: Math.max(0, (post.commentsCount || 1) - 1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.DELETE,
        `posts/${post.postId}/comments/${comment.commentId}`
      );
    }
  };

  const toggleLikeComment = (commentId: string) => {
    const currentlyLiked = Boolean(commentLikesByMe[commentId]);
    const nextLiked = { ...commentLikesByMe, [commentId]: !currentlyLiked };
    const currentCount = commentLikesCount[commentId] || 0;
    const nextCount = {
      ...commentLikesCount,
      [commentId]: currentlyLiked ? Math.max(0, currentCount - 1) : currentCount + 1,
    };
    setCommentLikesByMe(nextLiked);
    setCommentLikesCount(nextCount);
    writeUidScopedStorageJson('mender_comment_likes_me', firebaseUser?.uid, nextLiked);
    writeUidScopedStorageJson('mender_comment_likes_count', firebaseUser?.uid, nextCount);
  };

  // WebRTC Calls
  const refreshAvailableCameras = useCallback(async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter(d => d.kind === 'videoinput');
      setAvailableCameras(videoInputs);
      const currentCamTrack = cameraStreamRef.current?.getVideoTracks()[0];
      const activeDeviceId = currentCamTrack?.getSettings?.().deviceId;
      if (activeDeviceId) {
        setSelectedCameraId(activeDeviceId);
      } else if (videoInputs[0]?.deviceId && !selectedCameraId) {
        setSelectedCameraId(videoInputs[0].deviceId);
      }
    } catch {
      // ignore enumeration errors
    }
  }, [selectedCameraId]);

  const refreshAvailableMics = useCallback(async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter(d => d.kind === 'audioinput');
      setAvailableMics(audioInputs);
      const currentAudioTrack =
        cameraStreamRef.current?.getAudioTracks()[0] ||
        localStreamRef.current?.getAudioTracks()[0];
      const activeDeviceId = currentAudioTrack?.getSettings?.().deviceId;
      if (activeDeviceId) {
        setSelectedMicId(activeDeviceId);
      } else if (audioInputs[0]?.deviceId && !selectedMicId) {
        setSelectedMicId(audioInputs[0].deviceId);
      }
    } catch {
      // ignore enumeration errors
    }
  }, [selectedMicId]);

  const cleanupCallResources = useCallback(() => {
    if (reconnectRetryTimerRef.current !== null) {
      window.clearTimeout(reconnectRetryTimerRef.current);
      reconnectRetryTimerRef.current = null;
    }
    reconnectAttemptCountRef.current = 0;
    callConnectedAtMsRef.current = 0;
    if (callUnsubRef.current) {
      callUnsubRef.current();
      callUnsubRef.current = null;
    }
    if (candidatesUnsubRef.current) {
      candidatesUnsubRef.current();
      candidatesUnsubRef.current = null;
    }
    if (groupCallUnsubsRef.current.length > 0) {
      groupCallUnsubsRef.current.forEach(u => u());
      groupCallUnsubsRef.current = [];
    }
    pendingCandidatesRef.current = [];
    iceRestartAttemptedRef.current = false;
    setCallConnectionState('idle');
    setIsCallMinimized(false);
    if (peerConnectionRef.current) {
      try {
        peerConnectionRef.current.close();
      } catch {
        // ignore
      }
      peerConnectionRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach(t => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach(t => t.stop());
      cameraStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setLocalCameraStream(null);
    setLocalScreenStream(null);
    setRemoteStream(null);
    setActiveCall(null);
    activeCallRef.current = null;
    setGroupCallParticipants([]);
    setIsAudioMuted(false);
    isAudioMutedRef.current = false;
    setIsVideoMuted(false);
    isVideoMutedRef.current = false;
    setIsScreenSharing(false);
    isScreenSharingRef.current = false;
    setCallMicError(null);
    void syncBackgroundCallPlatforms(null);
  }, []);

  const acquireMediaStreamSafe = async (
    wantVideo: boolean,
    facingMode: 'user' | 'environment' = 'user',
    deviceId?: string
  ): Promise<MediaStream> => {
    let lastMicError: any = null;
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      const videoConstraints: MediaTrackConstraints | boolean = wantVideo
        ? deviceId
          ? {
              deviceId: { exact: deviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            }
          : {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            }
        : false;

      const audioConstraints: MediaTrackConstraints = selectedMicId
        ? {
            deviceId: { exact: selectedMicId },
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }
        : {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          };

      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: videoConstraints,
        });
        setCallMicError(null);
        await refreshAvailableCameras();
        await refreshAvailableMics();
        return media;
      } catch (err) {
        lastMicError = err;
        // Retry without exact selectedMicId / exact camera deviceId (handles unplugged headsets or OverconstrainedError)
        try {
          const genericVideo: MediaTrackConstraints | boolean = wantVideo
            ? {
                facingMode: { ideal: facingMode },
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30 },
              }
            : false;
          const media = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: genericVideo,
          });
          setCallMicError(null);
          await refreshAvailableCameras();
          await refreshAvailableMics();
          return media;
        } catch (err2) {
          lastMicError = err2;
          // Final hardware retry: plain audio-only without video or constraints
          try {
            const audioOnly = await navigator.mediaDevices.getUserMedia({
              audio: true,
              video: false,
            });
            setCallMicError(null);
            await refreshAvailableMics();
            return audioOnly;
          } catch (err3) {
            lastMicError = err3;
          }
        }
      }
    }

    const errName = String(lastMicError?.name || '');
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
      setCallMicError('Нет доступа к микрофону — собеседник вас не слышит. Разрешите микрофон в браузере и нажмите «Повторить».');
    } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
      setCallMicError('Микрофон не найден — вы слышите собеседника, но он вас не слышит.');
    } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
      setCallMicError('Микрофон занят другим приложением — закройте его и нажмите «Повторить».');
    } else {
      setCallMicError('Микрофон недоступен — проверьте разрешения и нажмите «Повторить».');
    }

    // Fallback synthetic MediaStream when microphone/camera permission is denied in browser/iframe
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const dest = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0; // silent audio track
      osc.connect(gain);
      gain.connect(dest);
      osc.start();
      return dest.stream;
    } catch {
      return new MediaStream();
    }
  };

  const flushPendingIceCandidates = async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription || pendingCandidatesRef.current.length === 0) return;
    const queued = [...pendingCandidatesRef.current];
    pendingCandidatesRef.current = [];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // ignore invalid or duplicate candidate
      }
    }
  };

  const syncRemoteStreamFromPc = useCallback((pc: RTCPeerConnection, fallbackStream?: MediaStream) => {
    const receiverTracks = pc
      .getReceivers()
      .map(r => r.track)
      .filter((t): t is MediaStreamTrack => Boolean(t && t.readyState === 'live'));

    if (fallbackStream) {
      fallbackStream.getTracks().forEach(t => {
        if (t.readyState === 'live' && !receiverTracks.some(rt => rt.id === t.id)) {
          receiverTracks.push(t);
        }
      });
    }

    setRemoteStream(new MediaStream(receiverTracks));
  }, []);

  const attachPeerTrackListeners = useCallback(
    (pc: RTCPeerConnection, inboundStream: MediaStream) => {
      pc.ontrack = event => {
        if (event.streams && event.streams[0]) {
          event.streams[0].getTracks().forEach(track => {
            inboundStream.addTrack(track);
            track.onunmute = () => syncRemoteStreamFromPc(pc, inboundStream);
            track.onmute = () => syncRemoteStreamFromPc(pc, inboundStream);
            track.onended = () => syncRemoteStreamFromPc(pc, inboundStream);
          });
        } else if (event.track) {
          inboundStream.addTrack(event.track);
          event.track.onunmute = () => syncRemoteStreamFromPc(pc, inboundStream);
          event.track.onmute = () => syncRemoteStreamFromPc(pc, inboundStream);
          event.track.onended = () => syncRemoteStreamFromPc(pc, inboundStream);
        }
        syncRemoteStreamFromPc(pc, inboundStream);
      };
    },
    [syncRemoteStreamFromPc]
  );

  // Attach or replace outgoing video track (camera or screen) on the RTCPeerConnection
  const setOutgoingVideoTrack = async (
    pc: RTCPeerConnection,
    newVideoTrack: MediaStreamTrack | null,
    streamForAddTrack?: MediaStream
  ): Promise<boolean> => {
    let needsRenegotiation = false;
    const videoTransceiver = pc
      .getTransceivers()
      .find(
        t =>
          t.receiver.track?.kind === 'video' ||
          t.sender.track?.kind === 'video'
      );
    const existingVideoSender =
      pc.getSenders().find(s => s.track?.kind === 'video') || videoTransceiver?.sender;

    if (existingVideoSender) {
      await existingVideoSender.replaceTrack(newVideoTrack);
      if (videoTransceiver && newVideoTrack && videoTransceiver.direction !== 'sendrecv') {
        videoTransceiver.direction = 'sendrecv';
        needsRenegotiation = true;
      }
    } else if (newVideoTrack) {
      const targetStream = streamForAddTrack || localStreamRef.current || new MediaStream([newVideoTrack]);
      pc.addTrack(newVideoTrack, targetStream);
      needsRenegotiation = true;
    }

    return needsRenegotiation;
  };

  // Attach or replace outgoing audio track on the RTCPeerConnection
  const setOutgoingAudioTrack = async (
    pc: RTCPeerConnection,
    newAudioTrack: MediaStreamTrack | null,
    streamForAddTrack?: MediaStream
  ): Promise<boolean> => {
    let needsRenegotiation = false;
    const audioTransceiver = pc
      .getTransceivers()
      .find(
        t =>
          t.receiver.track?.kind === 'audio' ||
          t.sender.track?.kind === 'audio'
      );
    const existingAudioSender =
      pc.getSenders().find(s => s.track?.kind === 'audio') || audioTransceiver?.sender;

    if (existingAudioSender) {
      try {
        await existingAudioSender.replaceTrack(newAudioTrack);
      } catch {
        // ignore replaceTrack error
      }
      if (audioTransceiver && newAudioTrack && audioTransceiver.direction !== 'sendrecv') {
        audioTransceiver.direction = 'sendrecv';
        needsRenegotiation = true;
      }
    } else if (newAudioTrack) {
      const targetStream = streamForAddTrack || localStreamRef.current || new MediaStream([newAudioTrack]);
      pc.addTrack(newAudioTrack, targetStream);
      needsRenegotiation = true;
    }
    return needsRenegotiation;
  };

  // Send SDP renegotiation offer or state update to Firestore so both caller and callee stay in sync
  const updateCallSignalingState = async (
    call: CallSession,
    options: {
      forceRenegotiate?: boolean;
      iceRestart?: boolean;
      videoEnabled?: boolean;
      audioMuted?: boolean;
      screenSharing?: boolean;
      screenSurface?: 'monitor' | 'window' | 'browser';
    }
  ) => {
    if (!firebaseUser) return;
    const myUid = firebaseUser.uid;
    const isCaller = call.callerId === myUid;
    const pc = peerConnectionRef.current;

    const nextCallerVideo = isCaller
      ? (options.videoEnabled ?? !isVideoMutedRef.current)
      : (call.callerVideoEnabled ?? (call.type === 'video'));
    const nextCalleeVideo = !isCaller
      ? (options.videoEnabled ?? !isVideoMutedRef.current)
      : (call.calleeVideoEnabled ?? false);

    const nextCallerAudioMuted = isCaller
      ? (options.audioMuted ?? isAudioMutedRef.current)
      : (call.callerAudioMuted ?? false);
    const nextCalleeAudioMuted = !isCaller
      ? (options.audioMuted ?? isAudioMutedRef.current)
      : (call.calleeAudioMuted ?? false);

    const nextCallerScreen = isCaller
      ? (options.screenSharing ?? isScreenSharingRef.current)
      : (call.callerScreenSharing ?? false);
    const nextCalleeScreen = !isCaller
      ? (options.screenSharing ?? isScreenSharingRef.current)
      : (call.calleeScreenSharing ?? false);

    const anyScreenSharing = Boolean(nextCallerScreen || nextCalleeScreen);

    let nextOfferSdp = call.offerSdp;
    let nextOfferType = call.offerType;
    let nextAnswerSdp = call.answerSdp;
    let nextAnswerType = call.answerType;
    let nextOfferSenderId = call.offerSenderId || call.callerId;

    if (
      options.forceRenegotiate &&
      pc &&
      pc.signalingState !== 'closed' &&
      (pc.signalingState === 'stable' || options.iceRestart)
    ) {
      try {
        const offer = await pc.createOffer({
          iceRestart: Boolean(options.iceRestart),
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        });
        await pc.setLocalDescription(offer);
        nextOfferSdp = (offer.sdp || '').slice(0, 30000);
        nextOfferType = offer.type;
        nextOfferSenderId = myUid;
        // Clear answerSdp so the remote peer knows to generate a fresh SDP answer
        nextAnswerSdp = '';
        nextAnswerType = '';
      } catch {
        // ignore offer error
      }
    }

    const updatePayload: Record<string, any> = {
      isScreenSharing: anyScreenSharing,
      callerVideoEnabled: nextCallerVideo,
      calleeVideoEnabled: nextCalleeVideo,
      callerAudioMuted: nextCallerAudioMuted,
      calleeAudioMuted: nextCalleeAudioMuted,
      callerScreenSharing: nextCallerScreen,
      calleeScreenSharing: nextCalleeScreen,
      offerSenderId: nextOfferSenderId,
      offerSdp: nextOfferSdp,
      offerType: nextOfferType,
      answerSdp: nextAnswerSdp,
      answerType: nextAnswerType,
      updatedAt: serverTimestamp(),
    };

    if (options.screenSurface) {
      updatePayload.screenShareSurface = options.screenSurface;
    }

    try {
      await updateDoc(doc(db, 'calls', call.callId), updatePayload);
    } catch {
      // ignore transient firestore update race
    }
  };

  const bindCallRealtimeSignaling = (
    callId: string,
    myUid: string,
    peerUid: string,
    pc: RTCPeerConnection,
    inboundStream: MediaStream,
    initialOfferSdp: string
  ) => {
    let lastHandledOfferSdp = initialOfferSdp;
    let lastHandledAnswerSdp = '';

    callUnsubRef.current = onSnapshot(doc(db, 'calls', callId), async snap => {
      if (!snap.exists()) return;
      const data = snap.data() as CallSession;
      setActiveCall(data);
      activeCallRef.current = data;

      setGroupCallParticipants(prev =>
        prev.map(item =>
          item.callId === callId ? { ...item, status: data.status } : item
        )
      );

      if (data.status === 'ended') {
        cleanupCallResources();
        return;
      }

      const offerSender = data.offerSenderId || data.callerId;

      // Case 1: The remote peer sent a new SDP Offer (initial or mid-call renegotiation)
      // In single-document Firestore signaling, the latest offerSdp in the doc wins; roll back any un-answered local offer on glare
      if (
        data.offerSdp &&
        data.offerSdp !== lastHandledOfferSdp &&
        offerSender !== myUid &&
        !data.answerSdp
      ) {
        lastHandledOfferSdp = data.offerSdp;
        try {
          if (pc.signalingState !== 'stable') {
            await pc.setLocalDescription({ type: 'rollback' } as RTCSessionDescriptionInit);
          }
          await pc.setRemoteDescription(
            new RTCSessionDescription({
              type: 'offer',
              sdp: data.offerSdp,
            })
          );
          await flushPendingIceCandidates(pc);

          const videoTransceiver = pc
            .getTransceivers()
            .find(
              t =>
                t.receiver.track?.kind === 'video' ||
                t.sender.track?.kind === 'video'
            );
          if (videoTransceiver && videoTransceiver.direction !== 'sendrecv') {
            videoTransceiver.direction = 'sendrecv';
          }

          const newAnswer = await pc.createAnswer();
          await pc.setLocalDescription(newAnswer);
          lastHandledAnswerSdp = newAnswer.sdp || '';

          syncRemoteStreamFromPc(pc, inboundStream);

          await updateDoc(doc(db, 'calls', callId), {
            isScreenSharing: data.isScreenSharing,
            callerVideoEnabled: data.callerVideoEnabled ?? false,
            calleeVideoEnabled: data.calleeVideoEnabled ?? false,
            callerAudioMuted: data.callerAudioMuted ?? false,
            calleeAudioMuted: data.calleeAudioMuted ?? false,
            callerScreenSharing: data.callerScreenSharing ?? false,
            calleeScreenSharing: data.calleeScreenSharing ?? false,
            offerSenderId: offerSender,
            offerSdp: data.offerSdp,
            offerType: data.offerType,
            answerSdp: (newAnswer.sdp || '').slice(0, 30000),
            answerType: newAnswer.type,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          console.error('Error handling renegotiation offer:', err);
        }
      }

      // Case 2: The remote peer answered OUR SDP Offer (initial or mid-call renegotiation)
      if (
        data.answerSdp &&
        data.answerSdp !== lastHandledAnswerSdp &&
        offerSender === myUid &&
        pc.signalingState === 'have-local-offer'
      ) {
        lastHandledAnswerSdp = data.answerSdp;
        try {
          await pc.setRemoteDescription(
            new RTCSessionDescription({
              type: 'answer',
              sdp: data.answerSdp,
            })
          );
          await flushPendingIceCandidates(pc);
          syncRemoteStreamFromPc(pc, inboundStream);
        } catch (err) {
          console.error('Error setting remote answer SDP:', err);
        }
      }

      // Always keep receiver tracks synced when signaling state changes
      syncRemoteStreamFromPc(pc, inboundStream);
    }, () => {});

    const candQuery = query(
      collection(db, 'calls', callId, 'candidates'),
      where('callId', '==', callId),
      where('recipientId', '==', myUid)
    );
    candidatesUnsubRef.current = onSnapshot(candQuery, snap => {
      snap.docChanges().forEach(change => {
        if (change.type === 'added') {
          const candData = change.doc.data() as IceCandidateDoc;
          if (candData.senderId !== myUid) {
            const candidateInit: RTCIceCandidateInit = {
              candidate: candData.candidate,
              sdpMid: candData.sdpMid,
              sdpMLineIndex: candData.sdpMLineIndex,
            };
            if (pc.remoteDescription) {
              pc.addIceCandidate(new RTCIceCandidate(candidateInit)).catch(() => {});
            } else {
              pendingCandidatesRef.current.push(candidateInit);
            }
          }
        }
      });
    }, () => {});

    const scheduleAutoReconnectRetry = () => {
      if (reconnectRetryTimerRef.current !== null) {
        window.clearTimeout(reconnectRetryTimerRef.current);
        reconnectRetryTimerRef.current = null;
      }
      if (!activeCallRef.current || activeCallRef.current.status === 'ended') return;
      if (!isOnlineRef.current) return;

      const attemptIdx = reconnectAttemptCountRef.current;
      const delaysMs = [2500, 6000, 12000];
      if (attemptIdx >= delaysMs.length) {
        if (pc.connectionState === 'failed' || pc.iceConnectionState === 'failed') {
          setCallConnectionState('failed');
        }
        return;
      }

      const waitMs = delaysMs[attemptIdx];
      reconnectRetryTimerRef.current = window.setTimeout(() => {
        reconnectRetryTimerRef.current = null;
        if (
          !activeCallRef.current ||
          activeCallRef.current.status === 'ended' ||
          peerConnectionRef.current !== pc
        ) {
          return;
        }
        const curState = pc.connectionState || pc.iceConnectionState;
        if (curState === 'connected' || pc.iceConnectionState === 'completed') {
          return;
        }
        reconnectAttemptCountRef.current += 1;
        void reconnectCallRef.current?.(true);
      }, waitMs);
    };

    const syncConnectionState = () => {
      const cState = pc.connectionState || pc.iceConnectionState;
      if (cState === 'connected' || pc.iceConnectionState === 'completed') {
        if (reconnectRetryTimerRef.current !== null) {
          window.clearTimeout(reconnectRetryTimerRef.current);
          reconnectRetryTimerRef.current = null;
        }
        reconnectAttemptCountRef.current = 0;
        iceRestartAttemptedRef.current = false;
        if (!callConnectedAtMsRef.current) {
          callConnectedAtMsRef.current = Date.now();
        }
        syncRemoteStreamFromPc(pc, inboundStream);
        setCallConnectionState('connected');
      } else if (cState === 'connecting' || pc.iceConnectionState === 'checking' || cState === 'new') {
        setCallConnectionState('connecting');
      } else if (cState === 'disconnected') {
        setCallConnectionState('reconnecting');
        if (!iceRestartAttemptedRef.current && activeCallRef.current?.status !== 'ended') {
          iceRestartAttemptedRef.current = true;
          if (isOnlineRef.current) {
            void reconnectCallRef.current?.(true);
          }
        }
        scheduleAutoReconnectRetry();
      } else if (cState === 'failed') {
        if (isOnlineRef.current && reconnectAttemptCountRef.current < 3) {
          setCallConnectionState('reconnecting');
          scheduleAutoReconnectRetry();
        } else {
          setCallConnectionState('failed');
        }
      } else if (cState === 'closed') {
        setCallConnectionState('idle');
      }
    };

    pc.onconnectionstatechange = syncConnectionState;
    pc.oniceconnectionstatechange = syncConnectionState;
    setCallConnectionState('connecting');
  };

  const startCall = async (type: 'audio' | 'video', targetChat?: Chat | null) => {
    if (!firebaseUser || !profile) return;
    if (!hasCloudAuth) {
      throw new Error('Для онлайн-звонков войдите через Google в Настройках или подключите облачную синхронизацию.');
    }
    const chat = targetChat || activeChat;
    if (!chat) {
      throw new Error('Выберите чат или собеседника для начала звонка');
    }

    cleanupCallResources();
    unlockCallAudioPlayback();

    const myUid = firebaseUser.uid;
    const isGroupOrChannel = chat.type === 'group' || chat.type === 'channel';
    let groupPeerMembers: ChatMember[] = isGroupOrChannel && chat.chatId === activeChat?.chatId
      ? activeChatMembers.filter(m => m.userId !== myUid)
      : [];
    if (isGroupOrChannel && groupPeerMembers.length === 0 && hasCloudAuth && !chat.chatId.startsWith('local_')) {
      try {
        const memSnap = await getDocs(
          query(
            collection(db, 'chats', chat.chatId, 'members'),
            where('chatId', '==', chat.chatId),
            limit(50)
          )
        );
        groupPeerMembers = memSnap.docs
          .map(d => d.data() as ChatMember)
          .filter(m => m.userId && m.userId !== myUid);
      } catch {
        // ignore if restricted member list; fallback to chat ownerId below
      }
    }
    let primaryCalleeId = '';
    if (isGroupOrChannel && groupPeerMembers.length > 0) {
      primaryCalleeId = groupPeerMembers[0].userId;
    } else {
      if (chat.peerUserId && chat.peerUserId !== myUid) {
        primaryCalleeId = chat.peerUserId;
      } else if (chat.ownerId && chat.ownerId !== myUid) {
        primaryCalleeId = chat.ownerId;
      } else {
        const otherMember = activeChatMembers.find(m => m.userId && m.userId !== myUid);
        if (otherMember?.userId) {
          primaryCalleeId = otherMember.userId;
        }
      }
      if (!primaryCalleeId && chat.chatId.startsWith('dm_')) {
        const parts = chat.chatId.slice(3).split('_');
        if (parts.length >= 2) {
          const matchedUser = usersDirectory.find(
            u => (u.uid.startsWith(parts[0]) || u.uid.startsWith(parts[1])) && u.uid !== myUid
          );
          if (matchedUser) {
            primaryCalleeId = matchedUser.uid;
          }
        }
      }
    }

    if (!primaryCalleeId || primaryCalleeId === myUid) {
      throw new Error('Не удалось определить собеседника для звонка. Выберите контакт другого пользователя.');
    }

    const callId = sanitizeId(`call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

    await requestNativeCallPermissions(type === 'video');
    const stream = await acquireMediaStreamSafe(type === 'video', cameraFacingMode, selectedCameraId || undefined);
    localStreamRef.current = stream;
    cameraStreamRef.current = stream;
    setLocalStream(stream);
    setLocalCameraStream(stream);

    const hasInitialVideo = type === 'video' && stream.getVideoTracks().length > 0;
    setIsCallMinimized(false);
    setIsAudioMuted(false);
    setIsVideoMuted(!hasInitialVideo);
    isVideoMutedRef.current = !hasInitialVideo;
    void syncNativeSpeakerphone(isSpeakerOnRef.current);

    const rtcConfig = await getDynamicRtcConfig();
    const pc = new RTCPeerConnection(rtcConfig);
    peerConnectionRef.current = pc;

    const inboundStream = new MediaStream();
    setRemoteStream(inboundStream);
    attachPeerTrackListeners(pc, inboundStream);

    stream.getTracks().forEach(track => {
      pc.addTrack(track, stream);
    });

    // Always allocate a sendrecv audio transceiver even if mic acquisition failed so remote audio plays
    if (stream.getAudioTracks().length === 0) {
      pc.addTransceiver('audio', { direction: 'sendrecv' });
    }

    // Pre-allocate a sendrecv video transceiver even on audio calls so turning on camera or screen share is instant
    if (stream.getVideoTracks().length === 0) {
      pc.addTransceiver('video', { direction: 'sendrecv' });
    }

    let callDocCreated = false;
    const queuedOutgoingCandidates: Array<{
      candidateId: string;
      callId: string;
      senderId: string;
      recipientId: string;
      candidate: string;
      sdpMid: string;
      sdpMLineIndex: number;
    }> = [];

    const writeOutgoingCandidate = async (payload: {
      candidateId: string;
      callId: string;
      senderId: string;
      recipientId: string;
      candidate: string;
      sdpMid: string;
      sdpMLineIndex: number;
    }) => {
      try {
        await setDoc(doc(db, 'calls', callId, 'candidates', payload.candidateId), {
          ...payload,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Retry once after brief delay in case of transient network hiccup
        await new Promise(resolve => window.setTimeout(resolve, 450));
        await setDoc(doc(db, 'calls', callId, 'candidates', payload.candidateId), {
          ...payload,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    };

    pc.onicecandidate = event => {
      if (event.candidate && event.candidate.candidate) {
        const candId = sanitizeId(`cand_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
        const payload = {
          candidateId: candId,
          callId,
          senderId: myUid,
          recipientId: primaryCalleeId,
          candidate: event.candidate.candidate.slice(0, 2000),
          sdpMid: (event.candidate.sdpMid || '0').slice(0, 64),
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
        };
        if (!callDocCreated) {
          queuedOutgoingCandidates.push(payload);
        } else {
          void writeOutgoingCandidate(payload);
        }
      }
    };

    const offer = await pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true,
    });
    await pc.setLocalDescription(offer);

    const isGroupOrChannelChat = chat.type === 'group' || chat.type === 'channel';
    const callerTitle =
      isGroupOrChannelChat
        ? `${profile.displayName} (${chat.name})`.slice(0, 80)
        : profile.displayName.slice(0, 80);

    const callDoc: CallSession = {
      callId,
      chatId: chat.chatId,
      callerId: myUid,
      callerName: callerTitle,
      callerAvatar: (isGroupOrChannelChat ? chat.avatarUrl || profile.avatarUrl : profile.avatarUrl).slice(0, 2000),
      calleeId: primaryCalleeId,
      type,
      status: 'ringing',
      isScreenSharing: false,
      callerVideoEnabled: hasInitialVideo,
      calleeVideoEnabled: false,
      callerAudioMuted: false,
      calleeAudioMuted: false,
      callerScreenSharing: false,
      calleeScreenSharing: false,
      offerSenderId: myUid,
      offerSdp: (offer.sdp || '').slice(0, 30000),
      offerType: offer.type,
      answerSdp: '',
      answerType: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'calls', callId), callDoc);
      callDocCreated = true;
      if (queuedOutgoingCandidates.length > 0) {
        const toFlush = queuedOutgoingCandidates.splice(0, queuedOutgoingCandidates.length);
        void Promise.allSettled(toFlush.map(item => writeOutgoingCandidate(item)));
      }
      setActiveCall(callDoc);
      activeCallRef.current = callDoc;
    } catch (err) {
      cleanupCallResources();
      handleFirestoreError(err, OperationType.CREATE, `calls/${callId}`);
    }

    if ((chat.type === 'group' || chat.type === 'channel') && groupPeerMembers.length > 0) {
      const initialParticipants: GroupCallParticipant[] = groupPeerMembers.map((m, idx) => ({
        uid: m.userId,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
        status: 'ringing',
        callId: idx === 0 ? callId : sanitizeId(`${callId}_${idx}`),
      }));
      setGroupCallParticipants(initialParticipants);

      for (let i = 1; i < initialParticipants.length; i++) {
        const p = initialParticipants[i];
        const extraDoc: CallSession = {
          ...callDoc,
          callId: p.callId,
          calleeId: p.uid,
        };
        setDoc(doc(db, 'calls', p.callId), extraDoc).catch(() => {});
        const unsubExtra = onSnapshot(
          doc(db, 'calls', p.callId),
          snap => {
            if (!snap.exists()) return;
            const d = snap.data() as CallSession;
            setGroupCallParticipants(prev =>
              prev.map(item =>
                item.callId === p.callId ? { ...item, status: d.status } : item
              )
            );
          },
          () => {}
        );
        groupCallUnsubsRef.current.push(unsubExtra);
      }
    }

    bindCallRealtimeSignaling(callId, myUid, primaryCalleeId, pc, inboundStream, offer.sdp || '');
  };

  const acceptIncomingCall = async () => {
    if (!firebaseUser || !incomingCall || isAcceptingCallRef.current) return;
    isAcceptingCallRef.current = true;
    const myUid = firebaseUser.uid;
    const call = incomingCall;
    const callId = call.callId;

    try {
      cleanupCallResources();
      unlockCallAudioPlayback();

      await requestNativeCallPermissions(call.type === 'video');
      const stream = await acquireMediaStreamSafe(call.type === 'video', cameraFacingMode, selectedCameraId || undefined);
      localStreamRef.current = stream;
      cameraStreamRef.current = stream;
      setLocalStream(stream);
      setLocalCameraStream(stream);

      const hasInitialVideo = call.type === 'video' && stream.getVideoTracks().length > 0;
      setIsCallMinimized(false);
      callConnectedAtMsRef.current = Date.now();
      setIsAudioMuted(false);
      setIsVideoMuted(!hasInitialVideo);
      isVideoMutedRef.current = !hasInitialVideo;
      void syncNativeSpeakerphone(isSpeakerOnRef.current);

      const rtcConfig = await getDynamicRtcConfig();
      const pc = new RTCPeerConnection(rtcConfig);
      peerConnectionRef.current = pc;

      const inboundStream = new MediaStream();
      setRemoteStream(inboundStream);
      attachPeerTrackListeners(pc, inboundStream);

      stream.getTracks().forEach(track => {
        pc.addTrack(track, stream);
      });

      pc.onicecandidate = async event => {
        if (event.candidate && event.candidate.candidate) {
          const candId = sanitizeId(`cand_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
          const payload = {
            candidateId: candId,
            callId,
            senderId: myUid,
            recipientId: call.callerId,
            candidate: event.candidate.candidate.slice(0, 2000),
            sdpMid: (event.candidate.sdpMid || '0').slice(0, 64),
            sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
          };
          try {
            await setDoc(doc(db, 'calls', callId, 'candidates', candId), {
              ...payload,
              createdAt: serverTimestamp(),
            });
          } catch {
            await new Promise(resolve => window.setTimeout(resolve, 450));
            await setDoc(doc(db, 'calls', callId, 'candidates', candId), {
              ...payload,
              createdAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      };

      await pc.setRemoteDescription(
        new RTCSessionDescription({
          type: 'offer',
          sdp: call.offerSdp,
        })
      );
      await flushPendingIceCandidates(pc);

      // Ensure the audio transceiver is sendrecv and carries our live audio track
      const audioTransceiver = pc
        .getTransceivers()
        .find(
          t =>
            t.receiver.track?.kind === 'audio' ||
            t.sender.track?.kind === 'audio'
        );
      if (audioTransceiver) {
        const myAudioTrack = stream.getAudioTracks()[0];
        if (myAudioTrack && audioTransceiver.sender.track?.id !== myAudioTrack.id) {
          await audioTransceiver.sender.replaceTrack(myAudioTrack).catch(() => {});
        }
        audioTransceiver.direction = 'sendrecv';
      }

      // Ensure the video transceiver is sendrecv so callee can also turn on camera or share screen anytime
      const videoTransceiver = pc
        .getTransceivers()
        .find(
          t =>
            t.receiver.track?.kind === 'video' ||
            t.sender.track?.kind === 'video'
        );
      if (videoTransceiver) {
        const myVideoTrack = stream.getVideoTracks()[0];
        if (myVideoTrack && videoTransceiver.sender.track?.id !== myVideoTrack.id) {
          await videoTransceiver.sender.replaceTrack(myVideoTrack);
        }
        videoTransceiver.direction = 'sendrecv';
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      syncRemoteStreamFromPc(pc, inboundStream);

      try {
        const updatedCall: CallSession = {
          ...call,
          status: 'connected',
          callerVideoEnabled: call.callerVideoEnabled ?? (call.type === 'video'),
          calleeVideoEnabled: hasInitialVideo,
          callerAudioMuted: call.callerAudioMuted ?? false,
          calleeAudioMuted: false,
          callerScreenSharing: call.callerScreenSharing ?? call.isScreenSharing,
          calleeScreenSharing: false,
          offerSenderId: call.offerSenderId || call.callerId,
          answerSdp: (answer.sdp || '').slice(0, 30000),
          answerType: answer.type,
        };
        await updateDoc(doc(db, 'calls', callId), {
          answerSdp: updatedCall.answerSdp,
          answerType: updatedCall.answerType,
          status: 'connected',
          callerVideoEnabled: updatedCall.callerVideoEnabled,
          calleeVideoEnabled: updatedCall.calleeVideoEnabled,
          callerAudioMuted: updatedCall.callerAudioMuted,
          calleeAudioMuted: updatedCall.calleeAudioMuted,
          callerScreenSharing: updatedCall.callerScreenSharing,
          calleeScreenSharing: updatedCall.calleeScreenSharing,
          offerSenderId: updatedCall.offerSenderId,
          updatedAt: serverTimestamp(),
        });
        setIncomingCall(null);
        setActiveCall(updatedCall);
        activeCallRef.current = updatedCall;
      } catch (err) {
        cleanupCallResources();
        handleFirestoreError(err, OperationType.UPDATE, `calls/${callId}`);
      }

      bindCallRealtimeSignaling(callId, myUid, call.callerId, pc, inboundStream, call.offerSdp);
    } catch (err) {
      cleanupCallResources();
      throw err;
    } finally {
      isAcceptingCallRef.current = false;
    }
  };

  const declineOrEndCall = async () => {
    const targetCall = activeCallRef.current || activeCall || incomingCall;
    if (targetCall && targetCall.status !== 'ended') {
      try {
        await updateDoc(doc(db, 'calls', targetCall.callId), {
          status: 'ended',
          isScreenSharing: false,
          callerScreenSharing: false,
          calleeScreenSharing: false,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore
      }
    }
    for (const p of groupCallParticipants) {
      if (p.callId !== targetCall?.callId && p.status !== 'ended') {
        updateDoc(doc(db, 'calls', p.callId), {
          status: 'ended',
          isScreenSharing: false,
          callerScreenSharing: false,
          calleeScreenSharing: false,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
    setIncomingCall(null);
    cleanupCallResources();
  };

  const applyLocalAudioMuteState = async (targetMuted: boolean, syncToFirestore: boolean) => {
    const pc = peerConnectionRef.current;
    const currentCall = activeCallRef.current || activeCall;

    const allLocalAudioTracks = [
      ...(localStreamRef.current?.getAudioTracks() || []),
      ...(cameraStreamRef.current?.getAudioTracks() || []),
      ...(screenStreamRef.current?.getAudioTracks() || []),
    ];

    allLocalAudioTracks.forEach(track => {
      track.enabled = !targetMuted;
    });

    if (pc) {
      pc.getSenders().forEach(sender => {
        if (sender.track && sender.track.kind === 'audio') {
          sender.track.enabled = !targetMuted;
        }
      });

      const primaryAudioTrack =
        allLocalAudioTracks.find(t => t.readyState === 'live') || null;
      const audioSender = pc.getSenders().find(s => s.track?.kind === 'audio');
      if (!targetMuted && primaryAudioTrack && (!audioSender || audioSender.track?.readyState !== 'live' || audioSender.track?.id !== primaryAudioTrack.id)) {
        const needsRenegotiation = await setOutgoingAudioTrack(pc, primaryAudioTrack);
        if (needsRenegotiation && currentCall) {
          await updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            audioMuted: false,
          });
        }
      }
    }

    isAudioMutedRef.current = targetMuted;
    setIsAudioMuted(targetMuted);

    if (syncToFirestore && currentCall) {
      await updateCallSignalingState(currentCall, {
        forceRenegotiate: false,
        audioMuted: targetMuted,
      });
    }
  };

  const toggleMuteAudio = () => {
    const nextMuted = !isAudioMutedRef.current;
    applyLocalAudioMuteState(nextMuted, true).catch(() => {});
  };

  const toggleMuteVideo = async () => {
    const currentCall = activeCallRef.current || activeCall;
    const pc = peerConnectionRef.current;

    // If camera is currently ON -> turn ONLY the camera OFF (preserve user's microphone state)
    if (!isVideoMutedRef.current) {
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getVideoTracks().forEach(track => {
          track.enabled = false;
          track.stop();
          cameraStreamRef.current?.removeTrack(track);
        });
        setLocalCameraStream(new MediaStream(cameraStreamRef.current.getTracks()));
      }

      if (!isScreenSharingRef.current) {
        if (localStreamRef.current) {
          localStreamRef.current.getVideoTracks().forEach(track => {
            track.enabled = false;
            track.stop();
            localStreamRef.current?.removeTrack(track);
          });
          setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
        }
        if (pc) {
          await setOutgoingVideoTrack(pc, null);
        }
      }

      setIsVideoMuted(true);
      isVideoMutedRef.current = true;

      if (currentCall) {
        await updateCallSignalingState(currentCall, {
          forceRenegotiate: false,
          videoEnabled: false,
          audioMuted: isAudioMutedRef.current,
        });
      }
      return;
    }

    // Camera is currently OFF -> acquire fresh camera video stream and turn it ON
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      const videoConstraints: MediaTrackConstraints = selectedCameraId
        ? {
            deviceId: { exact: selectedCameraId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          }
        : {
            facingMode: { ideal: cameraFacingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          };

      const camVideoOnly = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
      const newVideoTrack = camVideoOnly.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const existingAudioTracks =
        cameraStreamRef.current?.getAudioTracks() ||
        localStreamRef.current?.getAudioTracks() ||
        [];
      const updatedCameraStream = new MediaStream([...existingAudioTracks, newVideoTrack]);
      cameraStreamRef.current = updatedCameraStream;
      setLocalCameraStream(updatedCameraStream);

      await refreshAvailableCameras();

      setIsVideoMuted(false);
      isVideoMutedRef.current = false;

      // If not currently sharing screen, send the camera track over WebRTC and display in main localStream
      if (!isScreenSharingRef.current) {
        localStreamRef.current = updatedCameraStream;
        setLocalStream(updatedCameraStream);

        let needsRenegotiation = true;
        if (pc) {
          await setOutgoingVideoTrack(pc, newVideoTrack, updatedCameraStream);
          needsRenegotiation = true;
        }
        if (currentCall) {
          await updateCallSignalingState(currentCall, {
            forceRenegotiate: needsRenegotiation,
            videoEnabled: true,
            audioMuted: isAudioMutedRef.current,
          });
        }
      } else if (currentCall) {
        await updateCallSignalingState(currentCall, {
          forceRenegotiate: false,
          videoEnabled: true,
          audioMuted: isAudioMutedRef.current,
        });
      }
    } catch {
      // Fallback if exact deviceId failed
      try {
        const fallbackStream = await acquireMediaStreamSafe(true, cameraFacingMode);
        const newVideoTrack = fallbackStream.getVideoTracks()[0];
        if (!newVideoTrack) return;
        const existingAudioTracks =
          cameraStreamRef.current?.getAudioTracks() ||
          localStreamRef.current?.getAudioTracks() ||
          [];
        if (existingAudioTracks.length > 0) {
          fallbackStream.getAudioTracks().forEach(t => t.stop());
        }
        const merged = new MediaStream([
          ...(existingAudioTracks.length > 0
            ? existingAudioTracks
            : fallbackStream.getAudioTracks().map(t => {
                t.enabled = !isAudioMutedRef.current;
                return t;
              })),
          newVideoTrack,
        ]);
        cameraStreamRef.current = merged;
        setLocalCameraStream(merged);
        setIsVideoMuted(false);
        isVideoMutedRef.current = false;

        if (!isScreenSharingRef.current) {
          localStreamRef.current = merged;
          setLocalStream(merged);
          if (pc) {
            await setOutgoingVideoTrack(pc, newVideoTrack, merged);
          }
        }
        if (currentCall) {
          await updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            videoEnabled: true,
            audioMuted: isAudioMutedRef.current,
          });
        }
      } catch {
        // ignore if camera hardware unavailable
      }
    }
  };

  const switchCamera = async (targetDeviceId?: string) => {
    const currentCall = activeCallRef.current || activeCall;
    if (!currentCall) return;

    const nextFacingMode: 'user' | 'environment' =
      cameraFacingMode === 'user' ? 'environment' : 'user';
    if (!targetDeviceId) {
      setCameraFacingMode(nextFacingMode);
    }

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;

      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const videoInputs = devices.filter(d => d.kind === 'videoinput');
      setAvailableCameras(videoInputs);

      const currentVideoTrack = cameraStreamRef.current?.getVideoTracks()[0];
      const currentDeviceId = currentVideoTrack?.getSettings?.().deviceId || selectedCameraId;

      let chosenDeviceId = targetDeviceId || '';
      if (!chosenDeviceId && videoInputs.length > 1 && currentDeviceId) {
        const idx = videoInputs.findIndex(d => d.deviceId === currentDeviceId);
        const nextDevice = videoInputs[(idx + 1) % videoInputs.length];
        if (nextDevice?.deviceId) {
          chosenDeviceId = nextDevice.deviceId;
        }
      }

      const buildConstraints = (useExactDevice: boolean): MediaTrackConstraints => {
        if (useExactDevice && chosenDeviceId) {
          return {
            deviceId: { exact: chosenDeviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          };
        }
        return {
          facingMode: { ideal: nextFacingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        };
      };

      let newVideoStream: MediaStream;
      try {
        newVideoStream = await navigator.mediaDevices.getUserMedia({
          video: buildConstraints(Boolean(chosenDeviceId)),
          audio: false,
        });
      } catch {
        newVideoStream = await navigator.mediaDevices.getUserMedia({
          video: buildConstraints(false),
          audio: false,
        });
      }

      const newVideoTrack = newVideoStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const resolvedSettings = newVideoTrack.getSettings?.();
      if (resolvedSettings?.deviceId) {
        setSelectedCameraId(resolvedSettings.deviceId);
      }
      if (resolvedSettings?.facingMode === 'environment' || resolvedSettings?.facingMode === 'user') {
        setCameraFacingMode(resolvedSettings.facingMode);
      }

      // Stop old camera video tracks cleanly
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getVideoTracks().forEach(t => {
          t.stop();
          cameraStreamRef.current?.removeTrack(t);
        });
      }

      const existingAudioTracks =
        cameraStreamRef.current?.getAudioTracks() ||
        localStreamRef.current?.getAudioTracks() ||
        [];
      const updatedCameraStream = new MediaStream([...existingAudioTracks, newVideoTrack]);
      cameraStreamRef.current = updatedCameraStream;
      setLocalCameraStream(updatedCameraStream);
      setIsVideoMuted(false);
      isVideoMutedRef.current = false;

      const pc = peerConnectionRef.current;
      if (!isScreenSharingRef.current) {
        localStreamRef.current = updatedCameraStream;
        setLocalStream(updatedCameraStream);
        if (pc) {
          await setOutgoingVideoTrack(pc, newVideoTrack, updatedCameraStream);
        }
        await updateCallSignalingState(currentCall, {
          forceRenegotiate: true,
          videoEnabled: true,
        });
      } else {
        await updateCallSignalingState(currentCall, {
          forceRenegotiate: false,
          videoEnabled: true,
        });
      }
    } catch {
      // Fallback if camera switch fails on single-camera device
    }
  };

  const switchMicrophone = async (targetDeviceId?: string) => {
    const currentCall = activeCallRef.current || activeCall;
    if (!currentCall || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const audioInputs = devices.filter(d => d.kind === 'audioinput');
      setAvailableMics(audioInputs);

      let chosenId = targetDeviceId || '';
      if (!chosenId && audioInputs.length > 1) {
        const currentAudioTrack =
          cameraStreamRef.current?.getAudioTracks()[0] ||
          localStreamRef.current?.getAudioTracks()[0];
        const currentId = currentAudioTrack?.getSettings?.().deviceId || selectedMicId;
        const idx = audioInputs.findIndex(d => d.deviceId === currentId);
        chosenId = audioInputs[(idx + 1) % audioInputs.length]?.deviceId || '';
      }

      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: chosenId
          ? {
              deviceId: { exact: chosenId },
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            }
          : {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
        video: false,
      });

      const newAudioTrack = audioStream.getAudioTracks()[0];
      if (!newAudioTrack) return;
      newAudioTrack.enabled = !isAudioMutedRef.current;

      const resolvedId = newAudioTrack.getSettings?.().deviceId || chosenId;
      if (resolvedId) setSelectedMicId(resolvedId);

      // Replace audio tracks on local streams cleanly
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getAudioTracks().forEach(t => {
          t.stop();
          cameraStreamRef.current?.removeTrack(t);
        });
        cameraStreamRef.current.addTrack(newAudioTrack);
        setLocalCameraStream(new MediaStream(cameraStreamRef.current.getTracks()));
      }
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach(t => {
          if (t.id !== newAudioTrack.id) {
            t.stop();
            localStreamRef.current?.removeTrack(t);
          }
        });
        if (!localStreamRef.current.getAudioTracks().some(t => t.id === newAudioTrack.id)) {
          localStreamRef.current.addTrack(newAudioTrack);
        }
        setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
      }

      const pc = peerConnectionRef.current;
      if (pc) {
        const needsRenegotiation = await setOutgoingAudioTrack(pc, newAudioTrack);
        if (needsRenegotiation) {
          await updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            audioMuted: isAudioMutedRef.current,
          });
        }
      }
      setCallMicError(null);
      await refreshAvailableMics();
    } catch {
      // ignore unavailable microphone switch
    }
  };

  const retryMicrophoneAccess = async (): Promise<boolean> => {
    const currentCall = activeCallRef.current || activeCall;
    if (!currentCall || !navigator.mediaDevices?.getUserMedia) return false;
    try {
      await requestNativeCallPermissions(!isVideoMutedRef.current);
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      const newAudioTrack = audioStream.getAudioTracks()[0];
      if (!newAudioTrack) return false;
      newAudioTrack.enabled = !isAudioMutedRef.current;
      const resolvedId = newAudioTrack.getSettings?.().deviceId;
      if (resolvedId) setSelectedMicId(resolvedId);

      if (cameraStreamRef.current) {
        cameraStreamRef.current.getAudioTracks().forEach(t => {
          t.stop();
          cameraStreamRef.current?.removeTrack(t);
        });
        cameraStreamRef.current.addTrack(newAudioTrack);
        setLocalCameraStream(new MediaStream(cameraStreamRef.current.getTracks()));
      }
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach(t => {
          if (t.id !== newAudioTrack.id) {
            t.stop();
            localStreamRef.current?.removeTrack(t);
          }
        });
        if (!localStreamRef.current.getAudioTracks().some(t => t.id === newAudioTrack.id)) {
          localStreamRef.current.addTrack(newAudioTrack);
        }
        setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
      } else {
        const fresh = new MediaStream([newAudioTrack]);
        localStreamRef.current = fresh;
        setLocalStream(fresh);
      }

      const pc = peerConnectionRef.current;
      if (pc) {
        const needsRenegotiation = await setOutgoingAudioTrack(pc, newAudioTrack);
        if (needsRenegotiation) {
          await updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            audioMuted: isAudioMutedRef.current,
          });
        }
      }
      setCallMicError(null);
      await refreshAvailableMics();
      return true;
    } catch {
      setCallMicError('Нет доступа к микрофону — разрешите доступ к микрофону в настройках браузера или устройства.');
      return false;
    }
  };

  const reconnectCall = async (forceIceRestart = true) => {
    const pc = peerConnectionRef.current;
    const currentCall = activeCallRef.current || activeCall;
    if (!pc || !currentCall || currentCall.status === 'ended') return;
    setCallConnectionState('reconnecting');
    iceRestartAttemptedRef.current = true;
    try {
      const freshConfig = await getDynamicRtcConfig();
      if (typeof pc.setConfiguration === 'function') {
        try {
          pc.setConfiguration(freshConfig);
        } catch {
          // ignore if ICE server update unsupported mid-session
        }
      }
      pc.restartIce?.();
      await updateCallSignalingState(currentCall, {
        forceRenegotiate: true,
        iceRestart: forceIceRestart,
      });
    } catch {
      // ignore transient ICE restart race
    }
  };

  const toggleSpeakerphone = () => {
    const nextSpeaker = !isSpeakerOnRef.current;
    isSpeakerOnRef.current = nextSpeaker;
    setIsSpeakerOn(nextSpeaker);
    void syncNativeSpeakerphone(nextSpeaker);
  };

  useEffect(() => {
    reconnectCallRef.current = reconnectCall;
    toggleMuteAudioRef.current = toggleMuteAudio;
    toggleMuteVideoRef.current = toggleMuteVideo;
    toggleSpeakerphoneRef.current = toggleSpeakerphone;
    declineOrEndCallRef.current = declineOrEndCall;
  });

  // Sync active call state to Android Foreground Service, Windows Tray/Thumbar/PowerSaveBlocker & MediaSession
  useEffect(() => {
    if (!activeCall || activeCall.status === 'ended') {
      void syncBackgroundCallPlatforms(null);
      return;
    }

    const myUid = firebaseUser?.uid;
    const isCallerSide = Boolean(myUid && activeCall.callerId === myUid);
    const peerUid = isCallerSide ? activeCall.calleeId : activeCall.callerId;
    const peerUser = usersDirectory.find(u => u.uid === peerUid);
    const peerName =
      groupCallParticipants.length > 1
        ? activeCall.callerName
        : peerUser?.displayName || activeCall.callerName || 'Собеседник';
    const peerAvatar =
      groupCallParticipants.length > 1
        ? activeCall.callerAvatar
        : peerUser?.avatarUrl || activeCall.callerAvatar || '';

    const statusText =
      activeCall.status === 'ringing'
        ? 'Вызов...'
        : callConnectionState === 'reconnecting'
        ? 'Переподключение...'
        : callConnectionState === 'connecting'
        ? 'Соединение...'
        : callConnectionState === 'failed'
        ? 'Связь прервана'
        : 'На связи';

    const startedAtMs =
      callConnectedAtMsRef.current ||
      extractTimestampMs(activeCall.createdAt, activeCall.callId) ||
      Date.now();

    void syncBackgroundCallPlatforms(
      {
        callId: activeCall.callId,
        peerName,
        peerAvatar,
        callType: activeCall.type,
        status: activeCall.status,
        statusText,
        isAudioMuted,
        isVideoMuted,
        isSpeakerOn,
        isScreenSharing,
        startedAtMs,
      },
      {
        onToggleMute: () => toggleMuteAudioRef.current?.(),
        onToggleCamera: () => void toggleMuteVideoRef.current?.(),
        onEndCall: () => void declineOrEndCallRef.current?.(),
      }
    );
  }, [
    activeCall,
    firebaseUser?.uid,
    usersDirectory,
    groupCallParticipants.length,
    callConnectionState,
    isAudioMuted,
    isVideoMuted,
    isSpeakerOn,
    isScreenSharing,
  ]);

  // Automatic WebRTC ICE restart when network connectivity is restored
  useEffect(() => {
    if (!isOnline) return;
    const currentCall = activeCallRef.current;
    const pc = peerConnectionRef.current;
    if (!currentCall || currentCall.status === 'ended' || !pc) return;

    const cState = pc.connectionState;
    const iState = pc.iceConnectionState;
    if (
      cState !== 'connected' &&
      iState !== 'connected' &&
      iState !== 'completed'
    ) {
      iceRestartAttemptedRef.current = false;
      reconnectAttemptCountRef.current = 0;
      const timer = window.setTimeout(() => {
        if (activeCallRef.current && peerConnectionRef.current === pc && isOnlineRef.current) {
          void reconnectCallRef.current?.(true);
        }
      }, 400);
      return () => window.clearTimeout(timer);
    }
  }, [isOnline, activeCall?.callId]);

  // Recover mic track, audio element playback & ICE health on foreground resume / unlock / Windows power events + unload beacon
  useEffect(() => {
    const sendCallEndBeacon = () => {
      const targetCall = activeCallRef.current;
      if (!targetCall || targetCall.status === 'ended') return;
      const token = latestIdTokenRef.current;
      const extraIds = groupCallParticipantsRef.current
        .map(p => p.callId)
        .filter(id => id && id !== targetCall.callId);

      if (token) {
        try {
          void fetch(resolveApiUrl('/api/calls/end-beacon'), {
            method: 'POST',
            keepalive: true,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              callId: targetCall.callId,
              extraCallIds: extraIds,
            }),
          });
        } catch {
          // ignore network unload errors
        }
      }
    };

    const recoverAudioAndConnectionOnResume = async () => {
      const currentCall = activeCallRef.current;
      const pc = peerConnectionRef.current;
      if (!currentCall || currentCall.status === 'ended') return;

      // Re-acquire microphone track if OS suspended/killed it while app was paused in background
      if (!isAudioMutedRef.current && navigator.mediaDevices?.getUserMedia) {
        const currentTracks = [
          ...(localStreamRef.current?.getAudioTracks() || []),
          ...(cameraStreamRef.current?.getAudioTracks() || []),
        ];
        const hasLiveAudio = currentTracks.some(t => t.readyState === 'live');
        if (!hasLiveAudio) {
          try {
            const recovered = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
              video: false,
            });
            const newTrack = recovered.getAudioTracks()[0];
            if (newTrack) {
              newTrack.enabled = !isAudioMutedRef.current;
              if (localStreamRef.current) {
                localStreamRef.current.getAudioTracks().forEach(t => {
                  try {
                    t.stop();
                  } catch {
                    // ignore
                  }
                  localStreamRef.current?.removeTrack(t);
                });
                localStreamRef.current.addTrack(newTrack);
                setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
              }
              if (cameraStreamRef.current) {
                cameraStreamRef.current.getAudioTracks().forEach(t => {
                  try {
                    t.stop();
                  } catch {
                    // ignore
                  }
                  cameraStreamRef.current?.removeTrack(t);
                });
                cameraStreamRef.current.addTrack(newTrack);
                setLocalCameraStream(new MediaStream(cameraStreamRef.current.getTracks()));
              }
              if (pc) {
                await setOutgoingAudioTrack(pc, newTrack);
              }
            }
          } catch {
            // ignore if hardware temporarily busy
          }
        }
      }

      window.dispatchEvent(new CustomEvent('mender:call-foreground-resume'));
      void syncNativeSpeakerphone(isSpeakerOnRef.current);

      const onlineNow = await (checkNetworkNowRef.current?.() ?? Promise.resolve(isOnlineRef.current));
      if (onlineNow && pc) {
        const cState = pc.connectionState;
        const iState = pc.iceConnectionState;
        if (
          cState === 'disconnected' ||
          cState === 'failed' ||
          iState === 'disconnected' ||
          iState === 'failed'
        ) {
          iceRestartAttemptedRef.current = false;
          reconnectAttemptCountRef.current = 0;
          void reconnectCallRef.current?.(true);
        }
      }
    };

    const unsubPlatform = subscribeNativeCallPlatformEvents({
      onCallAction: action => {
        if (action === 'toggle_mute') {
          toggleMuteAudioRef.current?.();
        } else if (action === 'toggle_speaker') {
          toggleSpeakerphoneRef.current?.();
        } else if (action === 'toggle_camera') {
          void toggleMuteVideoRef.current?.();
        } else if (action === 'end_call') {
          void declineOrEndCallRef.current?.();
        } else if (action === 'open_call') {
          setIsCallMinimized(false);
        } else if (action === 'app_quitting') {
          sendCallEndBeacon();
          void declineOrEndCallRef.current?.();
        }
      },
      onPowerEvent: event => {
        if (event === 'resume' || event === 'unlock-screen') {
          void recoverAudioAndConnectionOnResume();
        }
      },
      onTaskRemoved: () => {
        sendCallEndBeacon();
        cleanupCallResources();
      },
    });

    const handleResumeEvent = () => {
      void recoverAudioAndConnectionOnResume();
    };

    const handleBeforeUnload = () => {
      sendCallEndBeacon();
      void syncBackgroundCallPlatforms(null);
    };

    const handlePageHide = (e: PageTransitionEvent) => {
      if (e.persisted) return; // Do NOT end call on bfcache/tab suspend — only real process unload
      sendCallEndBeacon();
      void syncBackgroundCallPlatforms(null);
    };

    window.addEventListener('mender:visibility-resume', handleResumeEvent);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      unsubPlatform();
      window.removeEventListener('mender:visibility-resume', handleResumeEvent);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [cleanupCallResources]);

  // Live real-time listener for active call chat metadata & callChatEnabled flag
  useEffect(() => {
    const cid = activeCall?.chatId;
    if (!cid) {
      setActiveCallChatDirect(null);
      return;
    }

    if (!hasCloudAuth || cid.startsWith('local_')) return;

    const unsub = onSnapshot(
      doc(db, 'chats', cid),
      snap => {
        if (snap.exists()) {
          setActiveCallChatDirect(snap.data() as Chat);
        }
      },
      () => {}
    );
    return () => unsub();
  }, [activeCall?.chatId, hasCloudAuth]);

  // Live real-time listener for in-call messages inside active call room
  useEffect(() => {
    if (!activeCall?.chatId || !activeCall?.callId) {
      setActiveCallChatMessages([]);
      return;
    }
    const chatId = activeCall.chatId;
    const roomCallId = normalizeCallRoomId(activeCall.callId);

    if (!hasCloudAuth || chatId.startsWith('local_')) {
      return;
    }

    const q = query(
      collection(db, 'chats', chatId, 'call_messages'),
      where('chatId', '==', chatId),
      where('callId', '==', roomCallId)
    );

    const unsub = onSnapshot(
      q,
      snap => {
        const msgs = snap.docs
          .map(d => d.data() as CallChatMessage)
          .sort((a, b) => {
            const ta = extractTimestampMs(a.createdAt, a.messageId);
            const tb = extractTimestampMs(b.createdAt, b.messageId);
            return ta - tb;
          });
        setActiveCallChatMessages(msgs);
      },
      () => {}
    );

    return () => unsub();
  }, [activeCall?.chatId, activeCall?.callId, hasCloudAuth]);

  const sendCallChatMessage = useCallback(
    async (content: string) => {
      const cleanText = String(content || '').trim().slice(0, 2000);
      if (!cleanText) return;
      if (!activeCall?.chatId || !activeCall?.callId) {
        throw new Error('Нет активного звонка');
      }
      const chatId = activeCall.chatId;
      const roomCallId = normalizeCallRoomId(activeCall.callId);
      const myUid = firebaseUser?.uid || profile?.uid;
      if (!myUid) throw new Error('Требуется авторизация');

      const chatTarget =
        activeCallChatDirect ||
        ownedChatsMap[chatId] ||
        peerChatsMap[chatId] ||
        memberFetchedChatsMap[chatId] ||
        publicChatsMap[chatId] ||
        chats.find(c => c.chatId === chatId);

      if (chatTarget?.callChatEnabled === false) {
        throw new Error('Чат в этом звонке отключён');
      }

      const messageId = sanitizeId(`cmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const senderName = (profile?.displayName || profile?.username || 'Пользователь').slice(0, 80);
      const senderAvatar = (profile?.avatarUrl || '').slice(0, 2000);

      const newMsg: CallChatMessage = {
        messageId,
        chatId,
        callId: roomCallId,
        senderId: myUid,
        senderName,
        senderAvatar,
        content: cleanText,
      };

      if (hasCloudAuth && auth.currentUser) {
        await setDoc(doc(db, 'chats', chatId, 'call_messages', messageId), {
          ...newMsg,
          createdAt: serverTimestamp(),
        });
      } else {
        setActiveCallChatMessages(prev => [
          ...prev,
          { ...newMsg, createdAt: { seconds: Math.floor(Date.now() / 1000) } },
        ]);
      }
    },
    [
      activeCall?.chatId,
      activeCall?.callId,
      firebaseUser?.uid,
      profile,
      hasCloudAuth,
      activeCallChatDirect,
      ownedChatsMap,
      peerChatsMap,
      memberFetchedChatsMap,
      publicChatsMap,
      chats,
    ]
  );

  const setChatCallChatEnabled = useCallback(
    async (chatId: string, enabled: boolean): Promise<boolean> => {
      if (!chatId) return false;
      const prevChat =
        activeCallChatDirect?.chatId === chatId
          ? activeCallChatDirect
          : ownedChatsMap[chatId] ||
            peerChatsMap[chatId] ||
            memberFetchedChatsMap[chatId] ||
            publicChatsMap[chatId] ||
            chats.find(c => c.chatId === chatId);
      const prevEnabled = prevChat?.callChatEnabled;

      const applyCallChatFlag = (val: boolean | undefined) => {
        const patch = { callChatEnabled: val };
        setOwnedChatsMap(prev => (prev[chatId] ? { ...prev, [chatId]: { ...prev[chatId], ...patch } } : prev));
        setPeerChatsMap(prev => (prev[chatId] ? { ...prev, [chatId]: { ...prev[chatId], ...patch } } : prev));
        setMemberFetchedChatsMap(prev => (prev[chatId] ? { ...prev, [chatId]: { ...prev[chatId], ...patch } } : prev));
        setPublicChatsMap(prev => (prev[chatId] ? { ...prev, [chatId]: { ...prev[chatId], ...patch } } : prev));
        setActiveCallChatDirect(prev => (prev?.chatId === chatId ? { ...prev, ...patch } : prev));
        emitChatUpdatedEvent({ chatId, callChatEnabled: val });
      };

      applyCallChatFlag(enabled);

      if (hasCloudAuth && auth.currentUser) {
        try {
          await updateDoc(doc(db, 'chats', chatId), {
            callChatEnabled: enabled,
            updatedAt: serverTimestamp(),
          });
          return true;
        } catch (err: any) {
          try {
            const idToken = await auth.currentUser?.getIdToken?.();
            if (idToken) {
              const res = await fetch(resolveApiUrl('/api/chats/settings/update'), {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: JSON.stringify({
                  chatId,
                  callChatEnabled: enabled,
                }),
              });
              if (res.ok) return true;
            }
          } catch {
            // ignore
          }
          applyCallChatFlag(prevEnabled);
          throw err;
        }
      }
      return true;
    },
    [hasCloudAuth, activeCallChatDirect, ownedChatsMap, peerChatsMap, memberFetchedChatsMap, publicChatsMap, chats]
  );

  const stopScreenShare = useCallback(async () => {
    const currentCall = activeCallRef.current || activeCall;
    const pc = peerConnectionRef.current;

    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach(t => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    setLocalScreenStream(null);
    setIsScreenSharing(false);
    isScreenSharingRef.current = false;

    const camVideoTrack =
      !isVideoMutedRef.current
        ? cameraStreamRef.current?.getVideoTracks().find(t => t.readyState === 'live') || null
        : null;

    const audioTracks =
      cameraStreamRef.current?.getAudioTracks() ||
      localStreamRef.current?.getAudioTracks() ||
      [];

    if (camVideoTrack) {
      const restoredStream = new MediaStream([...audioTracks, camVideoTrack]);
      localStreamRef.current = restoredStream;
      setLocalStream(restoredStream);
      if (pc) {
        await setOutgoingVideoTrack(pc, camVideoTrack, restoredStream);
      }
    } else {
      const audioOnlyStream = new MediaStream([...audioTracks]);
      localStreamRef.current = audioOnlyStream;
      setLocalStream(audioOnlyStream);
      if (pc) {
        await setOutgoingVideoTrack(pc, null);
      }
    }

    if (currentCall) {
      await updateCallSignalingState(currentCall, {
        forceRenegotiate: true,
        screenSharing: false,
        videoEnabled: Boolean(camVideoTrack),
      });
    }
  }, [activeCall]);

  const startScreenShare = async (options?: ScreenShareOptions): Promise<boolean> => {
    const currentCall = activeCallRef.current || activeCall;
    if (!currentCall) return false;
    const pc = peerConnectionRef.current;

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        return false;
      }

      const targetWidth = options?.resolution === '720p' ? 1280 : 1920;
      const targetHeight = options?.resolution === '720p' ? 720 : 1080;
      const targetFps = options?.fps || 30;
      const surface = options?.surface || 'monitor';

      const displayMediaConstraints: DisplayMediaStreamOptions = {
        video: {
          displaySurface: surface,
          width: { ideal: targetWidth, max: 1920 },
          height: { ideal: targetHeight, max: 1080 },
          frameRate: { ideal: targetFps, max: 60 },
        } as MediaTrackConstraints,
        audio: options?.includeSystemAudio !== false,
      };

      const displayStream = await navigator.mediaDevices.getDisplayMedia(displayMediaConstraints);
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return false;

      if ('contentHint' in screenTrack) {
        try {
          screenTrack.contentHint = targetFps >= 60 ? 'motion' : 'detail';
        } catch {
          // ignore
        }
      }

      // Stop previous screen stream if switching screen source live
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach(t => {
          t.onended = null;
          t.stop();
        });
      }

      screenStreamRef.current = displayStream;
      setLocalScreenStream(displayStream);

      const micAudioTracks =
        cameraStreamRef.current?.getAudioTracks() ||
        localStreamRef.current?.getAudioTracks() ||
        [];
      const combinedStream = new MediaStream([...micAudioTracks, screenTrack]);
      localStreamRef.current = combinedStream;
      setLocalStream(combinedStream);

      if (pc) {
        await setOutgoingVideoTrack(pc, screenTrack, combinedStream);
      }

      screenTrack.onended = () => {
        stopScreenShare().catch(() => {});
      };

      setIsScreenSharing(true);
      isScreenSharingRef.current = true;

      await updateCallSignalingState(currentCall, {
        forceRenegotiate: true,
        screenSharing: true,
        screenSurface: surface,
      });

      return true;
    } catch {
      // User canceled native screen picker or permission denied
      return false;
    }
  };

  const toggleScreenShare = async (options?: ScreenShareOptions): Promise<boolean> => {
    if (!isScreenSharingRef.current) {
      return await startScreenShare(options);
    } else if (options) {
      // Switching screen source while already sharing
      return await startScreenShare(options);
    } else {
      await stopScreenShare();
      return false;
    }
  };

  return (
    <ChatContext.Provider
      value={{
        usersDirectory,
        chats,
        publicChannelsAndGroups,
        unreadCountByChat,
        unreadChatsCount,
        markChatAsRead,
        chatFolders,
        createChatFolder,
        updateChatFolder,
        deleteChatFolder,
        toggleChatInFolder,
        activeChatId,
        activeChat,
        activeChatMembers,
        messages,
        hasMoreMessages,
        loadMoreMessages,
        typingUsersByChat,
        messageLikesByMe,
        messageReactions,
        deletedForMeMessageIds,
        posts,
        postLikesByMe,
        postComments,
        commentLikesByMe,
        commentLikesCount,
        activeTab,
        searchQuery,
        wallpaperConfigs,
        customWallpapers,
        getEffectiveWallpaper,
        saveWallpaperConfig,
        resetWallpaperConfig,
        uploadCustomWallpaper,
        deleteCustomWallpaper,
        customStickers,
        createCustomSticker,
        deleteCustomSticker,
        activeCall,
        incomingCall,
        callHistory,
        callConnectionState,
        isCallMinimized,
        setIsCallMinimized,
        localStream,
        localCameraStream,
        localScreenStream,
        remoteStream,
        isAudioMuted,
        isVideoMuted,
        isScreenSharing,
        isSpeakerOn,
        cameraFacingMode,
        availableCameras,
        selectedCameraId,
        availableMics,
        selectedMicId,
        callMicError,
        groupCallParticipants,
        isOnline,
        isCheckingNetwork,
        serverReachable,
        remoteOrigin,
        pendingOutboxCount: pendingOutbox.length,
        isSyncingOutbox,
        isAutoSyncing,
        autoSyncEnabled,
        setAutoSyncEnabled,
        lastSyncedAt,
        checkNetworkNow,
        syncOfflineOutboxNow,
        refreshPageDataNow,
        retryOutboxMessage,
        discardOutboxMessage,
        setActiveTab,
        setActiveChatId,
        setSearchQuery,
        startDirectChatWithUser,
        startDirectChatByContact,
        createGroupOrChannel,
        updateGroupOrChannelSettings,
        updateGroupOrChannelAvatar,
        joinPublicChat,
        leaveChat,
        addMemberToChat,
        updateMemberRole,
        removeMemberFromChat,
        togglePinChat,
        pinChatMessage,
        toggleMuteChat,
        toggleArchiveChat,
        deleteChatForMe,
        deleteChatForBoth,
        setChatTyping,
        sendMessage,
        editMessage,
        deleteMessage,
        deleteMessageForMe,
        deleteMessageForEveryone,
        likeMessage,
        reactToMessage,
        forwardMessageToTarget,
        myProfileFolders,
        viewedUserProfile,
        viewedUserFolders,
        openUserProfile,
        closeUserProfile,
        createProfileFolder,
        deleteProfileFolder,
        togglePostInFolder,
        createPost,
        editPost,
        deletePost,
        toggleLikePost,
        loadCommentsForPost,
        addCommentToPost,
        editComment,
        deleteComment,
        toggleLikeComment,
        startCall,
        acceptIncomingCall,
        declineOrEndCall,
        toggleMuteAudio,
        toggleMuteVideo,
        toggleScreenShare,
        startScreenShare,
        stopScreenShare,
        switchCamera,
        refreshAvailableCameras,
        switchMicrophone,
        refreshAvailableMics,
        retryMicrophoneAccess,
        reconnectCall,
        toggleSpeakerphone,
        activeCallChat,
        activeCallChatMessages,
        sendCallChatMessage,
        setChatCallChatEnabled,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
};

export const useChat = () => {
  const context = useContext(ChatContext);
  if (!context) throw new Error('useChat must be used within a ChatProvider');
  return context;
};

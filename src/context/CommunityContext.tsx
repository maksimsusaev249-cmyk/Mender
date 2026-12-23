import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  updateDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  increment,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, isRecoverableFirestoreWatchError } from '../firebase';
import { useAuth } from './AuthContext';
import {
  Community,
  CommunityCategory,
  CommunityMember,
  CommunityPost,
  CommunityPostComment,
  CommunityFolder,
  CommunityJoinRequest,
  CommunityAuditLog,
  CommunityRole,
  CommunityVisibility,
  CommunityPostingPolicy,
  CommunityInvitePolicy,
  CommunityClientMessagingPolicy,
  CommunityPoll,
  CommunityClientThread,
  CommunityClientMessage,
  MessageMediaItem,
  MessageType,
  UserPublic,
} from '../types';
import {
  COMMUNITY_CATEGORIES,
  OFFICIAL_MENDER_COMMUNITY_ID,
  normalizeCommunityHandle,
  validateCommunityHandleAndName,
} from '../data/communityCategories';
import { resolveApiUrl } from '../utils/api';
import {
  uploadMediaFile,
  saveLocalMediaBlobForOffline,
  compressImageToDataUrl,
  isIdbUrl,
  isVideoFileOrBlob,
  StorageUploadError,
} from '../utils/media';
import { showBrowserOrNativeNotification } from '../utils/browserNotifications';
import { playNotificationTone, NotificationToneId } from '../utils/soundEffects';
import {
  getBackendMode,
  subscribeBackendMode,
  markFirebaseLatency,
  markFirebaseFailure,
  isFirebaseDegradedError,
  relayWriteBatch,
  relayReadCollection,
} from '../utils/serverFailover';
import { isLocalModeEnabled } from '../utils/appMode';

export const CLIENT_DIALOG_PREFIX = 'client_comm:';

export function buildClientDialogId(communityId: string, clientId: string): string {
  return `${CLIENT_DIALOG_PREFIX}${communityId}:${clientId}`;
}

export function parseClientDialogId(
  dialogId?: string | null
): { communityId: string; clientId: string } | null {
  if (!dialogId || !dialogId.startsWith(CLIENT_DIALOG_PREFIX)) return null;
  const rest = dialogId.slice(CLIENT_DIALOG_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) return null;
  const communityId = rest.slice(0, sep);
  const clientId = rest.slice(sep + 1);
  if (!communityId || !clientId) return null;
  return { communityId, clientId };
}

function getTimestampMs(ts?: any, idWithTimestamp?: string): number {
  if (ts !== null && ts !== undefined) {
    try {
      if (typeof ts === 'number') return Number.isFinite(ts) && ts > 0 ? ts : 0;
      if (ts instanceof Date) {
        const ms = ts.getTime();
        return Number.isNaN(ms) ? 0 : ms;
      }
      if (typeof ts.toMillis === 'function') {
        const ms = ts.toMillis();
        return Number.isFinite(ms) ? ms : 0;
      }
      if (typeof ts.seconds === 'number') {
        return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
      }
      if (typeof ts._seconds === 'number') {
        return ts._seconds * 1000 + Math.floor((ts._nanoseconds || 0) / 1e6);
      }
      if (typeof ts === 'string') {
        const parsed = new Date(ts).getTime();
        return Number.isNaN(parsed) ? 0 : parsed;
      }
    } catch {
      // fall through to id fallback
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

const LOCAL_COMM_REQUESTS_KEY = 'mender_local_comm_join_requests_v1';

function readLocalCommRequests(communityId: string): CommunityJoinRequest[] {
  if (typeof window === 'undefined' || !communityId) return [];
  try {
    const raw = localStorage.getItem(LOCAL_COMM_REQUESTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, CommunityJoinRequest[]>;
    const list = parsed?.[communityId];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function upsertLocalCommRequest(communityId: string, req: CommunityJoinRequest): void {
  if (typeof window === 'undefined' || !communityId || !req?.userId) return;
  try {
    const raw = localStorage.getItem(LOCAL_COMM_REQUESTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, CommunityJoinRequest[]>) : {};
    const current = Array.isArray(parsed[communityId]) ? parsed[communityId] : [];
    const filtered = current.filter((item) => item.userId !== req.userId);
    parsed[communityId] = [req, ...filtered].slice(0, 60);
    localStorage.setItem(LOCAL_COMM_REQUESTS_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

function mergeCommRequests(
  ...lists: Array<CommunityJoinRequest[] | undefined>
): CommunityJoinRequest[] {
  const byUid = new Map<string, CommunityJoinRequest>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item?.userId) continue;
      const existing = byUid.get(item.userId);
      if (!existing) {
        byUid.set(item.userId, item);
      } else {
        const existingMs = getTimestampMs(existing.updatedAt || existing.createdAt);
        const nextMs = getTimestampMs(item.updatedAt || item.createdAt);
        if (nextMs >= existingMs) {
          byUid.set(item.userId, item);
        }
      }
    }
  }
  return Array.from(byUid.values());
}

export interface ClientDialogSummary {
  dialogId: string;
  communityId: string;
  clientId: string;
  viewerRole: 'staff' | 'client';
  community: Community | null;
  thread: CommunityClientThread | null;
  title: string;
  subtitle: string;
  avatarUrl: string;
  unreadCount: number;
  status: 'open' | 'closed';
  lastMessageText: string;
  lastMessageSenderId: string;
  lastStaffResponderName?: string;
  updatedAt?: any;
  updatedAtMs: number;
}

export interface SendClientMessagePayload {
  content: string;
  type?: MessageType;
  mediaBlobOrFile?: Blob | File | null;
  mediaItems?: { file: File; type: 'image' | 'video' }[];
  mediaUrl?: string;
  mediaName?: string;
  mediaSize?: number;
  duration?: number;
}

export interface CreateCommunityInput {
  name: string;
  handle: string;
  description: string;
  categoryId: string;
  avatarFile?: File | null;
  coverFile?: File | null;
  avatarUrl?: string;
  coverUrl?: string;
  visibility: CommunityVisibility;
  postingPolicy: CommunityPostingPolicy;
  invitePolicy: CommunityInvitePolicy;
  clientMessagingPolicy?: CommunityClientMessagingPolicy;
  preModerationEnabled: boolean;
  commentsEnabled: boolean;
  reactionsEnabled: boolean;
  rulesText: string;
}

export interface CreateCommunityPostInput {
  content: string;
  mediaFile?: File | null;
  isAnnouncement?: boolean;
  poll?: CommunityPoll;
  folderId?: string;
}

export interface UpdateCommunitySettingsInput {
  name?: string;
  description?: string;
  categoryId?: string;
  avatarUrl?: string;
  coverUrl?: string;
  avatarFile?: File | null;
  coverFile?: File | null;
  visibility?: CommunityVisibility;
  postingPolicy?: CommunityPostingPolicy;
  invitePolicy?: CommunityInvitePolicy;
  clientMessagingPolicy?: CommunityClientMessagingPolicy;
  preModerationEnabled?: boolean;
  commentsEnabled?: boolean;
  reactionsEnabled?: boolean;
  rulesText?: string;
  linkedChatId?: string;
  linkedChatType?: 'group' | 'channel';
  linkedChatTitle?: string;
}

interface HandleCheckResult {
  available: boolean;
  normalizedHandle: string;
  reason?: string;
}

interface CommunityContextType {
  categories: CommunityCategory[];
  communities: Community[];
  officialCommunity: Community | null;
  myRolesByCommunity: Record<string, CommunityRole>;
  myPendingRequestsByCommunity: Record<string, boolean>;
  selectedCommunityId: string | null;
  setSelectedCommunityId: (id: string | null) => void;
  selectedCommunity: Community | null;
  selectedPosts: CommunityPost[];
  selectedFolders: CommunityFolder[];
  selectedMembers: CommunityMember[];
  selectedJoinRequests: CommunityJoinRequest[];
  selectedAuditLogs: CommunityAuditLog[];
  commentsByPostId: Record<string, CommunityPostComment[]>;
  loadingCatalog: boolean;
  loadingDetails: boolean;
  checkHandleAvailable: (rawHandle: string) => Promise<HandleCheckResult>;
  createCommunity: (input: CreateCommunityInput) => Promise<Community>;
  deleteCommunity: (communityId: string) => Promise<void>;
  joinCommunity: (communityId: string) => Promise<void>;
  leaveCommunity: (communityId: string) => Promise<void>;
  requestJoinCommunity: (communityId: string, message?: string) => Promise<void>;
  reviewJoinRequest: (
    communityId: string,
    targetUserId: string,
    decision: 'approved' | 'rejected'
  ) => Promise<void>;
  createCommunityPost: (
    communityId: string,
    input: CreateCommunityPostInput
  ) => Promise<CommunityPost>;
  assignPostFolder: (
    communityId: string,
    postId: string,
    folderId: string
  ) => Promise<void>;
  createCommunityFolder: (
    communityId: string,
    name: string,
    description?: string
  ) => Promise<CommunityFolder>;
  deleteCommunityFolder: (
    communityId: string,
    folderId: string
  ) => Promise<void>;
  moderateCommunityPost: (
    communityId: string,
    postId: string,
    status: 'approved' | 'rejected'
  ) => Promise<void>;
  togglePinCommunityPost: (
    communityId: string,
    postId: string,
    isPinned: boolean
  ) => Promise<void>;
  deleteCommunityPost: (communityId: string, postId: string) => Promise<void>;
  reactToCommunityPost: (
    communityId: string,
    postId: string,
    emoji: string
  ) => Promise<void>;
  voteCommunityPoll: (
    communityId: string,
    postId: string,
    optionId: string
  ) => Promise<void>;
  loadPostComments: (communityId: string, postId: string) => Promise<void>;
  addCommunityComment: (
    communityId: string,
    postId: string,
    content: string
  ) => Promise<void>;
  deleteCommunityComment: (
    communityId: string,
    postId: string,
    commentId: string
  ) => Promise<void>;
  updateCommunitySettings: (
    communityId: string,
    patch: UpdateCommunitySettingsInput
  ) => Promise<void>;
  linkChatToCommunity: (
    communityId: string,
    chatId: string,
    type: 'group' | 'channel',
    title: string
  ) => Promise<void>;
  unlinkChatFromCommunity: (communityId: string) => Promise<void>;
  addCommunityMemberByUsername: (
    communityId: string,
    rawUsername: string,
    role: 'admin' | 'moderator' | 'member'
  ) => Promise<void>;
  updateCommunityMemberRole: (
    communityId: string,
    targetUserId: string,
    role: 'admin' | 'moderator' | 'member'
  ) => Promise<void>;
  updateCommunityModeratorClientAccess: (
    communityId: string,
    targetUserId: string,
    canReplyClients: boolean
  ) => Promise<void>;
  removeCommunityMember: (
    communityId: string,
    targetUserId: string
  ) => Promise<void>;
  reportCommunityContent: (
    targetType: 'community' | 'community_post',
    targetId: string,
    reason: string
  ) => Promise<void>;
  // Client messaging & shared staff inbox (CommunityPage + integrated Чаты)
  canManageClientInbox: boolean;
  clientThreads: CommunityClientThread[];
  myClientThread: CommunityClientThread | null;
  activeClientThreadId: string | null;
  setActiveClientThreadId: (clientId: string | null) => void;
  activeClientMessages: CommunityClientMessage[];
  myClientAccessByCommunity: Record<string, boolean>;
  allClientDialogs: ClientDialogSummary[];
  totalClientUnreadCount: number;
  activeClientDialogId: string | null;
  activeClientDialog: ClientDialogSummary | null;
  activeClientDialogMessages: CommunityClientMessage[];
  openClientDialogInChats: (communityId: string, clientId: string) => void;
  closeClientDialog: () => void;
  sendCommunityClientMessage: (
    communityId: string,
    clientId: string,
    payload: string | SendClientMessagePayload,
    asStaff?: boolean
  ) => Promise<void>;
  markCommunityClientThreadRead: (
    communityId: string,
    clientId: string,
    viewerRole: 'client' | 'staff'
  ) => Promise<void>;
  setCommunityClientThreadStatus: (
    communityId: string,
    clientId: string,
    status: 'open' | 'closed'
  ) => Promise<void>;
}

const CommunityContext = createContext<CommunityContextType | undefined>(undefined);

function isCloudVerifiedUser(user: any): boolean {
  if (!user) return false;
  if (user.emailVerified) return true;
  if (user.phoneNumber) return true;
  if (Array.isArray(user.providerData) && user.providerData.length === 0) {
    // Custom token sessions created via /api/auth/login or QR linking
    return true;
  }
  return Boolean(user.uid);
}

export const CommunityProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, profile, privateData, isPinVerified, needsOnboarding, subscriptions } = useAuth();
  const [categories, setCategories] = useState<CommunityCategory[]>(COMMUNITY_CATEGORIES);
  const [publicCommunities, setPublicCommunities] = useState<Community[]>([]);
  const [ownedCommunities, setOwnedCommunities] = useState<Community[]>([]);
  const [joinedPrivateCommunities, setJoinedPrivateCommunities] = useState<Community[]>([]);
  const [officialCommunity, setOfficialCommunity] = useState<Community | null>(null);
  const [myRolesByCommunity, setMyRolesByCommunity] = useState<Record<string, CommunityRole>>({});
  const [myClientAccessByCommunity, setMyClientAccessByCommunity] = useState<Record<string, boolean>>({});
  const [myPendingRequestsByCommunity, setMyPendingRequestsByCommunity] = useState<
    Record<string, boolean>
  >({});

  const [selectedCommunityId, setSelectedCommunityId] = useState<string | null>(null);
  const [selectedPosts, setSelectedPosts] = useState<CommunityPost[]>([]);
  const [selectedFolders, setSelectedFolders] = useState<CommunityFolder[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<CommunityMember[]>([]);
  const [selectedJoinRequests, setSelectedJoinRequests] = useState<CommunityJoinRequest[]>([]);
  const [selectedAuditLogs, setSelectedAuditLogs] = useState<CommunityAuditLog[]>([]);
  const [commentsByPostId, setCommentsByPostId] = useState<
    Record<string, CommunityPostComment[]>
  >({});
  const [clientThreads, setClientThreads] = useState<CommunityClientThread[]>([]);
  const [myClientThread, setMyClientThread] = useState<CommunityClientThread | null>(null);
  const [activeClientThreadId, setActiveClientThreadId] = useState<string | null>(null);
  const [activeClientMessages, setActiveClientMessages] = useState<CommunityClientMessage[]>([]);

  // Global cross-community client dialogs synced in real time for the Чаты view
  const [knownClientThreadCommIds, setKnownClientThreadCommIds] = useState<string[]>([]);
  const [staffThreadsByCommunity, setStaffThreadsByCommunity] = useState<
    Record<string, CommunityClientThread[]>
  >({});
  const [myClientThreadsByCommunity, setMyClientThreadsByCommunity] = useState<
    Record<string, CommunityClientThread>
  >({});
  const [activeClientDialogId, setActiveClientDialogId] = useState<string | null>(null);
  const [activeClientDialogMessages, setActiveClientDialogMessages] = useState<
    CommunityClientMessage[]
  >([]);

  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const seededCategoriesRef = useRef(false);
  const resolvedDeepLinkRef = useRef(false);
  const activeClientDialogIdRef = useRef<string | null>(null);
  const staffThreadsRef = useRef<Record<string, CommunityClientThread[]>>({});
  const myClientThreadsRef = useRef<Record<string, CommunityClientThread>>({});
  const staffBaselineInitRef = useRef<Set<string>>(new Set());
  const clientBaselineInitRef = useRef<Set<string>>(new Set());
  const prevUnreadByDialogRef = useRef<Map<string, number>>(new Map());
  const notifPrefsRef = useRef<{
    notificationsEnabled: boolean;
    soundEnabled: boolean;
    notificationToneId?: NotificationToneId;
  }>({
    notificationsEnabled: true,
    soundEnabled: true,
    notificationToneId: undefined,
  });

  useEffect(() => {
    activeClientDialogIdRef.current = activeClientDialogId;
  }, [activeClientDialogId]);

  useEffect(() => {
    staffThreadsRef.current = staffThreadsByCommunity;
  }, [staffThreadsByCommunity]);

  useEffect(() => {
    myClientThreadsRef.current = myClientThreadsByCommunity;
  }, [myClientThreadsByCommunity]);

  useEffect(() => {
    notifPrefsRef.current = {
      notificationsEnabled: privateData?.notificationsEnabled !== false,
      soundEnabled: privateData?.soundEnabled !== false,
      notificationToneId: privateData?.notificationToneId as NotificationToneId | undefined,
    };
  }, [
    privateData?.notificationsEnabled,
    privateData?.soundEnabled,
    privateData?.notificationToneId,
  ]);

  const authReady = Boolean(firebaseUser && isPinVerified && !needsOnboarding);
  const uid = firebaseUser?.uid || '';

  // Load & auto-seed the 16 canonical categories once per session if empty
  useEffect(() => {
    if (!authReady || !uid) {
      setCategories(COMMUNITY_CATEGORIES);
      return;
    }

    const catQ = query(collection(db, 'community_categories'), orderBy('order', 'asc'), limit(32));
    const unsub = onSnapshot(
      catQ,
      async (snap) => {
        if (!snap.empty) {
          const loaded = snap.docs
            .map((d) => d.data() as CommunityCategory)
            .sort((a, b) => a.order - b.order);
          setCategories(loaded.length >= 16 ? loaded : COMMUNITY_CATEGORIES);
        } else {
          setCategories(COMMUNITY_CATEGORIES);
          if (!seededCategoriesRef.current && isCloudVerifiedUser(firebaseUser)) {
            seededCategoriesRef.current = true;
            try {
              const batch = writeBatch(db);
              for (const cat of COMMUNITY_CATEGORIES) {
                batch.set(doc(db, 'community_categories', cat.id), cat);
              }
              await batch.commit();
            } catch {
              // ignore if another client seeded first or offline
            }
          }
        }
      },
      () => {
        setCategories(COMMUNITY_CATEGORIES);
      }
    );
    return () => unsub();
  }, [authReady, uid, firebaseUser]);

  // Listen to bounded public & owned communities + official @mender_official doc
  useEffect(() => {
    if (!authReady || !uid) {
      setPublicCommunities([]);
      setOwnedCommunities([]);
      setOfficialCommunity(null);
      return;
    }

    setLoadingCatalog(true);
    const pubQ = query(
      collection(db, 'communities'),
      where('visibility', '==', 'public'),
      limit(120)
    );
    const unsubPub = onSnapshot(
      pubQ,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Community)
          .filter((c) => c.status !== 'suspended');
        setPublicCommunities(list);
        setLoadingCatalog(false);
      },
      () => {
        setLoadingCatalog(false);
      }
    );

    const ownQ = query(
      collection(db, 'communities'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const unsubOwn = onSnapshot(
      ownQ,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Community);
        setOwnedCommunities(list);
      },
      () => {}
    );

    const unsubOfficial = onSnapshot(
      doc(db, 'communities', OFFICIAL_MENDER_COMMUNITY_ID),
      (snap) => {
        setOfficialCommunity(snap.exists() ? (snap.data() as Community) : null);
      },
      () => {}
    );

    const handleRefreshCatalog = () => {
      void Promise.all([
        getDocs(query(collection(db, 'communities'), where('visibility', '==', 'public'), limit(120))).catch(() => null),
        getDocs(query(collection(db, 'communities'), where('ownerId', '==', uid), limit(50))).catch(() => null),
      ]).then(([pSnap, oSnap]) => {
        if (pSnap) {
          setPublicCommunities(
            pSnap.docs.map((d) => d.data() as Community).filter((c) => c.status !== 'suspended')
          );
        }
        if (oSnap) {
          setOwnedCommunities(oSnap.docs.map((d) => d.data() as Community));
        }
      });
    };
    window.addEventListener('mender:app-refreshed', handleRefreshCatalog);

    return () => {
      window.removeEventListener('mender:app-refreshed', handleRefreshCatalog);
      unsubPub();
      unsubOwn();
      unsubOfficial();
    };
  }, [authReady, uid]);

  const rememberClientThreadCommunityId = useCallback(
    (cid: string) => {
      if (!uid || !cid) return;
      setKnownClientThreadCommIds((prev) => (prev.includes(cid) ? prev : [cid, ...prev]));
      try {
        const key = `mender_client_comm_ids_${uid}`;
        const existing = JSON.parse(localStorage.getItem(key) || '[]');
        const arr = Array.isArray(existing) ? existing : [];
        if (!arr.includes(cid)) {
          arr.unshift(cid);
          localStorage.setItem(key, JSON.stringify(arr.slice(0, 80)));
        }
      } catch {
        // ignore
      }
    },
    [uid]
  );

  // Sync memberships & discover active client dialogs for subscribed/known communities
  useEffect(() => {
    if (!authReady || !uid) {
      setMyRolesByCommunity({});
      setMyClientAccessByCommunity({});
      setKnownClientThreadCommIds([]);
      setStaffThreadsByCommunity({});
      setMyClientThreadsByCommunity({});
      setActiveClientDialogId(null);
      setActiveClientDialogMessages([]);
      setJoinedPrivateCommunities([]);
      staffBaselineInitRef.current.clear();
      clientBaselineInitRef.current.clear();
      prevUnreadByDialogRef.current.clear();
      return;
    }

    let cancelled = false;
    const syncMemberships = async () => {
      const candidateIds = new Set<string>();
      ownedCommunities.forEach((c) => candidateIds.add(c.communityId));
      publicCommunities.forEach((c) => candidateIds.add(c.communityId));
      subscriptions
        .filter((s) => s.targetId.startsWith('comm_') || s.targetId === OFFICIAL_MENDER_COMMUNITY_ID)
        .forEach((s) => candidateIds.add(s.targetId));

      try {
        const saved = localStorage.getItem(`mender_comm_ids_${uid}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            parsed.forEach((id: string) => {
              if (typeof id === 'string') candidateIds.add(id);
            });
          }
        }
        const savedClientComms = localStorage.getItem(`mender_client_comm_ids_${uid}`);
        if (savedClientComms) {
          const parsedClient = JSON.parse(savedClientComms);
          if (Array.isArray(parsedClient)) {
            parsedClient.forEach((id: string) => {
              if (typeof id === 'string') candidateIds.add(id);
            });
          }
        }
      } catch {
        // ignore
      }

      const nextRoles: Record<string, CommunityRole> = {};
      const nextClientAccess: Record<string, boolean> = {};
      const nextPrivate: Community[] = [];
      const nextPending: Record<string, boolean> = {};
      const discoveredClientCommIds = new Set<string>();

      ownedCommunities.forEach((c) => {
        if (c.communityId) {
          nextRoles[c.communityId] = 'owner';
          nextClientAccess[c.communityId] = true;
        }
      });

      await Promise.all(
        Array.from(candidateIds).slice(0, 80).map(async (cid) => {
          try {
            const mSnap = await getDoc(doc(db, 'communities', cid, 'members', uid));
            if (mSnap.exists()) {
              const memberData = mSnap.data() as CommunityMember;
              const role = memberData.role;
              nextRoles[cid] = role;
              if (
                role === 'owner' ||
                role === 'admin' ||
                (role === 'moderator' && Boolean(memberData.canReplyClients))
              ) {
                nextClientAccess[cid] = true;
              }
              const known =
                publicCommunities.find((c) => c.communityId === cid) ||
                ownedCommunities.find((c) => c.communityId === cid);
              if (!known) {
                const cSnap = await getDoc(doc(db, 'communities', cid));
                if (cSnap.exists()) {
                  nextPrivate.push(cSnap.data() as Community);
                }
              }
            } else {
              const rSnap = await getDoc(doc(db, 'communities', cid, 'join_requests', uid));
              if (rSnap.exists() && (rSnap.data() as CommunityJoinRequest).status === 'pending') {
                nextPending[cid] = true;
              }
            }

            if (!nextClientAccess[cid]) {
              const clientThreadSnap = await getDoc(
                doc(db, 'communities', cid, 'client_threads', uid)
              ).catch(() => null);
              if (clientThreadSnap?.exists()) {
                discoveredClientCommIds.add(cid);
                const known =
                  publicCommunities.find((c) => c.communityId === cid) ||
                  ownedCommunities.find((c) => c.communityId === cid) ||
                  nextPrivate.find((c) => c.communityId === cid);
                if (!known) {
                  const cSnap = await getDoc(doc(db, 'communities', cid)).catch(() => null);
                  if (cSnap?.exists()) {
                    nextPrivate.push(cSnap.data() as Community);
                  }
                }
              }
            }
          } catch {
            // ignore inaccessible private docs
          }
        })
      );

      if (!cancelled) {
        setMyRolesByCommunity(nextRoles);
        setMyClientAccessByCommunity(nextClientAccess);
        setJoinedPrivateCommunities(nextPrivate);
        setMyPendingRequestsByCommunity((prev) => ({ ...prev, ...nextPending }));
        discoveredClientCommIds.forEach((cid) => rememberClientThreadCommunityId(cid));
      }
    };

    void syncMemberships();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid, ownedCommunities, publicCommunities, subscriptions, rememberClientThreadCommunityId]);

  const rememberCommunityId = useCallback(
    (cid: string) => {
      if (!uid) return;
      try {
        const key = `mender_comm_ids_${uid}`;
        const existing = JSON.parse(localStorage.getItem(key) || '[]');
        const arr = Array.isArray(existing) ? existing : [];
        if (!arr.includes(cid)) {
          arr.unshift(cid);
          localStorage.setItem(key, JSON.stringify(arr.slice(0, 80)));
        }
      } catch {
        // ignore
      }
    },
    [uid]
  );

  const communities = useMemo(() => {
    const map = new Map<string, Community>();
    [...publicCommunities, ...ownedCommunities, ...joinedPrivateCommunities].forEach((c) => {
      if (c && c.communityId) {
        map.set(c.communityId, c);
      }
    });
    if (officialCommunity) {
      map.set(officialCommunity.communityId, officialCommunity);
    }
    return Array.from(map.values());
  }, [publicCommunities, ownedCommunities, joinedPrivateCommunities, officialCommunity]);

  const selectedCommunity = useMemo(
    () => communities.find((c) => c.communityId === selectedCommunityId) || null,
    [communities, selectedCommunityId]
  );

  const selectedRole = selectedCommunityId ? myRolesByCommunity[selectedCommunityId] : undefined;
  const mySelectedMember = selectedMembers.find((m) => m.userId === uid);
  const isStaffSelected =
    selectedRole === 'owner' ||
    selectedRole === 'admin' ||
    selectedRole === 'moderator' ||
    (Boolean(selectedCommunity) && selectedCommunity?.ownerId === uid);

  const canManageClientInbox = Boolean(
    selectedCommunity &&
      (selectedCommunity.ownerId === uid ||
        selectedRole === 'owner' ||
        selectedRole === 'admin' ||
        (selectedRole === 'moderator' && Boolean(mySelectedMember?.canReplyClients)))
  );

  // Deep link handler: ?community=@handle
  useEffect(() => {
    if (!authReady || !uid || resolvedDeepLinkRef.current) return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawParam = params.get('community');
    if (!rawParam) return;

    resolvedDeepLinkRef.current = true;
    const normalized = normalizeCommunityHandle(rawParam);
    if (!normalized) return;

    let cancelled = false;
    const resolveLink = async () => {
      try {
        let targetId =
          communities.find((c) => c.handle.toLowerCase() === normalized)?.communityId || '';

        if (!targetId) {
          const handleSnap = await getDoc(doc(db, 'community_handles', normalized));
          if (handleSnap.exists()) {
            targetId = String(handleSnap.data()?.communityId || '');
            if (targetId) {
              const commSnap = await getDoc(doc(db, 'communities', targetId));
              if (commSnap.exists()) {
                const commData = commSnap.data() as Community;
                setJoinedPrivateCommunities((prev) =>
                  prev.some((c) => c.communityId === commData.communityId)
                    ? prev
                    : [...prev, commData]
                );
              }
            }
          }
        }

        if (!cancelled && targetId) {
          setSelectedCommunityId(targetId);
          window.dispatchEvent(new CustomEvent('mender:open-community', { detail: targetId }));
        }

        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete('community');
        window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
      } catch {
        // ignore deep-link resolution failure
      }
    };

    void resolveLink();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid, communities]);

  // Real-time listeners for selected Community page
  useEffect(() => {
    if (!authReady || !uid || !selectedCommunityId) {
      setSelectedPosts([]);
      setSelectedFolders([]);
      setSelectedMembers([]);
      setSelectedJoinRequests([]);
      setSelectedAuditLogs([]);
      return;
    }

    setLoadingDetails(true);

    const postsQ = query(
      collection(db, 'communities', selectedCommunityId, 'posts'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const unsubPosts = onSnapshot(
      postsQ,
      (snap) => {
        setSelectedPosts(snap.docs.map((d) => d.data() as CommunityPost));
        setLoadingDetails(false);
      },
      (err) => {
        setLoadingDetails(false);
        if (!isRecoverableFirestoreWatchError(err)) {
          try {
            handleFirestoreError(err, OperationType.LIST, `communities/${selectedCommunityId}/posts`);
          } catch {
            // logged by handleFirestoreError
          }
        }
      }
    );

    const foldersQ = query(
      collection(db, 'communities', selectedCommunityId, 'folders'),
      orderBy('order', 'asc')
    );
    const unsubFolders = onSnapshot(
      foldersQ,
      (snap) => {
        setSelectedFolders(
          snap.docs
            .map((d) => d.data() as CommunityFolder)
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        );
      },
      (err) => {
        if (!isRecoverableFirestoreWatchError(err)) {
          try {
            handleFirestoreError(
              err,
              OperationType.LIST,
              `communities/${selectedCommunityId}/folders`
            );
          } catch {
            // logged by handleFirestoreError
          }
        }
      }
    );

    const membersQ = query(
      collection(db, 'communities', selectedCommunityId, 'members'),
      limit(100)
    );
    const unsubMembers = onSnapshot(
      membersQ,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as CommunityMember);
        setSelectedMembers(list);
        const me = list.find((m) => m.userId === uid);
        if (me) {
          setMyRolesByCommunity((prev) => ({ ...prev, [selectedCommunityId]: me.role }));
        }
      },
      () => {}
    );

    let unsubRequests: (() => void) | undefined;
    let unsubLogs: (() => void) | undefined;
    let stopRelayRequests = false;

    if (isStaffSelected) {
      const localInitial = readLocalCommRequests(selectedCommunityId);
      if (localInitial.length > 0) {
        setSelectedJoinRequests((prev) => mergeCommRequests(prev, localInitial));
      }

      const reqQ = query(
        collection(db, 'communities', selectedCommunityId, 'join_requests'),
        limit(40)
      );
      unsubRequests = onSnapshot(
        reqQ,
        (snap) => {
          const fsReqs = snap.docs.map((d) => d.data() as CommunityJoinRequest);
          const localReqs = readLocalCommRequests(selectedCommunityId);
          setSelectedJoinRequests(mergeCommRequests(localReqs, fsReqs));
        },
        () => {}
      );

      void relayReadCollection<CommunityJoinRequest>(
        `communities/${selectedCommunityId}/join_requests`,
        40
      )
        .then((relayReqs) => {
          if (stopRelayRequests || relayReqs.length === 0) return;
          const localReqs = readLocalCommRequests(selectedCommunityId);
          setSelectedJoinRequests((prev) => mergeCommRequests(prev, localReqs, relayReqs));
        })
        .catch(() => {});

      const logsQ = query(
        collection(db, 'communities', selectedCommunityId, 'audit_logs'),
        orderBy('createdAt', 'desc'),
        limit(50)
      );
      unsubLogs = onSnapshot(
        logsQ,
        (snap) => {
          setSelectedAuditLogs(snap.docs.map((d) => d.data() as CommunityAuditLog));
        },
        () => {}
      );
    } else {
      setSelectedJoinRequests([]);
      setSelectedAuditLogs([]);
    }

    let unsubClientThreads: (() => void) | undefined;
    let unsubMyClientThread: (() => void) | undefined;

    if (canManageClientInbox) {
      const threadsQ = query(
        collection(db, 'communities', selectedCommunityId, 'client_threads'),
        where('communityId', '==', selectedCommunityId),
        limit(100)
      );
      unsubClientThreads = onSnapshot(
        threadsQ,
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as CommunityClientThread)
            .sort((a, b) => {
              const msA = (a.updatedAt?.seconds || 0) * 1000;
              const msB = (b.updatedAt?.seconds || 0) * 1000;
              return msB - msA;
            });
          setClientThreads(list);
        },
        () => {}
      );
    } else {
      setClientThreads([]);
    }

    unsubMyClientThread = onSnapshot(
      doc(db, 'communities', selectedCommunityId, 'client_threads', uid),
      (snap) => {
        if (snap.exists()) {
          setMyClientThread(snap.data() as CommunityClientThread);
        } else {
          setMyClientThread(null);
        }
      },
      () => {}
    );

    const handleRefreshSelected = () => {
      void Promise.all([
        getDocs(postsQ).catch(() => null),
        getDocs(foldersQ).catch(() => null),
      ]).then(([pSnap, fSnap]) => {
        if (pSnap) {
          setSelectedPosts(pSnap.docs.map((d) => d.data() as CommunityPost));
        }
        if (fSnap) {
          setSelectedFolders(
            fSnap.docs
              .map((d) => d.data() as CommunityFolder)
              .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          );
        }
      });
    };
    window.addEventListener('mender:app-refreshed', handleRefreshSelected);

    return () => {
      stopRelayRequests = true;
      window.removeEventListener('mender:app-refreshed', handleRefreshSelected);
      unsubPosts();
      unsubFolders();
      unsubMembers();
      unsubRequests?.();
      unsubLogs?.();
      unsubClientThreads?.();
      unsubMyClientThread?.();
    };
  }, [authReady, uid, selectedCommunityId, isStaffSelected, canManageClientInbox]);

  useEffect(() => {
    if (!authReady || !uid || !selectedCommunityId || !activeClientThreadId) {
      setActiveClientMessages([]);
      return;
    }
    const msgsQ = query(
      collection(db, 'communities', selectedCommunityId, 'client_threads', activeClientThreadId, 'messages'),
      where('communityId', '==', selectedCommunityId),
      where('threadId', '==', activeClientThreadId),
      limit(200)
    );
    const unsub = onSnapshot(
      msgsQ,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as CommunityClientMessage)
          .sort((a, b) => {
            const msA = getTimestampMs(a.createdAt, a.messageId);
            const msB = getTimestampMs(b.createdAt, b.messageId);
            if (msA !== msB) return msA - msB;
            return a.messageId.localeCompare(b.messageId);
          });
        setActiveClientMessages(list);
      },
      () => {}
    );

    let active = true;
    let relayTimer: number | null = null;
    const pollRelay = async () => {
      if (!active) return;
      const relayDocs = await relayReadCollection<CommunityClientMessage>(
        `communities/${selectedCommunityId}/client_threads/${activeClientThreadId}/messages`,
        200
      );
      if (!active || relayDocs.length === 0) return;
      setActiveClientMessages((prev) => {
        const map = new Map<string, CommunityClientMessage>();
        prev.forEach((m) => map.set(m.messageId, m));
        relayDocs.forEach((m) => {
          if (m?.messageId) map.set(m.messageId, m);
        });
        return Array.from(map.values()).sort((a, b) => {
          const msA = getTimestampMs(a.createdAt, a.messageId);
          const msB = getTimestampMs(b.createdAt, b.messageId);
          if (msA !== msB) return msA - msB;
          return a.messageId.localeCompare(b.messageId);
        });
      });
    };
    const syncMode = (mode: 'firebase' | 'server_failover') => {
      if (mode === 'server_failover') {
        void pollRelay();
        if (relayTimer === null) relayTimer = window.setInterval(() => void pollRelay(), 2200);
      } else if (relayTimer !== null) {
        window.clearInterval(relayTimer);
        relayTimer = null;
      }
    };
    syncMode(getBackendMode());
    const unsubMode = subscribeBackendMode(syncMode);

    return () => {
      active = false;
      unsubMode();
      if (relayTimer !== null) window.clearInterval(relayTimer);
      unsub();
    };
  }, [authReady, uid, selectedCommunityId, activeClientThreadId]);

  const communitiesById = useMemo(() => {
    const map = new Map<string, Community>();
    communities.forEach((c) => map.set(c.communityId, c));
    return map;
  }, [communities]);

  const communitiesByIdRef = useRef<Map<string, Community>>(communitiesById);
  communitiesByIdRef.current = communitiesById;

  const threadStableMetaRef = useRef<
    Record<
      string,
      {
        sortMs: number;
        updatedAt: any;
        msgSig: string;
      }
    >
  >({});

  const manageableCommunityIdsKey = useMemo(() => {
    const ids = Object.entries(myClientAccessByCommunity)
      .filter(([, allowed]) => Boolean(allowed))
      .map(([cid]) => cid);
    ownedCommunities.forEach((c) => {
      if (c.communityId && !ids.includes(c.communityId)) ids.push(c.communityId);
    });
    return Array.from(new Set(ids)).sort().join('|');
  }, [myClientAccessByCommunity, ownedCommunities]);

  const parsedActiveDialog = useMemo(
    () => parseClientDialogId(activeClientDialogId),
    [activeClientDialogId]
  );

  const clientListenerCommIdsKey = useMemo(() => {
    const manageableSet = new Set(
      manageableCommunityIdsKey ? manageableCommunityIdsKey.split('|') : []
    );
    const ids = new Set<string>(knownClientThreadCommIds);
    if (selectedCommunityId && !manageableSet.has(selectedCommunityId)) {
      ids.add(selectedCommunityId);
    }
    if (
      parsedActiveDialog &&
      parsedActiveDialog.clientId === uid &&
      !manageableSet.has(parsedActiveDialog.communityId)
    ) {
      ids.add(parsedActiveDialog.communityId);
    }
    return Array.from(ids).filter(Boolean).sort().join('|');
  }, [
    knownClientThreadCommIds,
    selectedCommunityId,
    parsedActiveDialog,
    uid,
    manageableCommunityIdsKey,
  ]);

  const notifyIncomingClientMessage = useCallback(
    (payload: {
      dialogId: string;
      title: string;
      body: string;
    }) => {
      const prefs = notifPrefsRef.current;
      if (!prefs.notificationsEnabled) return;
      const isFocusedAndOpen =
        activeClientDialogIdRef.current === payload.dialogId &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible';
      if (isFocusedAndOpen) return;

      if (prefs.soundEnabled) {
        playNotificationTone(prefs.notificationToneId, uid);
      }
      void showBrowserOrNativeNotification({
        title: payload.title,
        body: payload.body,
        chatId: payload.dialogId,
        silent: !prefs.soundEnabled,
        tag: payload.dialogId,
      });
    },
    [uid]
  );

  // Global real-time listeners for all staff-manageable client queues
  useEffect(() => {
    if (!authReady || !uid) {
      setStaffThreadsByCommunity({});
      return;
    }
    const commIds = manageableCommunityIdsKey ? manageableCommunityIdsKey.split('|') : [];
    if (commIds.length === 0) {
      setStaffThreadsByCommunity({});
      return;
    }

    const activeSet = new Set(commIds);
    setStaffThreadsByCommunity((prev) => {
      const next: Record<string, CommunityClientThread[]> = {};
      for (const cid of Object.keys(prev)) {
        if (activeSet.has(cid)) next[cid] = prev[cid];
      }
      return next;
    });

    const unsubs = commIds.map((cid) => {
      const threadsQ = query(
        collection(db, 'communities', cid, 'client_threads'),
        where('communityId', '==', cid),
        limit(100)
      );
      return onSnapshot(
        threadsQ,
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as CommunityClientThread)
            .sort((a, b) => {
              const diff = getTimestampMs(b.updatedAt) - getTimestampMs(a.updatedAt);
              return diff !== 0 ? diff : (a.clientId || '').localeCompare(b.clientId || '');
            });

          const baselineReady = staffBaselineInitRef.current.has(cid);
          if (!baselineReady) {
            list.forEach((t) => {
              const dId = buildClientDialogId(cid, t.clientId);
              prevUnreadByDialogRef.current.set(dId, t.unreadByStaffCount || 0);
            });
            staffBaselineInitRef.current.add(cid);
          } else {
            const commName = communitiesByIdRef.current.get(cid)?.name || 'Сообщество';
            list.forEach((t) => {
              const dId = buildClientDialogId(cid, t.clientId);
              const prevUnread = prevUnreadByDialogRef.current.get(dId) ?? 0;
              const nextUnread = t.unreadByStaffCount || 0;
              prevUnreadByDialogRef.current.set(dId, nextUnread);
              if (nextUnread > prevUnread && t.lastMessageSenderId !== uid) {
                notifyIncomingClientMessage({
                  dialogId: dId,
                  title: `${t.clientName || 'Клиент'} · ${commName}`,
                  body: t.lastMessageText || 'Новое сообщение от клиента',
                });
              }
            });
          }

          setStaffThreadsByCommunity((prev) => ({
            ...prev,
            [cid]: list,
          }));
        },
        () => {}
      );
    });

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid, manageableCommunityIdsKey, notifyIncomingClientMessage]);

  // Global real-time listeners for user's own client threads across communities
  useEffect(() => {
    if (!authReady || !uid) {
      setMyClientThreadsByCommunity({});
      return;
    }
    const commIds = clientListenerCommIdsKey ? clientListenerCommIdsKey.split('|') : [];
    if (commIds.length === 0) {
      setMyClientThreadsByCommunity({});
      return;
    }

    const activeSet = new Set(commIds);
    setMyClientThreadsByCommunity((prev) => {
      const next: Record<string, CommunityClientThread> = {};
      for (const cid of Object.keys(prev)) {
        if (activeSet.has(cid)) next[cid] = prev[cid];
      }
      return next;
    });

    const unsubs = commIds.map((cid) =>
      onSnapshot(
        doc(db, 'communities', cid, 'client_threads', uid),
        (snap) => {
          const dId = buildClientDialogId(cid, uid);
          const baselineReady = clientBaselineInitRef.current.has(cid);
          if (snap.exists()) {
            const thread = snap.data() as CommunityClientThread;
            const nextUnread = thread.unreadByClientCount || 0;
            if (!baselineReady) {
              prevUnreadByDialogRef.current.set(dId, nextUnread);
              clientBaselineInitRef.current.add(cid);
            } else {
              const prevUnread = prevUnreadByDialogRef.current.get(dId) ?? 0;
              prevUnreadByDialogRef.current.set(dId, nextUnread);
              if (nextUnread > prevUnread && thread.lastMessageSenderId !== uid) {
                const commName = communitiesByIdRef.current.get(cid)?.name || 'Сообщество';
                notifyIncomingClientMessage({
                  dialogId: dId,
                  title: `${commName}${thread.lastStaffResponderName ? ` (${thread.lastStaffResponderName})` : ''}`,
                  body: thread.lastMessageText || 'Новый ответ сообщества',
                });
              }
            }
            setMyClientThreadsByCommunity((prev) => ({
              ...prev,
              [cid]: thread,
            }));
          } else {
            if (!baselineReady) {
              prevUnreadByDialogRef.current.set(dId, 0);
              clientBaselineInitRef.current.add(cid);
            }
            setMyClientThreadsByCommunity((prev) => {
              if (!prev[cid]) return prev;
              const next = { ...prev };
              delete next[cid];
              return next;
            });
          }
        },
        () => {}
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid, clientListenerCommIdsKey, notifyIncomingClientMessage]);

  // Unified sorted list of all client dialogs visible inside Чаты
  const allClientDialogs = useMemo<ClientDialogSummary[]>(() => {
    const map = new Map<string, ClientDialogSummary>();

    const resolveStableThreadTiming = (dialogId: string, thread: CommunityClientThread) => {
      const rawUpdatedMs = getTimestampMs(thread.updatedAt);
      const fallbackCreatedMs = getTimestampMs(thread.createdAt);
      const msgSig = `${thread.lastMessageText || ''}|${thread.lastMessageType || ''}|${thread.lastMessageSenderId || ''}`;
      const prev = threadStableMetaRef.current[dialogId];

      let sortMs = rawUpdatedMs || fallbackCreatedMs;
      let updatedAt = thread.updatedAt;

      if (prev) {
        if (rawUpdatedMs === 0) {
          sortMs = msgSig !== prev.msgSig ? Math.max(prev.sortMs, Date.now()) : prev.sortMs;
          updatedAt =
            msgSig !== prev.msgSig ? { seconds: Math.floor(sortMs / 1000) } : prev.updatedAt;
        } else if (msgSig === prev.msgSig) {
          // Read-receipt or open/close status update without a new message must not jump the dialog
          sortMs = prev.sortMs;
          updatedAt = prev.updatedAt;
        }
      }

      threadStableMetaRef.current[dialogId] = {
        sortMs,
        updatedAt,
        msgSig,
      };
      return { sortMs, updatedAt };
    };

    Object.entries(staffThreadsByCommunity).forEach(([cid, list]) => {
      const comm = communitiesById.get(cid) || null;
      list.forEach((thread) => {
        const dialogId = buildClientDialogId(cid, thread.clientId);
        const { sortMs, updatedAt } = resolveStableThreadTiming(dialogId, thread);
        map.set(dialogId, {
          dialogId,
          communityId: cid,
          clientId: thread.clientId,
          viewerRole: 'staff',
          community: comm,
          thread,
          title: thread.clientName || 'Клиент',
          subtitle: `${thread.clientUsername ? `@${thread.clientUsername} · ` : ''}${comm?.name || 'Сообщество'}`,
          avatarUrl: thread.clientAvatar || '',
          unreadCount: thread.unreadByStaffCount || 0,
          status: thread.status === 'closed' ? 'closed' : 'open',
          lastMessageText: thread.lastMessageText || '',
          lastMessageSenderId: thread.lastMessageSenderId || '',
          lastStaffResponderName: thread.lastStaffResponderName,
          updatedAt,
          updatedAtMs: sortMs,
        });
      });
    });

    Object.entries(myClientThreadsByCommunity).forEach(([cid, thread]) => {
      const dialogId = buildClientDialogId(cid, uid);
      if (map.has(dialogId)) return;
      const comm = communitiesById.get(cid) || null;
      const { sortMs, updatedAt } = resolveStableThreadTiming(dialogId, thread);
      map.set(dialogId, {
        dialogId,
        communityId: cid,
        clientId: uid,
        viewerRole: 'client',
        community: comm,
        thread,
        title: comm?.name || 'Сообщество',
        subtitle: comm?.handle ? `@${comm.handle} · Обращение` : 'Обращение в сообщество',
        avatarUrl: comm?.avatarUrl || '',
        unreadCount: thread.unreadByClientCount || 0,
        status: thread.status === 'closed' ? 'closed' : 'open',
        lastMessageText: thread.lastMessageText || '',
        lastMessageSenderId: thread.lastMessageSenderId || '',
        lastStaffResponderName: thread.lastStaffResponderName,
        updatedAt,
        updatedAtMs: sortMs,
      });
    });

    return Array.from(map.values()).sort((a, b) => {
      const diff = b.updatedAtMs - a.updatedAtMs;
      return diff !== 0 ? diff : a.dialogId.localeCompare(b.dialogId);
    });
  }, [staffThreadsByCommunity, myClientThreadsByCommunity, communitiesById, uid]);

  const totalClientUnreadCount = useMemo(
    () => allClientDialogs.reduce((sum, d) => sum + (d.unreadCount || 0), 0),
    [allClientDialogs]
  );

  const activeClientDialog = useMemo<ClientDialogSummary | null>(() => {
    if (!activeClientDialogId || !parsedActiveDialog) return null;
    const existing = allClientDialogs.find((d) => d.dialogId === activeClientDialogId);
    if (existing) return existing;

    const comm = communitiesById.get(parsedActiveDialog.communityId) || null;
    const isStaffViewer =
      Boolean(myClientAccessByCommunity[parsedActiveDialog.communityId]) ||
      (Boolean(comm) && comm?.ownerId === uid);
    const viewerRole: 'staff' | 'client' =
      isStaffViewer && parsedActiveDialog.clientId !== uid ? 'staff' : 'client';

    return {
      dialogId: activeClientDialogId,
      communityId: parsedActiveDialog.communityId,
      clientId: parsedActiveDialog.clientId,
      viewerRole,
      community: comm,
      thread: null,
      title: viewerRole === 'staff' ? 'Клиент' : comm?.name || 'Сообщество',
      subtitle:
        viewerRole === 'staff'
          ? comm?.name || 'Обращение клиента'
          : comm?.handle
          ? `@${comm.handle} · Новое обращение`
          : 'Новое обращение в сообщество',
      avatarUrl: viewerRole === 'staff' ? '' : comm?.avatarUrl || '',
      unreadCount: 0,
      status: 'open',
      lastMessageText: '',
      lastMessageSenderId: '',
      updatedAtMs: 0,
    };
  }, [
    activeClientDialogId,
    parsedActiveDialog,
    allClientDialogs,
    communitiesById,
    myClientAccessByCommunity,
    uid,
  ]);

  // Real-time chronological messages for the open client dialog inside Чаты
  useEffect(() => {
    if (!authReady || !uid || !parsedActiveDialog) {
      setActiveClientDialogMessages([]);
      return;
    }
    const { communityId, clientId } = parsedActiveDialog;
    const msgsQ = query(
      collection(db, 'communities', communityId, 'client_threads', clientId, 'messages'),
      where('communityId', '==', communityId),
      where('threadId', '==', clientId),
      limit(200)
    );
    const unsub = onSnapshot(
      msgsQ,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as CommunityClientMessage)
          .sort((a, b) => {
            const msA = getTimestampMs(a.createdAt, a.messageId);
            const msB = getTimestampMs(b.createdAt, b.messageId);
            if (msA !== msB) return msA - msB;
            return a.messageId.localeCompare(b.messageId);
          });
        setActiveClientDialogMessages(list);
      },
      () => {}
    );

    let active = true;
    let relayTimer: number | null = null;
    const pollRelay = async () => {
      if (!active) return;
      const relayDocs = await relayReadCollection<CommunityClientMessage>(
        `communities/${communityId}/client_threads/${clientId}/messages`,
        200
      );
      if (!active || relayDocs.length === 0) return;
      setActiveClientDialogMessages((prev) => {
        const map = new Map<string, CommunityClientMessage>();
        prev.forEach((m) => map.set(m.messageId, m));
        relayDocs.forEach((m) => {
          if (m?.messageId) map.set(m.messageId, m);
        });
        return Array.from(map.values()).sort((a, b) => {
          const msA = getTimestampMs(a.createdAt, a.messageId);
          const msB = getTimestampMs(b.createdAt, b.messageId);
          if (msA !== msB) return msA - msB;
          return a.messageId.localeCompare(b.messageId);
        });
      });
    };
    const syncMode = (mode: 'firebase' | 'server_failover') => {
      if (mode === 'server_failover') {
        void pollRelay();
        if (relayTimer === null) relayTimer = window.setInterval(() => void pollRelay(), 2200);
      } else if (relayTimer !== null) {
        window.clearInterval(relayTimer);
        relayTimer = null;
      }
    };
    syncMode(getBackendMode());
    const unsubMode = subscribeBackendMode(syncMode);

    return () => {
      active = false;
      unsubMode();
      if (relayTimer !== null) window.clearInterval(relayTimer);
      unsub();
    };
  }, [authReady, uid, parsedActiveDialog?.communityId, parsedActiveDialog?.clientId]);

  const appendAuditLog = useCallback(
    async (communityId: string, action: string, targetId: string, details: string) => {
      if (!uid || !profile) return;
      try {
        const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(doc(db, 'communities', communityId, 'audit_logs', logId), {
          logId,
          communityId,
          actorId: uid,
          actorName: profile.displayName || 'Модератор',
          action,
          targetId,
          details: details.slice(0, 500),
          createdAt: serverTimestamp(),
        });
      } catch {
        // non-blocking audit log write
      }
    },
    [uid, profile]
  );

  const checkHandleAvailable = useCallback(async (rawHandle: string): Promise<HandleCheckResult> => {
    const normalizedHandle = normalizeCommunityHandle(rawHandle);
    const localValidation = validateCommunityHandleAndName('Сообщество', normalizedHandle);
    if (!localValidation.ok) {
      return {
        available: false,
        normalizedHandle,
        reason: localValidation.error,
      };
    }

    try {
      const handleSnap = await getDoc(doc(db, 'community_handles', normalizedHandle));
      if (handleSnap.exists()) {
        return {
          available: false,
          normalizedHandle,
          reason: 'Этот @адрес уже занят другим сообществом.',
        };
      }
    } catch {
      // continue to server check
    }

    try {
      const res = await fetch(
        resolveApiUrl(`/api/communities/check-handle?handle=${encodeURIComponent(normalizedHandle)}`)
      );
      const data = await res.json();
      return {
        available: Boolean(data.available),
        normalizedHandle: data.normalizedHandle || normalizedHandle,
        reason: data.reason || data.error,
      };
    } catch {
      return { available: true, normalizedHandle };
    }
  }, []);

  const createCommunity = useCallback(
    async (input: CreateCommunityInput): Promise<Community> => {
      if (!firebaseUser || !profile) {
        throw new Error('Для создания сообщества необходимо войти в аккаунт.');
      }

      const validation = validateCommunityHandleAndName(input.name, input.handle);
      if (!validation.ok) {
        throw new Error(validation.error || 'Некорректное название или @адрес сообщества.');
      }

      const category = categories.find((c) => c.id === input.categoryId);
      if (!category) {
        throw new Error('Выберите корректную категорию сообщества.');
      }

      let avatarUrl = (input.avatarUrl || '').trim();
      let coverUrl = (input.coverUrl || '').trim();

      if (input.avatarFile) {
        const uploaded = await uploadMediaFile(
          input.avatarFile,
          firebaseUser.uid,
          'communities',
          input.avatarFile.name,
          1900
        );
        if (uploaded.length <= 2000) avatarUrl = uploaded;
      }

      if (input.coverFile) {
        const uploaded = await uploadMediaFile(
          input.coverFile,
          firebaseUser.uid,
          'communities',
          input.coverFile.name,
          1900
        );
        if (uploaded.length <= 2000) coverUrl = uploaded;
      }

      const idToken =
        'getIdToken' in firebaseUser && typeof firebaseUser.getIdToken === 'function'
          ? await firebaseUser.getIdToken()
          : '';
      if (!idToken) {
        throw new Error('Для создания сообщества требуется облачная авторизация Mender.');
      }
      const apiRes = await fetch(resolveApiUrl('/api/communities/create'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          name: validation.cleanName,
          handle: validation.normalizedHandle,
          description: input.description,
          categoryId: category.id,
          avatarUrl,
          coverUrl,
          visibility: input.visibility,
          postingPolicy: input.postingPolicy,
          invitePolicy: input.invitePolicy,
          clientMessagingPolicy: input.clientMessagingPolicy || 'all',
          preModerationEnabled: input.preModerationEnabled,
          commentsEnabled: input.commentsEnabled,
          reactionsEnabled: input.reactionsEnabled,
          rulesText: input.rulesText,
          ownerName: profile.displayName,
          ownerUsername: profile.username,
          ownerAvatar: profile.avatarUrl,
        }),
      });

      const apiData = await apiRes.json().catch(() => ({}));
      if (!apiRes.ok) {
        throw new Error(apiData?.error || 'Не удалось создать сообщество.');
      }

      if (apiData.mode === 'server' && apiData.community) {
        const created = apiData.community as Community;
        rememberCommunityId(created.communityId);
        setMyRolesByCommunity((prev) => ({ ...prev, [created.communityId]: 'owner' }));
        return created;
      }

      // client_commit fallback guarded atomically by firestore.rules
      const payload = apiData.communityPayload || {};
      const communityId =
        String(payload.communityId || '') ||
        `comm_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      const handleRef = doc(db, 'community_handles', validation.normalizedHandle);
      const handleSnap = await getDoc(handleRef);
      if (handleSnap.exists()) {
        throw new Error('Этот @адрес уже занят другим сообществом.');
      }

      const communityDoc: Community = {
        communityId,
        name: validation.cleanName,
        handle: validation.normalizedHandle,
        description: input.description.trim().slice(0, 600),
        avatarUrl: avatarUrl.slice(0, 2000),
        coverUrl: coverUrl.slice(0, 2000),
        categoryId: category.id,
        categoryName: category.name,
        visibility: input.visibility,
        postingPolicy: input.postingPolicy,
        invitePolicy: input.invitePolicy,
        clientMessagingPolicy: input.clientMessagingPolicy || 'all',
        preModerationEnabled: input.preModerationEnabled,
        commentsEnabled: input.commentsEnabled,
        reactionsEnabled: input.reactionsEnabled,
        rulesText: input.rulesText.trim().slice(0, 4000),
        ownerId: firebaseUser.uid,
        ownerName: (profile.displayName || 'Пользователь Mender').trim().slice(0, 80) || 'Пользователь Mender',
        ownerUsername: (profile.username || 'user').trim().slice(0, 40) || 'user',
        membersCount: 1,
        postsCount: 0,
        isVerified: false,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(handleRef, {
        handle: validation.normalizedHandle,
        communityId,
        ownerId: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'communities', communityId), communityDoc);
      batch.set(doc(db, 'communities', communityId, 'members', firebaseUser.uid), {
        communityId,
        userId: firebaseUser.uid,
        displayName: (profile.displayName || 'Пользователь Mender').trim().slice(0, 80) || 'Пользователь Mender',
        username: (profile.username || 'user').trim().slice(0, 40) || 'user',
        avatarUrl: profile.avatarUrl && profile.avatarUrl.length <= 2000 ? profile.avatarUrl : '',
        role: 'owner',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      await appendAuditLog(
        communityId,
        'community_created',
        communityId,
        `Создано сообщество @${validation.normalizedHandle}`
      );

      rememberCommunityId(communityId);
      setMyRolesByCommunity((prev) => ({ ...prev, [communityId]: 'owner' }));
      return communityDoc;
    },
    [firebaseUser, profile, categories, rememberCommunityId, appendAuditLog]
  );

  const deleteCommunity = useCallback(
    async (communityId: string) => {
      if (!firebaseUser) {
        throw new Error('Требуется авторизация.');
      }
      const target = communities.find((c) => c.communityId === communityId);
      if (!target || target.ownerId !== firebaseUser.uid) {
        throw new Error('Удалить сообщество может только его владелец.');
      }

      const batch = writeBatch(db);
      if (target.handle) {
        batch.delete(doc(db, 'community_handles', target.handle));
      }
      batch.delete(doc(db, 'communities', communityId));
      await batch.commit();

      setSelectedCommunityId((prev) => (prev === communityId ? null : prev));
      setMyRolesByCommunity((prev) => {
        const next = { ...prev };
        delete next[communityId];
        return next;
      });
    },
    [firebaseUser, communities]
  );

  const requestJoinCommunity = useCallback(
    async (communityId: string, message = '') => {
      if (!firebaseUser) {
        throw new Error('Войдите в аккаунт, чтобы подать заявку.');
      }
      const safeName =
        (profile?.displayName || firebaseUser.displayName || 'Пользователь Mender')
          .trim()
          .slice(0, 80) || 'Пользователь Mender';
      const safeUsername = (profile?.username || 'user').trim().slice(0, 40) || 'user';
      const safeAvatar =
        profile?.avatarUrl && profile.avatarUrl.length <= 2000 ? profile.avatarUrl : '';
      const cleanMessage = message.trim().slice(0, 300);
      const nowSec = Math.floor(Date.now() / 1000);

      const localReq: CommunityJoinRequest = {
        requestId: firebaseUser.uid,
        communityId,
        userId: firebaseUser.uid,
        displayName: safeName,
        username: safeUsername,
        avatarUrl: safeAvatar,
        message: cleanMessage,
        status: 'pending',
        createdAt: { seconds: nowSec },
        updatedAt: { seconds: nowSec },
      };

      const relayReqPayload = {
        ...localReq,
        createdAt: '__SERVER_TIMESTAMP__',
        updatedAt: '__SERVER_TIMESTAMP__',
      };

      const canUseFirestore =
        !isLocalModeEnabled() && Boolean(auth.currentUser) && getBackendMode() !== 'server_failover';

      if (canUseFirestore) {
        const reqRef = doc(db, 'communities', communityId, 'join_requests', firebaseUser.uid);
        try {
          const existingReq = await Promise.race([
            getDoc(reqRef).catch(() => null),
            new Promise<null>((res) => setTimeout(() => res(null), 6000)),
          ]);
          if (existingReq?.exists()) {
            const prevStatus = (existingReq.data() as CommunityJoinRequest).status;
            if (prevStatus === 'pending') {
              upsertLocalCommRequest(communityId, localReq);
              rememberCommunityId(communityId);
              setMyPendingRequestsByCommunity((prev) => ({ ...prev, [communityId]: true }));
              return;
            }
            await deleteDoc(reqRef).catch(() => {});
          }

          await Promise.race([
            setDoc(reqRef, {
              requestId: firebaseUser.uid,
              communityId,
              userId: firebaseUser.uid,
              displayName: safeName,
              username: safeUsername,
              avatarUrl: safeAvatar,
              message: cleanMessage,
              status: 'pending',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
            new Promise<never>((_, rej) =>
              setTimeout(() => rej(new Error('network_timeout')), 8000)
            ),
          ]);
          upsertLocalCommRequest(communityId, localReq);
          rememberCommunityId(communityId);
          setMyPendingRequestsByCommunity((prev) => ({ ...prev, [communityId]: true }));
          return;
        } catch (err) {
          if (isFirebaseDegradedError(err)) {
            markFirebaseFailure(err);
          }
          // Fall through to relay & local fallback
        }
      }

      await relayWriteBatch([
        {
          op: 'set',
          path: `communities/${communityId}/join_requests/${firebaseUser.uid}`,
          data: relayReqPayload,
        },
      ]).catch(() => false);
      upsertLocalCommRequest(communityId, localReq);
      rememberCommunityId(communityId);
      setMyPendingRequestsByCommunity((prev) => ({ ...prev, [communityId]: true }));
    },
    [firebaseUser, profile, rememberCommunityId]
  );

  const joinCommunity = useCallback(
    async (communityId: string) => {
      if (!firebaseUser) {
        throw new Error('Войдите в аккаунт, чтобы вступить в сообщество.');
      }
      const safeName =
        (profile?.displayName || firebaseUser.displayName || 'Пользователь Mender')
          .trim()
          .slice(0, 80) || 'Пользователь Mender';
      const safeUsername = (profile?.username || 'user').trim().slice(0, 40) || 'user';
      const safeAvatar =
        profile?.avatarUrl && profile.avatarUrl.length <= 2000 ? profile.avatarUrl : '';

      const memberRef = doc(db, 'communities', communityId, 'members', firebaseUser.uid);
      const existing = await getDoc(memberRef);
      if (existing.exists()) {
        const existingRole = (existing.data() as CommunityMember).role;
        rememberCommunityId(communityId);
        setMyRolesByCommunity((prev) => ({ ...prev, [communityId]: existingRole }));
        setMyPendingRequestsByCommunity((prev) => {
          if (!prev[communityId]) return prev;
          const next = { ...prev };
          delete next[communityId];
          return next;
        });
        return;
      }

      const commRef = doc(db, 'communities', communityId);
      const commSnap = await getDoc(commRef).catch(() => null);
      if (commSnap?.exists()) {
        const commData = commSnap.data() as Community;
        if (commData.visibility === 'private' && commData.ownerId !== firebaseUser.uid) {
          await requestJoinCommunity(communityId);
          return;
        }
      }

      const batch = writeBatch(db);
      batch.set(memberRef, {
        communityId,
        userId: firebaseUser.uid,
        displayName: safeName,
        username: safeUsername,
        avatarUrl: safeAvatar,
        role: 'member',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(commRef, {
        membersCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      const subRef = doc(db, 'users', firebaseUser.uid, 'subscriptions', communityId);
      void getDoc(subRef)
        .then((subSnap) => {
          if (!subSnap.exists()) {
            return setDoc(subRef, {
              subscriberId: firebaseUser.uid,
              targetId: communityId,
              targetType: 'channel',
              createdAt: serverTimestamp(),
            });
          }
          return undefined;
        })
        .catch(() => {});

      rememberCommunityId(communityId);
      setMyRolesByCommunity((prev) => ({ ...prev, [communityId]: 'member' }));
      setMyPendingRequestsByCommunity((prev) => {
        if (!prev[communityId]) return prev;
        const next = { ...prev };
        delete next[communityId];
        return next;
      });
    },
    [firebaseUser, profile, rememberCommunityId, requestJoinCommunity]
  );

  const leaveCommunity = useCallback(
    async (communityId: string) => {
      if (!firebaseUser) return;
      if (myRolesByCommunity[communityId] === 'owner') {
        throw new Error('Владелец не может покинуть своё сообщество.');
      }

      const memberRef = doc(db, 'communities', communityId, 'members', firebaseUser.uid);
      const mSnap = await getDoc(memberRef);
      if (!mSnap.exists()) {
        setMyRolesByCommunity((prev) => {
          const next = { ...prev };
          delete next[communityId];
          return next;
        });
        return;
      }

      const commRef = doc(db, 'communities', communityId);
      const subRef = doc(db, 'users', firebaseUser.uid, 'subscriptions', communityId);
      const [commSnap, subSnap] = await Promise.all([
        getDoc(commRef),
        getDoc(subRef).catch(() => null),
      ]);
      const currentMembersCount = Number(commSnap.data()?.membersCount || 1);

      const batch = writeBatch(db);
      batch.delete(memberRef);
      if (currentMembersCount > 1) {
        batch.update(commRef, {
          membersCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
      }
      if (subSnap?.exists()) {
        batch.delete(subRef);
      }
      await batch.commit();

      setMyRolesByCommunity((prev) => {
        const next = { ...prev };
        delete next[communityId];
        return next;
      });
    },
    [firebaseUser, myRolesByCommunity]
  );

  const reviewJoinRequest = useCallback(
    async (communityId: string, targetUserId: string, decision: 'approved' | 'rejected') => {
      if (!firebaseUser) return;
      const reqRef = doc(db, 'communities', communityId, 'join_requests', targetUserId);
      const canUseFirestore =
        !isLocalModeEnabled() && Boolean(auth.currentUser) && getBackendMode() !== 'server_failover';

      let reqData: CommunityJoinRequest | undefined =
        selectedJoinRequests.find((r) => r.userId === targetUserId) ||
        readLocalCommRequests(communityId).find((r) => r.userId === targetUserId);
      let docExistsInFirestore = false;

      if (canUseFirestore) {
        const reqSnap = await Promise.race([
          getDoc(reqRef).catch(() => null),
          new Promise<null>((res) => setTimeout(() => res(null), 6000)),
        ]);
        if (reqSnap?.exists()) {
          docExistsInFirestore = true;
          reqData = reqSnap.data() as CommunityJoinRequest;
        }
      }

      if (!reqData) {
        const relayReqs = await relayReadCollection<CommunityJoinRequest>(
          `communities/${communityId}/join_requests`,
          40
        ).catch(() => []);
        reqData = relayReqs.find((r) => r.userId === targetUserId);
      }

      if (!reqData) {
        throw new Error('Заявка на вступление не найдена или уже обработана.');
      }

      const safeDisplayName = (reqData.displayName || 'Участник').trim().slice(0, 80) || 'Участник';
      const safeUsername = (reqData.username || 'user').trim().slice(0, 40) || 'user';
      const safeAvatar =
        reqData.avatarUrl && reqData.avatarUrl.length <= 2000 ? reqData.avatarUrl : '';
      const nowSec = Math.floor(Date.now() / 1000);

      const updatedReq: CommunityJoinRequest = {
        ...reqData,
        status: decision,
        updatedAt: { seconds: nowSec },
      };

      const newMemberObj: CommunityMember = {
        communityId,
        userId: targetUserId,
        displayName: safeDisplayName,
        username: safeUsername,
        avatarUrl: safeAvatar,
        role: 'member',
        joinedAt: { seconds: nowSec },
        updatedAt: { seconds: nowSec },
      };

      const applyOptimisticReviewState = () => {
        upsertLocalCommRequest(communityId, updatedReq);
        setSelectedJoinRequests((prev) =>
          prev.map((r) => (r.userId === targetUserId ? updatedReq : r))
        );
        if (decision === 'approved') {
          setSelectedMembers((prev) => {
            if (prev.some((m) => m.userId === targetUserId)) return prev;
            return [...prev, newMemberObj];
          });
          const bumpMembers = (list: Community[]) =>
            list.map((c) =>
              c.communityId === communityId
                ? { ...c, membersCount: (c.membersCount || 0) + 1 }
                : c
            );
          setPublicCommunities(bumpMembers);
          setOwnedCommunities(bumpMembers);
          setJoinedPrivateCommunities(bumpMembers);
        }
      };

      let wroteToFirestore = false;
      if (canUseFirestore) {
        try {
          const memberRef = doc(db, 'communities', communityId, 'members', targetUserId);
          const existingMemberSnap =
            decision === 'approved'
              ? await Promise.race([
                  getDoc(memberRef).catch(() => null),
                  new Promise<null>((res) => setTimeout(() => res(null), 5000)),
                ])
              : null;

          const batch = writeBatch(db);
          let hasBatchOps = false;
          if (docExistsInFirestore) {
            batch.update(reqRef, {
              status: decision,
              updatedAt: serverTimestamp(),
            });
            hasBatchOps = true;
          }

          if (decision === 'approved') {
            if (existingMemberSnap?.exists()) {
              const prevRole = (existingMemberSnap.data() as CommunityMember)?.role;
              if (prevRole && prevRole !== 'owner' && prevRole !== 'member') {
                batch.update(memberRef, {
                  role: 'member',
                  updatedAt: serverTimestamp(),
                });
                hasBatchOps = true;
              }
            } else {
              batch.set(memberRef, {
                communityId,
                userId: targetUserId,
                displayName: safeDisplayName,
                username: safeUsername,
                avatarUrl: safeAvatar,
                role: 'member',
                joinedAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              batch.update(doc(db, 'communities', communityId), {
                membersCount: increment(1),
                updatedAt: serverTimestamp(),
              });
              hasBatchOps = true;
            }
          }

          if (hasBatchOps) {
            await Promise.race([
              batch.commit(),
              new Promise<never>((_, rej) =>
                setTimeout(() => rej(new Error('network_timeout')), 8000)
              ),
            ]);
          }
          wroteToFirestore = docExistsInFirestore || (decision === 'approved' && hasBatchOps);
        } catch (err) {
          if (isFirebaseDegradedError(err)) {
            markFirebaseFailure(err);
          } else {
            // If permission-denied on non-degraded error and relay also fails, propagate clear message below
          }
        }
      }

      if (!wroteToFirestore) {
        const currentCommunity = communities.find((c) => c.communityId === communityId);
        const relayOps: Array<{ op: 'set' | 'update'; path: string; data: Record<string, any> }> = [
          {
            op: 'set',
            path: `communities/${communityId}/join_requests/${targetUserId}`,
            data: {
              ...reqData,
              requestId: reqData.requestId || targetUserId,
              communityId,
              userId: targetUserId,
              displayName: safeDisplayName,
              username: safeUsername,
              avatarUrl: safeAvatar,
              status: decision,
              updatedAt: '__SERVER_TIMESTAMP__',
            },
          },
        ];
        if (decision === 'approved') {
          relayOps.push({
            op: 'set',
            path: `communities/${communityId}/members/${targetUserId}`,
            data: {
              communityId,
              userId: targetUserId,
              displayName: safeDisplayName,
              username: safeUsername,
              avatarUrl: safeAvatar,
              role: 'member',
              joinedAt: '__SERVER_TIMESTAMP__',
              updatedAt: '__SERVER_TIMESTAMP__',
            },
          });
          relayOps.push({
            op: 'update',
            path: `communities/${communityId}`,
            data: {
              membersCount: Math.max(1, (currentCommunity?.membersCount || 1) + 1),
              updatedAt: '__SERVER_TIMESTAMP__',
            },
          });
        }
        const relayed = await relayWriteBatch(relayOps).catch(() => false);
        if (!relayed && canUseFirestore) {
          throw new Error('Не удалось обработать заявку. Проверьте права и подключение.');
        }
      }

      applyOptimisticReviewState();
      void appendAuditLog(
        communityId,
        decision === 'approved' ? 'join_request_approved' : 'join_request_rejected',
        targetUserId,
        `${decision === 'approved' ? 'Одобрена' : 'Отклонена'} заявка @${safeUsername}`
      );
    },
    [firebaseUser, selectedJoinRequests, communities, appendAuditLog]
  );

  const createCommunityPost = useCallback(
    async (communityId: string, input: CreateCommunityPostInput): Promise<CommunityPost> => {
      if (!firebaseUser || !profile) {
        throw new Error('Войдите в аккаунт для публикации записи.');
      }
      const cleanText = input.content.trim().slice(0, 4000);
      if (!cleanText && !input.mediaFile && !input.poll) {
        throw new Error('Добавьте текст, фото/видео или опрос.');
      }

      const targetCommunity = communities.find((c) => c.communityId === communityId);
      const role = myRolesByCommunity[communityId];
      const staff =
        role === 'owner' ||
        role === 'admin' ||
        role === 'moderator' ||
        targetCommunity?.ownerId === firebaseUser.uid;

      let mediaUrl = '';
      let mediaType: 'none' | 'image' | 'video' = 'none';
      if (input.mediaFile) {
        const file = input.mediaFile;
        const isVideo = isVideoFileOrBlob(file);
        const isImage =
          !isVideo &&
          (file.type.startsWith('image/') ||
            /\.(jpe?g|png|webp|gif|bmp|heic|heif|svg)$/i.test(file.name));
        mediaType = isVideo ? 'video' : isImage ? 'image' : 'none';

        mediaUrl = await uploadMediaFile(
          file,
          firebaseUser.uid,
          'communities',
          file.name,
          850000
        );
        if (!mediaUrl || isIdbUrl(mediaUrl) || mediaUrl.startsWith('blob:')) {
          throw new StorageUploadError(
            'Не удалось загрузить медиафайл в Firebase Storage.',
            'unknown',
            true,
            'no_cloud_url'
          );
        }
      }

      const moderationStatus: 'approved' | 'pending' =
        targetCommunity?.preModerationEnabled && !staff ? 'pending' : 'approved';

      const cleanFolderId = (input.folderId || '').trim().slice(0, 128);
      const postId = `cpost_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const postDoc: CommunityPost = {
        postId,
        communityId,
        ...(cleanFolderId ? { folderId: cleanFolderId } : {}),
        authorId: firebaseUser.uid,
        authorName: profile.displayName || 'Пользователь Mender',
        authorUsername: profile.username || 'user',
        authorAvatar: profile.avatarUrl || '',
        content: cleanText,
        mediaUrl,
        mediaType,
        isPinned: false,
        isAnnouncement: Boolean(input.isAnnouncement && staff),
        moderationStatus,
        reactions: {},
        commentsCount: 0,
        ...(input.poll ? { poll: input.poll } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'communities', communityId, 'posts', postId), postDoc);
      if (moderationStatus === 'approved') {
        batch.update(doc(db, 'communities', communityId), {
          postsCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return postDoc;
    },
    [firebaseUser, profile, communities, myRolesByCommunity]
  );

  const assignPostFolder = useCallback(
    async (communityId: string, postId: string, folderId: string) => {
      if (!firebaseUser) {
        throw new Error('Войдите в аккаунт для изменения папки записи.');
      }
      const cleanFolderId = folderId.trim().slice(0, 128);
      await updateDoc(doc(db, 'communities', communityId, 'posts', postId), {
        folderId: cleanFolderId,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(
        communityId,
        'post_moved',
        postId,
        cleanFolderId ? `Запись перемещена в папку (${cleanFolderId})` : 'Запись убрана из папки'
      );
    },
    [firebaseUser, appendAuditLog]
  );

  const createCommunityFolder = useCallback(
    async (communityId: string, name: string, description = ''): Promise<CommunityFolder> => {
      if (!firebaseUser) {
        throw new Error('Требуется вход в аккаунт.');
      }
      const cleanName = name.trim().slice(0, 60);
      if (!cleanName) {
        throw new Error('Укажите название папки (от 1 до 60 символов).');
      }
      const cleanDesc = description.trim().slice(0, 200);
      const maxOrder = selectedFolders.reduce((max, f) => Math.max(max, f.order ?? 0), -1);
      const order = Math.min(1000, Math.max(0, maxOrder + 1));
      const folderId = `cfold_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const folderDoc: CommunityFolder = {
        folderId,
        communityId,
        name: cleanName,
        description: cleanDesc,
        createdBy: firebaseUser.uid,
        order,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'communities', communityId, 'folders', folderId), folderDoc);
      await appendAuditLog(
        communityId,
        'folder_created',
        folderId,
        `Создана папка «${cleanName}»`
      );
      return folderDoc;
    },
    [firebaseUser, selectedFolders, appendAuditLog]
  );

  const deleteCommunityFolder = useCallback(
    async (communityId: string, folderId: string) => {
      if (!firebaseUser) {
        throw new Error('Требуется вход в аккаунт.');
      }
      const target = selectedFolders.find((f) => f.folderId === folderId);
      await deleteDoc(doc(db, 'communities', communityId, 'folders', folderId));
      await appendAuditLog(
        communityId,
        'folder_deleted',
        folderId,
        target ? `Удалена папка «${target.name}»` : 'Удалена папка сообщества'
      );
    },
    [firebaseUser, selectedFolders, appendAuditLog]
  );

  const moderateCommunityPost = useCallback(
    async (communityId: string, postId: string, status: 'approved' | 'rejected') => {
      const postRef = doc(db, 'communities', communityId, 'posts', postId);
      const snap = await getDoc(postRef);
      if (!snap.exists()) return;
      const prevStatus = (snap.data() as CommunityPost).moderationStatus;

      const batch = writeBatch(db);
      batch.update(postRef, {
        moderationStatus: status,
        updatedAt: serverTimestamp(),
      });
      if (prevStatus !== 'approved' && status === 'approved') {
        batch.update(doc(db, 'communities', communityId), {
          postsCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      } else if (prevStatus === 'approved' && status !== 'approved') {
        batch.update(doc(db, 'communities', communityId), {
          postsCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await appendAuditLog(
        communityId,
        status === 'approved' ? 'post_approved' : 'post_rejected',
        postId,
        status === 'approved' ? 'Опубликовано после предмодерации' : 'Запись отклонена модератором'
      );
    },
    [appendAuditLog]
  );

  const togglePinCommunityPost = useCallback(
    async (communityId: string, postId: string, isPinned: boolean) => {
      await updateDoc(doc(db, 'communities', communityId, 'posts', postId), {
        isPinned,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(
        communityId,
        isPinned ? 'post_pinned' : 'post_unpinned',
        postId,
        isPinned ? 'Запись закреплена' : 'Запись откреплена'
      );
    },
    [appendAuditLog]
  );

  const deleteCommunityPost = useCallback(
    async (communityId: string, postId: string) => {
      const postRef = doc(db, 'communities', communityId, 'posts', postId);
      const snap = await getDoc(postRef);
      if (!snap.exists()) return;
      const postData = snap.data() as CommunityPost;

      const commRef = doc(db, 'communities', communityId);
      const commSnap = await getDoc(commRef);
      const currentPostsCount = Number(commSnap.data()?.postsCount || 0);

      const batch = writeBatch(db);
      batch.delete(postRef);
      if (postData.moderationStatus === 'approved' && currentPostsCount > 0) {
        batch.update(commRef, {
          postsCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await appendAuditLog(communityId, 'post_deleted', postId, 'Публикация удалена');
    },
    [appendAuditLog]
  );

  const reactToCommunityPost = useCallback(
    async (communityId: string, postId: string, emoji: string) => {
      if (!uid) return;
      const post = selectedPosts.find((p) => p.postId === postId);
      if (!post) return;
      const nextReactions: Record<string, string[]> = { ...(post.reactions || {}) };
      const currentUsers = Array.isArray(nextReactions[emoji]) ? [...nextReactions[emoji]] : [];
      const idx = currentUsers.indexOf(uid);
      if (idx >= 0) {
        currentUsers.splice(idx, 1);
      } else {
        currentUsers.push(uid);
      }
      if (currentUsers.length === 0) {
        delete nextReactions[emoji];
      } else {
        nextReactions[emoji] = currentUsers;
      }

      await updateDoc(doc(db, 'communities', communityId, 'posts', postId), {
        reactions: nextReactions,
        updatedAt: serverTimestamp(),
      });
    },
    [uid, selectedPosts]
  );

  const voteCommunityPoll = useCallback(
    async (communityId: string, postId: string, optionId: string) => {
      if (!uid) return;
      const post = selectedPosts.find((p) => p.postId === postId);
      if (!post?.poll) return;

      const nextOptions = post.poll.options.map((opt) => {
        const voters = Array.isArray(opt.voterIds) ? [...opt.voterIds] : [];
        const hasVoted = voters.includes(uid);
        if (opt.id === optionId) {
          return {
            ...opt,
            voterIds: hasVoted ? voters.filter((v) => v !== uid) : [...voters, uid],
          };
        }
        if (!post.poll!.allowsMultiple && hasVoted) {
          return {
            ...opt,
            voterIds: voters.filter((v) => v !== uid),
          };
        }
        return opt;
      });

      await updateDoc(doc(db, 'communities', communityId, 'posts', postId), {
        poll: {
          ...post.poll,
          options: nextOptions,
        },
        updatedAt: serverTimestamp(),
      });
    },
    [uid, selectedPosts]
  );

  const loadPostComments = useCallback(async (communityId: string, postId: string) => {
    const q = query(
      collection(db, 'communities', communityId, 'posts', postId, 'comments'),
      orderBy('createdAt', 'asc'),
      limit(60)
    );
    const snap = await getDocs(q);
    setCommentsByPostId((prev) => ({
      ...prev,
      [postId]: snap.docs.map((d) => d.data() as CommunityPostComment),
    }));
  }, []);

  const addCommunityComment = useCallback(
    async (communityId: string, postId: string, content: string) => {
      if (!firebaseUser || !profile) return;
      const clean = content.trim().slice(0, 1200);
      if (!clean) return;
      const commentId = `cc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const commentDoc: CommunityPostComment = {
        commentId,
        postId,
        communityId,
        authorId: firebaseUser.uid,
        authorName: profile.displayName || 'Пользователь Mender',
        authorUsername: profile.username || 'user',
        authorAvatar: profile.avatarUrl || '',
        content: clean,
        createdAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'communities', communityId, 'posts', postId, 'comments', commentId), commentDoc);
      batch.update(doc(db, 'communities', communityId, 'posts', postId), {
        commentsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      setCommentsByPostId((prev) => ({
        ...prev,
        [postId]: [...(prev[postId] || []), { ...commentDoc, createdAt: { toDate: () => new Date() } }],
      }));
    },
    [firebaseUser, profile]
  );

  const deleteCommunityComment = useCallback(
    async (communityId: string, postId: string, commentId: string) => {
      const commentRef = doc(db, 'communities', communityId, 'posts', postId, 'comments', commentId);
      const cSnap = await getDoc(commentRef);
      if (!cSnap.exists()) {
        setCommentsByPostId((prev) => ({
          ...prev,
          [postId]: (prev[postId] || []).filter((c) => c.commentId !== commentId),
        }));
        return;
      }

      const postRef = doc(db, 'communities', communityId, 'posts', postId);
      const pSnap = await getDoc(postRef);
      const currentCommentsCount = Number(pSnap.data()?.commentsCount || 0);

      const batch = writeBatch(db);
      batch.delete(commentRef);
      if (currentCommentsCount > 0) {
        batch.update(postRef, {
          commentsCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setCommentsByPostId((prev) => ({
        ...prev,
        [postId]: (prev[postId] || []).filter((c) => c.commentId !== commentId),
      }));
    },
    []
  );

  const updateCommunitySettings = useCallback(
    async (communityId: string, patch: UpdateCommunitySettingsInput) => {
      if (!firebaseUser) {
        throw new Error('Требуется авторизация.');
      }
      const nextPatch: Record<string, any> = {
        updatedAt: serverTimestamp(),
      };
      if (patch.name !== undefined) {
        const cleanName = patch.name.trim().slice(0, 80);
        if (cleanName.length < 3) {
          throw new Error('Название сообщества должно содержать минимум 3 символа.');
        }
        nextPatch.name = cleanName;
      }
      if (patch.description !== undefined) nextPatch.description = patch.description.trim().slice(0, 600);
      if (patch.avatarUrl !== undefined) nextPatch.avatarUrl = patch.avatarUrl.trim().slice(0, 2000);
      if (patch.coverUrl !== undefined) nextPatch.coverUrl = patch.coverUrl.trim().slice(0, 2000);

      if (patch.avatarFile) {
        const uploaded = await uploadMediaFile(
          patch.avatarFile,
          firebaseUser.uid,
          'communities',
          patch.avatarFile.name,
          1900
        );
        if (uploaded.length <= 2000) nextPatch.avatarUrl = uploaded;
      }
      if (patch.coverFile) {
        const uploaded = await uploadMediaFile(
          patch.coverFile,
          firebaseUser.uid,
          'communities',
          patch.coverFile.name,
          1900
        );
        if (uploaded.length <= 2000) nextPatch.coverUrl = uploaded;
      }

      if (patch.categoryId !== undefined) {
        const cat = categories.find((c) => c.id === patch.categoryId);
        if (cat) {
          nextPatch.categoryId = cat.id;
          nextPatch.categoryName = cat.name;
        }
      }
      if (patch.visibility !== undefined) nextPatch.visibility = patch.visibility;
      if (patch.postingPolicy !== undefined) nextPatch.postingPolicy = patch.postingPolicy;
      if (patch.invitePolicy !== undefined) nextPatch.invitePolicy = patch.invitePolicy;
      if (patch.clientMessagingPolicy !== undefined) {
        nextPatch.clientMessagingPolicy = patch.clientMessagingPolicy;
      }
      if (patch.preModerationEnabled !== undefined) {
        nextPatch.preModerationEnabled = patch.preModerationEnabled;
      }
      if (patch.commentsEnabled !== undefined) nextPatch.commentsEnabled = patch.commentsEnabled;
      if (patch.reactionsEnabled !== undefined) nextPatch.reactionsEnabled = patch.reactionsEnabled;
      if (patch.rulesText !== undefined) nextPatch.rulesText = patch.rulesText.trim().slice(0, 4000);
      if (patch.linkedChatId !== undefined) {
        nextPatch.linkedChatId = patch.linkedChatId ? patch.linkedChatId.trim().slice(0, 128) : '';
      }
      if (patch.linkedChatType !== undefined) nextPatch.linkedChatType = patch.linkedChatType;
      if (patch.linkedChatTitle !== undefined) {
        nextPatch.linkedChatTitle = patch.linkedChatTitle.trim().slice(0, 100);
      }

      await updateDoc(doc(db, 'communities', communityId), nextPatch);
      await appendAuditLog(
        communityId,
        'settings_updated',
        communityId,
        'Обновлены настройки или правила сообщества'
      );
    },
    [firebaseUser, categories, appendAuditLog]
  );

  const linkChatToCommunity = useCallback(
    async (
      communityId: string,
      chatId: string,
      type: 'group' | 'channel',
      title: string
    ) => {
      await updateCommunitySettings(communityId, {
        linkedChatId: chatId,
        linkedChatType: type,
        linkedChatTitle: title,
      });
      await appendAuditLog(
        communityId,
        'chat_linked',
        chatId,
        `К сообществу подключён ${type === 'channel' ? 'канал' : 'чат'}: «${title}»`
      );
    },
    [updateCommunitySettings, appendAuditLog]
  );

  const unlinkChatFromCommunity = useCallback(
    async (communityId: string) => {
      await updateCommunitySettings(communityId, {
        linkedChatId: '',
        linkedChatType: undefined,
        linkedChatTitle: '',
      });
      await appendAuditLog(
        communityId,
        'chat_unlinked',
        communityId,
        'Чат/канал отвязан от сообщества'
      );
    },
    [updateCommunitySettings, appendAuditLog]
  );

  const updateCommunityMemberRole = useCallback(
    async (
      communityId: string,
      targetUserId: string,
      role: 'admin' | 'moderator' | 'member'
    ) => {
      await updateDoc(doc(db, 'communities', communityId, 'members', targetUserId), {
        role,
        ...(role === 'admin' ? { canReplyClients: true } : role === 'member' ? { canReplyClients: false } : {}),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(
        communityId,
        'role_changed',
        targetUserId,
        `Назначена роль: ${role}`
      );
    },
    [appendAuditLog]
  );

  const updateCommunityModeratorClientAccess = useCallback(
    async (communityId: string, targetUserId: string, canReplyClients: boolean) => {
      await updateDoc(doc(db, 'communities', communityId, 'members', targetUserId), {
        canReplyClients,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(
        communityId,
        'moderator_inbox_permission',
        targetUserId,
        canReplyClients
          ? 'Разрешён доступ к разделу «Сообщения клиентов»'
          : 'Отключён доступ к разделу «Сообщения клиентов»'
      );
    },
    [appendAuditLog]
  );

  const addCommunityMemberByUsername = useCallback(
    async (
      communityId: string,
      rawUsername: string,
      role: 'admin' | 'moderator' | 'member'
    ) => {
      if (!firebaseUser) {
        throw new Error('Требуется авторизация.');
      }
      const cleanUsername = rawUsername.trim().replace(/^@+/, '').toLowerCase();
      if (cleanUsername.length < 2) {
        throw new Error('Введите @username пользователя (минимум 2 символа).');
      }

      const existingInList = selectedMembers.find(
        (m) => (m.username || '').toLowerCase() === cleanUsername
      );
      if (existingInList) {
        if (existingInList.role === 'owner' || existingInList.userId === firebaseUser.uid) {
          throw new Error('Нельзя изменить собственную роль или роль владельца.');
        }
        await updateCommunityMemberRole(communityId, existingInList.userId, role);
        return;
      }

      const usersQ = query(
        collection(db, 'users'),
        where('status', 'in', ['online', 'offline', 'busy']),
        limit(250)
      );
      const usersSnap = await getDocs(usersQ);
      const matchedUser = usersSnap.docs
        .map((d) => d.data() as UserPublic)
        .find((u) => (u.username || '').toLowerCase() === cleanUsername);

      if (!matchedUser || !matchedUser.uid) {
        throw new Error(`Пользователь @${cleanUsername} не найден.`);
      }
      if (matchedUser.uid === firebaseUser.uid) {
        throw new Error('Вы уже являетесь участником этого сообщества.');
      }

      const memberRef = doc(db, 'communities', communityId, 'members', matchedUser.uid);
      const mSnap = await getDoc(memberRef);
      if (mSnap.exists()) {
        const existingRole = (mSnap.data() as CommunityMember).role;
        if (existingRole === 'owner') {
          throw new Error('Нельзя изменить роль владельца.');
        }
        await updateCommunityMemberRole(communityId, matchedUser.uid, role);
        return;
      }

      const batch = writeBatch(db);
      batch.set(memberRef, {
        communityId,
        userId: matchedUser.uid,
        displayName: (matchedUser.displayName || matchedUser.username || 'Участник').slice(0, 80),
        username: (matchedUser.username || cleanUsername).slice(0, 40),
        avatarUrl: (matchedUser.avatarUrl || '').slice(0, 2000),
        role,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'communities', communityId), {
        membersCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      await appendAuditLog(
        communityId,
        'member_added_role',
        matchedUser.uid,
        `@${matchedUser.username} добавлен с ролью ${role}`
      );
    },
    [firebaseUser, selectedMembers, updateCommunityMemberRole, appendAuditLog]
  );

  const removeCommunityMember = useCallback(
    async (communityId: string, targetUserId: string) => {
      const memberRef = doc(db, 'communities', communityId, 'members', targetUserId);
      const mSnap = await getDoc(memberRef);
      if (!mSnap.exists()) return;

      const commRef = doc(db, 'communities', communityId);
      const commSnap = await getDoc(commRef);
      const currentMembersCount = Number(commSnap.data()?.membersCount || 1);

      const batch = writeBatch(db);
      batch.delete(memberRef);
      if (currentMembersCount > 1) {
        batch.update(commRef, {
          membersCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await appendAuditLog(communityId, 'member_removed', targetUserId, 'Участник исключён');
    },
    [appendAuditLog]
  );

  const reportCommunityContent = useCallback(
    async (
      targetType: 'community' | 'community_post',
      targetId: string,
      reason: string
    ) => {
      if (!firebaseUser) throw new Error('Требуется вход в аккаунт');
      const cleanReason = reason.trim().slice(0, 1000);
      if (cleanReason.length < 3) {
        throw new Error('Опишите причину жалобы (минимум 3 символа).');
      }
      const reportId = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(db, 'reports', reportId), {
        reportId,
        reporterId: firebaseUser.uid,
        targetId: targetId.slice(0, 128),
        targetType,
        reason: cleanReason,
        status: 'open',
        createdAt: serverTimestamp(),
      });
    },
    [firebaseUser]
  );

  const sendCommunityClientMessage = useCallback(
    async (
      communityId: string,
      clientId: string,
      payload: string | SendClientMessagePayload,
      asStaff = false
    ) => {
      if (!firebaseUser || !profile) {
        throw new Error('Требуется вход в аккаунт.');
      }

      const normalized: SendClientMessagePayload =
        typeof payload === 'string' ? { content: payload, type: 'text' } : payload;

      const filesToUpload = Array.isArray(normalized.mediaItems)
        ? normalized.mediaItems.slice(0, 10)
        : [];
      const hasAlbum = filesToUpload.length > 0;
      const requestedType: MessageType =
        normalized.type ||
        (hasAlbum
          ? filesToUpload.some((m) => m.type === 'image')
            ? 'image'
            : 'video'
          : 'text');

      if (!asStaff) {
        let comm = communitiesById.get(communityId) || null;
        if (!comm) {
          const commSnap = await getDoc(doc(db, 'communities', communityId)).catch(() => null);
          if (commSnap?.exists()) comm = commSnap.data() as Community;
        }
        const policy = comm?.clientMessagingPolicy || 'all';
        const isCommunityMember =
          Boolean(myRolesByCommunity[communityId]) || comm?.ownerId === firebaseUser.uid;
        if (policy === 'nobody') {
          throw new Error('Администрация сообщества отключила личные сообщения.');
        }
        if (policy === 'subscribers' && !isCommunityMember) {
          throw new Error('Писать в это сообщество могут только его подписчики.');
        }
      }

      const rawText = (normalized.content || '').trim().slice(0, 2000);
      const hasAnyMedia =
        hasAlbum || Boolean(normalized.mediaBlobOrFile) || Boolean(normalized.mediaUrl);
      if (!rawText && !hasAnyMedia) return;

      const msgId = `cmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      let mediaUrl = (normalized.mediaUrl || '').trim();
      let mediaItems: MessageMediaItem[] | undefined;
      let finalType: MessageType = requestedType;

      const attachedName =
        normalized.mediaName ||
        (normalized.mediaBlobOrFile instanceof File
          ? normalized.mediaBlobOrFile.name
          : finalType === 'file'
          ? rawText.slice(0, 120) || 'document'
          : '');
      const attachedSize =
        normalized.mediaSize ??
        (normalized.mediaBlobOrFile ? normalized.mediaBlobOrFile.size : undefined);

      const isGif =
        Boolean(normalized.mediaBlobOrFile?.type === 'image/gif') ||
        /\.gif$/i.test(attachedName) ||
        mediaUrl.startsWith('data:image/gif') ||
        (finalType === 'image' && mediaUrl.startsWith('data:image/svg+xml'));

      if (hasAlbum) {
        const perFileMaxChars = Math.min(
          550000,
          Math.floor(580000 / Math.max(1, filesToUpload.length))
        );
        const uploaded = await Promise.all(
          filesToUpload.map(async (item, idx) => {
            const fname =
              item.file.name ||
              (item.type === 'video' ? `video_${idx}.mp4` : `photo_${idx}.jpg`);
            const itemIsGif =
              item.file.type === 'image/gif' || /\.gif$/i.test(fname);
            const fallbackMime =
              item.type === 'video'
                ? 'video/mp4'
                : itemIsGif
                ? 'image/gif'
                : 'image/jpeg';
            await saveLocalMediaBlobForOffline(
              `${msgId}_${idx}`,
              item.file,
              fallbackMime
            ).catch(() => '');
            const url = await uploadMediaFile(
              item.file,
              firebaseUser.uid,
              'messages',
              fname,
              perFileMaxChars
            );
            return {
              url: url.slice(0, 800000),
              type: item.type,
              name: fname.slice(0, 255),
              size: item.file.size || 0,
            } as MessageMediaItem;
          })
        );
        if (uploaded.length === 1) {
          mediaUrl = uploaded[0]?.url || '';
          finalType = uploaded[0]?.type === 'video' ? 'video' : 'image';
        } else {
          mediaItems = uploaded;
          finalType = uploaded.some((u) => u.type === 'image') ? 'image' : 'video';
          const firstUrl = uploaded[0]?.url || '';
          mediaUrl = firstUrl.startsWith('http') ? firstUrl : '';
        }
      } else if (!mediaUrl && normalized.mediaBlobOrFile) {
        const folder =
          finalType === 'voice'
            ? 'voice'
            : finalType === 'video_circle'
            ? 'video_circles'
            : finalType === 'file'
            ? 'documents'
            : 'messages';
        const fallbackMime =
          finalType === 'image'
            ? isGif
              ? 'image/gif'
              : 'image/jpeg'
            : finalType === 'sticker'
            ? 'image/webp'
            : finalType === 'voice'
            ? 'audio/webm'
            : finalType === 'file'
            ? 'application/octet-stream'
            : 'video/mp4';
        await saveLocalMediaBlobForOffline(
          msgId,
          normalized.mediaBlobOrFile,
          fallbackMime
        ).catch(() => '');
        let precomputed = '';
        if (finalType === 'image' && !isGif && normalized.mediaBlobOrFile.size > 0) {
          precomputed = await compressImageToDataUrl(
            normalized.mediaBlobOrFile,
            1080,
            0.76,
            280000
          );
        }
        mediaUrl = await uploadMediaFile(
          normalized.mediaBlobOrFile,
          firebaseUser.uid,
          folder,
          attachedName || `${finalType}_${Date.now()}`,
          760000,
          precomputed || undefined
        );
        if (!mediaUrl || isIdbUrl(mediaUrl) || mediaUrl.startsWith('blob:')) {
          throw new StorageUploadError(
            'Не удалось загрузить вложение в Firebase Storage.',
            'unknown',
            true,
            'no_cloud_url'
          );
        }
      } else if (mediaUrl && (isIdbUrl(mediaUrl) || mediaUrl.startsWith('blob:'))) {
        throw new StorageUploadError(
          'Нельзя отправлять локальную ссылку (idb:// или blob:) в чат сообщества.',
          'invalid',
          false,
          'local_url'
        );
      }

      const defaultContentLabel =
        mediaItems && mediaItems.length > 1
          ? `Медиаальбом (${mediaItems.length})`
          : finalType === 'sticker'
          ? 'Стикер'
          : finalType === 'voice'
          ? 'Голосовое сообщение'
          : finalType === 'video_circle'
          ? 'Видеокружочек'
          : finalType === 'file'
          ? attachedName || 'Документ'
          : finalType === 'video'
          ? 'Видеозапись'
          : isGif
          ? 'GIF'
          : finalType === 'image'
          ? 'Фотография'
          : 'Сообщение';

      const cleanContent = (rawText || defaultContentLabel).slice(0, 2000);

      const previewText =
        mediaItems && mediaItems.length > 1
          ? rawText
            ? `🖼️ ${rawText}`
            : `🖼️ Медиаальбом (${mediaItems.length})`
          : finalType === 'sticker'
          ? `🎨 Стикер${rawText && rawText !== 'Стикер' ? `: ${rawText}` : ''}`
          : finalType === 'voice'
          ? '🎤 Голосовое сообщение'
          : finalType === 'video_circle'
          ? '📹 Видеокружочек'
          : finalType === 'file'
          ? `📎 ${attachedName || cleanContent}`
          : finalType === 'video'
          ? rawText
            ? `🎥 ${rawText}`
            : '🎥 Видеозапись'
          : isGif
          ? '🎬 GIF'
          : finalType === 'image'
          ? rawText
            ? `📷 ${rawText}`
            : '📷 Фотография'
          : cleanContent;

      const threadRef = doc(db, 'communities', communityId, 'client_threads', clientId);
      const msgRef = doc(
        db,
        'communities',
        communityId,
        'client_threads',
        clientId,
        'messages',
        msgId
      );

      const hasCloudAuth =
        !isLocalModeEnabled() && Boolean(auth.currentUser && auth.currentUser.uid === firebaseUser.uid);

      const safeClientName =
        (profile.displayName || profile.username || 'Клиент').trim().slice(0, 80) || 'Клиент';
      const safeClientUsername =
        (profile.username || 'client').trim().slice(0, 40) || 'client';
      const safeSenderName =
        (profile.displayName || profile.username || 'Пользователь').trim().slice(0, 80) ||
        'Пользователь';
      const safeAvatar = (profile.avatarUrl || '').slice(0, 2000);
      const safePreviewText = previewText.trim().slice(0, 1000) || cleanContent.slice(0, 1000) || 'Сообщение';

      let existingThread: CommunityClientThread | null =
        myClientThreadsRef.current[communityId] ||
        (staffThreadsRef.current[communityId] || []).find((t) => t.clientId === clientId) ||
        null;

      if (hasCloudAuth) {
        const existingSnap = await Promise.race([
          getDoc(threadRef),
          new Promise<null>((res) => setTimeout(() => res(null), 5000)),
        ]).catch(() => null);
        if (existingSnap?.exists()) {
          existingThread = existingSnap.data() as CommunityClientThread;
        }
      }

      const buildThreadDoc = (
        forRelay = false,
        threadOverride: CommunityClientThread | null = existingThread
      ): Record<string, any> | null => {
        const tsVal = forRelay ? '__SERVER_TIMESTAMP__' : serverTimestamp();
        if (!threadOverride) {
          if (asStaff) return null;
          return {
            threadId: clientId,
            communityId,
            clientId,
            clientName: safeClientName,
            clientUsername: safeClientUsername,
            clientAvatar: safeAvatar,
            status: 'open',
            lastMessageText: safePreviewText,
            lastMessageType: finalType,
            lastMessageSenderId: firebaseUser.uid,
            unreadByStaffCount: 1,
            unreadByClientCount: 0,
            createdAt: tsVal,
            updatedAt: tsVal,
          };
        }
        return {
          status: 'open',
          lastMessageText: safePreviewText,
          lastMessageType: finalType,
          lastMessageSenderId: firebaseUser.uid,
          ...(asStaff
            ? {
                lastStaffResponderName: safeSenderName,
                unreadByStaffCount: 0,
                unreadByClientCount: Math.min(
                  9999,
                  (threadOverride.unreadByClientCount || 0) + 1
                ),
              }
            : {
                clientName: (
                  profile.displayName ||
                  threadOverride.clientName ||
                  'Клиент'
                )
                  .trim()
                  .slice(0, 80) || 'Клиент',
                clientUsername: (
                  profile.username ||
                  threadOverride.clientUsername ||
                  'client'
                )
                  .trim()
                  .slice(0, 40) || 'client',
                clientAvatar: (
                  profile.avatarUrl ||
                  threadOverride.clientAvatar ||
                  ''
                ).slice(0, 2000),
                unreadByStaffCount: Math.min(
                  9999,
                  (threadOverride.unreadByStaffCount || 0) + 1
                ),
                unreadByClientCount: 0,
              }),
          updatedAt: tsVal,
        };
      };

      const buildMsgDoc = (forRelay = false): Record<string, any> => {
        const tsVal = forRelay ? '__SERVER_TIMESTAMP__' : serverTimestamp();
        const msgPayload: Record<string, any> = {
          messageId: msgId,
          threadId: clientId,
          communityId,
          senderId: firebaseUser.uid,
          senderRole: asStaff ? 'staff' : 'client',
          senderName: safeSenderName,
          senderAvatar: safeAvatar,
          type: finalType,
          content: cleanContent || 'Сообщение',
          createdAt: tsVal,
        };
        if (mediaUrl) msgPayload.mediaUrl = mediaUrl.slice(0, 800000);
        if (mediaItems && mediaItems.length > 0) msgPayload.mediaItems = mediaItems;
        if (attachedName && (finalType === 'file' || isGif)) {
          msgPayload.mediaName = attachedName.slice(0, 255);
        }
        if (typeof attachedSize === 'number' && attachedSize >= 0 && finalType === 'file') {
          msgPayload.mediaSize = Math.round(attachedSize);
        }
        if (
          typeof normalized.duration === 'number' &&
          normalized.duration > 0 &&
          (finalType === 'voice' || finalType === 'video_circle')
        ) {
          msgPayload.duration = Math.max(1, Math.min(3600, Math.round(normalized.duration)));
        }
        return msgPayload;
      };

      const applyOptimisticClientMsg = () => {
        const nowMs = Date.now();
        const tsObj = {
          seconds: Math.floor(nowMs / 1000),
          nanoseconds: (nowMs % 1000) * 1e6,
        };
        const localMsg: CommunityClientMessage = {
          ...(buildMsgDoc(false) as CommunityClientMessage),
          createdAt: tsObj,
        };
        setActiveClientMessages((prev) => [...prev.filter((m) => m.messageId !== msgId), localMsg]);
        setActiveClientDialogMessages((prev) => [...prev.filter((m) => m.messageId !== msgId), localMsg]);

        const rawThreadPatch = buildThreadDoc(false);
        if (rawThreadPatch) {
          const nextThread: CommunityClientThread = {
            ...(existingThread || {
              threadId: clientId,
              communityId,
              clientId,
              clientName: safeClientName,
              clientUsername: safeClientUsername,
              clientAvatar: safeAvatar,
              status: 'open',
              unreadByStaffCount: 0,
              unreadByClientCount: 0,
              createdAt: tsObj,
            }),
            ...rawThreadPatch,
            createdAt: existingThread?.createdAt || tsObj,
            updatedAt: tsObj,
          };
          if (asStaff) {
            setStaffThreadsByCommunity((prev) => {
              const cur = prev[communityId] || [];
              const nextList = [nextThread, ...cur.filter((t) => t.clientId !== clientId)];
              return { ...prev, [communityId]: nextList };
            });
            setClientThreads((prev) => {
              const exists = prev.some((t) => t.clientId === clientId);
              if (!exists && selectedCommunityId !== communityId) return prev;
              return [nextThread, ...prev.filter((t) => t.clientId !== clientId)];
            });
          } else {
            setMyClientThreadsByCommunity((prev) => ({ ...prev, [communityId]: nextThread }));
            if (selectedCommunityId === communityId && uid === clientId) {
              setMyClientThread(nextThread);
            }
          }
        }

        if (!asStaff && uid && clientId === uid) {
          rememberClientThreadCommunityId(communityId);
        }
      };

      if (!hasCloudAuth) {
        applyOptimisticClientMsg();
        return;
      }

      const sendViaRelay = async (): Promise<boolean> => {
        const tDoc = buildThreadDoc(true);
        if (!tDoc) throw new Error('Обращение клиента ещё не создано.');
        const mDoc = buildMsgDoc(true);
        const ok = await relayWriteBatch([
          {
            op: existingThread ? 'update' : 'set',
            path: `communities/${communityId}/client_threads/${clientId}`,
            data: tDoc,
          },
          {
            op: 'set',
            path: `communities/${communityId}/client_threads/${clientId}/messages/${msgId}`,
            data: mDoc,
          },
        ]);
        if (ok) applyOptimisticClientMsg();
        return ok;
      };

      if (getBackendMode() === 'server_failover') {
        const relayed = await sendViaRelay();
        if (relayed) return;
      }

      const commitClientBatch = (threadOverride: CommunityClientThread | null) => {
        const tDoc = buildThreadDoc(false, threadOverride);
        if (!tDoc) {
          throw new Error('Обращение клиента ещё не создано.');
        }
        const batch = writeBatch(db);
        if (!threadOverride) {
          batch.set(threadRef, tDoc);
        } else {
          batch.update(threadRef, tDoc);
        }
        batch.set(msgRef, buildMsgDoc(false));
        return Promise.race([
          batch.commit(),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 10000)),
        ]);
      };

      const startMs = performance.now();
      try {
        await commitClientBatch(existingThread);
        markFirebaseLatency(performance.now() - startMs);
      } catch (err: any) {
        if (isFirebaseDegradedError(err)) {
          markFirebaseFailure(err);
          const relayed = await sendViaRelay();
          if (relayed) return;
        }
        const errCode = String(err?.code || '').toLowerCase();
        if (
          !existingThread &&
          (errCode.includes('already-exists') || errCode.includes('permission-denied'))
        ) {
          const freshSnap = await getDoc(threadRef).catch(() => null);
          if (freshSnap?.exists()) {
            const freshThread = freshSnap.data() as CommunityClientThread;
            await commitClientBatch(freshThread);
            if (!asStaff && uid && clientId === uid) {
              rememberClientThreadCommunityId(communityId);
            }
            return;
          }
        }
        handleFirestoreError(
          err,
          OperationType.WRITE,
          `communities/${communityId}/client_threads/${clientId}/messages/${msgId}`
        );
      }

      if (!asStaff && uid && clientId === uid) {
        rememberClientThreadCommunityId(communityId);
      }
    },
    [
      firebaseUser,
      profile,
      uid,
      communitiesById,
      myRolesByCommunity,
      rememberClientThreadCommunityId,
      selectedCommunityId,
    ]
  );

  const markCommunityClientThreadRead = useCallback(
    async (communityId: string, clientId: string, viewerRole: 'client' | 'staff') => {
      if (!firebaseUser) return;
      const patch =
        viewerRole === 'staff' ? { unreadByStaffCount: 0 } : { unreadByClientCount: 0 };
      if (viewerRole === 'staff') {
        setStaffThreadsByCommunity((prev) => ({
          ...prev,
          [communityId]: (prev[communityId] || []).map((t) =>
            t.clientId === clientId ? { ...t, unreadByStaffCount: 0 } : t
          ),
        }));
      } else {
        setMyClientThreadsByCommunity((prev) =>
          prev[communityId]
            ? { ...prev, [communityId]: { ...prev[communityId], unreadByClientCount: 0 } }
            : prev
        );
      }

      if (getBackendMode() === 'server_failover') {
        await relayWriteBatch([
          {
            op: 'update',
            path: `communities/${communityId}/client_threads/${clientId}`,
            data: { ...patch, updatedAt: '__SERVER_TIMESTAMP__' },
          },
        ]).catch(() => false);
        return;
      }

      try {
        const threadRef = doc(db, 'communities', communityId, 'client_threads', clientId);
        await updateDoc(threadRef, { ...patch, updatedAt: serverTimestamp() });
      } catch (err) {
        if (isFirebaseDegradedError(err)) {
          await relayWriteBatch([
            {
              op: 'update',
              path: `communities/${communityId}/client_threads/${clientId}`,
              data: { ...patch, updatedAt: '__SERVER_TIMESTAMP__' },
            },
          ]).catch(() => false);
        }
      }
    },
    [firebaseUser]
  );

  const openClientDialogInChats = useCallback(
    (communityId: string, clientId: string) => {
      if (!communityId || !clientId) return;
      const dialogId = buildClientDialogId(communityId, clientId);
      if (uid && clientId === uid) {
        rememberClientThreadCommunityId(communityId);
      }
      if (!communitiesById.has(communityId)) {
        void getDoc(doc(db, 'communities', communityId))
          .then((snap) => {
            if (snap.exists()) {
              const commData = snap.data() as Community;
              setJoinedPrivateCommunities((prev) =>
                prev.some((c) => c.communityId === commData.communityId) ? prev : [...prev, commData]
              );
            }
          })
          .catch(() => {});
      }
      setActiveClientDialogId(dialogId);
      if (selectedCommunityId === communityId) {
        setActiveClientThreadId(clientId);
      }

      const existing = allClientDialogs.find((d) => d.dialogId === dialogId);
      if (existing && existing.unreadCount > 0) {
        void markCommunityClientThreadRead(communityId, clientId, existing.viewerRole);
      }
    },
    [
      uid,
      rememberClientThreadCommunityId,
      communitiesById,
      selectedCommunityId,
      allClientDialogs,
      markCommunityClientThreadRead,
    ]
  );

  const closeClientDialog = useCallback(() => {
    setActiveClientDialogId(null);
  }, []);

  // Automatically clear unread counter while client dialog is actively viewed
  useEffect(() => {
    if (!authReady || !uid || !activeClientDialog || activeClientDialog.unreadCount <= 0) return;
    void markCommunityClientThreadRead(
      activeClientDialog.communityId,
      activeClientDialog.clientId,
      activeClientDialog.viewerRole
    );
  }, [
    authReady,
    uid,
    activeClientDialog?.dialogId,
    activeClientDialog?.communityId,
    activeClientDialog?.clientId,
    activeClientDialog?.viewerRole,
    activeClientDialog?.unreadCount,
    markCommunityClientThreadRead,
  ]);

  const setCommunityClientThreadStatus = useCallback(
    async (communityId: string, clientId: string, status: 'open' | 'closed') => {
      if (!firebaseUser) return;
      setStaffThreadsByCommunity((prev) => ({
        ...prev,
        [communityId]: (prev[communityId] || []).map((t) =>
          t.clientId === clientId ? { ...t, status, unreadByStaffCount: 0 } : t
        ),
      }));
      setClientThreads((prev) =>
        prev.map((t) => (t.clientId === clientId ? { ...t, status, unreadByStaffCount: 0 } : t))
      );

      if (getBackendMode() === 'server_failover') {
        await relayWriteBatch([
          {
            op: 'update',
            path: `communities/${communityId}/client_threads/${clientId}`,
            data: { status, unreadByStaffCount: 0, updatedAt: '__SERVER_TIMESTAMP__' },
          },
        ]);
        return;
      }

      try {
        const threadRef = doc(db, 'communities', communityId, 'client_threads', clientId);
        await Promise.race([
          updateDoc(threadRef, {
            status,
            unreadByStaffCount: 0,
            updatedAt: serverTimestamp(),
          }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 2400)),
        ]);
      } catch (err) {
        if (isFirebaseDegradedError(err)) {
          markFirebaseFailure(err);
          await relayWriteBatch([
            {
              op: 'update',
              path: `communities/${communityId}/client_threads/${clientId}`,
              data: { status, unreadByStaffCount: 0, updatedAt: '__SERVER_TIMESTAMP__' },
            },
          ]);
          return;
        }
        throw err;
      }
    },
    [firebaseUser]
  );

  return (
    <CommunityContext.Provider
      value={{
        categories,
        communities,
        officialCommunity,
        myRolesByCommunity,
        myPendingRequestsByCommunity,
        selectedCommunityId,
        setSelectedCommunityId,
        selectedCommunity,
        selectedPosts,
        selectedFolders,
        selectedMembers,
        selectedJoinRequests,
        selectedAuditLogs,
        commentsByPostId,
        loadingCatalog,
        loadingDetails,
        checkHandleAvailable,
        createCommunity,
        deleteCommunity,
        joinCommunity,
        leaveCommunity,
        requestJoinCommunity,
        reviewJoinRequest,
        createCommunityPost,
        assignPostFolder,
        createCommunityFolder,
        deleteCommunityFolder,
        moderateCommunityPost,
        togglePinCommunityPost,
        deleteCommunityPost,
        reactToCommunityPost,
        voteCommunityPoll,
        loadPostComments,
        addCommunityComment,
        deleteCommunityComment,
        updateCommunitySettings,
        linkChatToCommunity,
        unlinkChatFromCommunity,
        addCommunityMemberByUsername,
        updateCommunityMemberRole,
        updateCommunityModeratorClientAccess,
        removeCommunityMember,
        reportCommunityContent,
        canManageClientInbox,
        clientThreads,
        myClientThread,
        activeClientThreadId,
        setActiveClientThreadId,
        activeClientMessages,
        myClientAccessByCommunity,
        allClientDialogs,
        totalClientUnreadCount,
        activeClientDialogId,
        activeClientDialog,
        activeClientDialogMessages,
        openClientDialogInChats,
        closeClientDialog,
        sendCommunityClientMessage,
        markCommunityClientThreadRead,
        setCommunityClientThreadStatus,
      }}
    >
      {children}
    </CommunityContext.Provider>
  );
};

export const useCommunities = (): CommunityContextType => {
  const ctx = useContext(CommunityContext);
  if (!ctx) {
    throw new Error('useCommunities must be used within a CommunityProvider');
  }
  return ctx;
};

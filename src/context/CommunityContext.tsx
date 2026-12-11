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
import { db, handleFirestoreError, OperationType, isRecoverableFirestoreWatchError } from '../firebase';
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
  CommunityPoll,
  UserPublic,
} from '../types';
import {
  COMMUNITY_CATEGORIES,
  OFFICIAL_MENDER_COMMUNITY_ID,
  normalizeCommunityHandle,
  validateCommunityHandleAndName,
} from '../data/communityCategories';
import { resolveApiUrl } from '../utils/api';
import { uploadMediaFile } from '../utils/media';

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
  removeCommunityMember: (
    communityId: string,
    targetUserId: string
  ) => Promise<void>;
  reportCommunityContent: (
    targetType: 'community' | 'community_post',
    targetId: string,
    reason: string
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
  const { firebaseUser, profile, isPinVerified, needsOnboarding, subscriptions } = useAuth();
  const [categories, setCategories] = useState<CommunityCategory[]>(COMMUNITY_CATEGORIES);
  const [publicCommunities, setPublicCommunities] = useState<Community[]>([]);
  const [ownedCommunities, setOwnedCommunities] = useState<Community[]>([]);
  const [joinedPrivateCommunities, setJoinedPrivateCommunities] = useState<Community[]>([]);
  const [officialCommunity, setOfficialCommunity] = useState<Community | null>(null);
  const [myRolesByCommunity, setMyRolesByCommunity] = useState<Record<string, CommunityRole>>({});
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

  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const seededCategoriesRef = useRef(false);
  const resolvedDeepLinkRef = useRef(false);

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

  // Sync memberships for subscribed/known communities
  useEffect(() => {
    if (!authReady || !uid) {
      setMyRolesByCommunity({});
      setJoinedPrivateCommunities([]);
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
      } catch {
        // ignore
      }

      const nextRoles: Record<string, CommunityRole> = {};
      const nextPrivate: Community[] = [];
      const nextPending: Record<string, boolean> = {};

      await Promise.all(
        Array.from(candidateIds).slice(0, 60).map(async (cid) => {
          try {
            const mSnap = await getDoc(doc(db, 'communities', cid, 'members', uid));
            if (mSnap.exists()) {
              const role = (mSnap.data() as CommunityMember).role;
              nextRoles[cid] = role;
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
          } catch {
            // ignore inaccessible private docs
          }
        })
      );

      if (!cancelled) {
        setMyRolesByCommunity(nextRoles);
        setJoinedPrivateCommunities(nextPrivate);
        setMyPendingRequestsByCommunity((prev) => ({ ...prev, ...nextPending }));
      }
    };

    void syncMemberships();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid, ownedCommunities, publicCommunities, subscriptions]);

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
  const isStaffSelected =
    selectedRole === 'owner' ||
    selectedRole === 'admin' ||
    selectedRole === 'moderator' ||
    (Boolean(selectedCommunity) && selectedCommunity?.ownerId === uid);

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
      orderBy('order', 'asc'),
      limit(50)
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

    if (isStaffSelected) {
      const reqQ = query(
        collection(db, 'communities', selectedCommunityId, 'join_requests'),
        limit(40)
      );
      unsubRequests = onSnapshot(
        reqQ,
        (snap) => {
          setSelectedJoinRequests(snap.docs.map((d) => d.data() as CommunityJoinRequest));
        },
        () => {}
      );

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
      window.removeEventListener('mender:app-refreshed', handleRefreshSelected);
      unsubPosts();
      unsubFolders();
      unsubMembers();
      unsubRequests?.();
      unsubLogs?.();
    };
  }, [authReady, uid, selectedCommunityId, isStaffSelected]);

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

      const reqRef = doc(db, 'communities', communityId, 'join_requests', firebaseUser.uid);
      const existingReq = await getDoc(reqRef).catch(() => null);
      if (existingReq?.exists()) {
        const prevStatus = (existingReq.data() as CommunityJoinRequest).status;
        if (prevStatus === 'pending') {
          rememberCommunityId(communityId);
          setMyPendingRequestsByCommunity((prev) => ({ ...prev, [communityId]: true }));
          return;
        }
        await deleteDoc(reqRef);
      }

      await setDoc(reqRef, {
        requestId: firebaseUser.uid,
        communityId,
        userId: firebaseUser.uid,
        displayName: safeName,
        username: safeUsername,
        avatarUrl: safeAvatar,
        message: message.trim().slice(0, 300),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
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
      const reqSnap = await getDoc(reqRef);
      if (!reqSnap.exists()) return;
      const reqData = reqSnap.data() as CommunityJoinRequest;

      const batch = writeBatch(db);
      batch.update(reqRef, {
        status: decision,
        updatedAt: serverTimestamp(),
      });
      if (decision === 'approved') {
        batch.set(doc(db, 'communities', communityId, 'members', targetUserId), {
          communityId,
          userId: targetUserId,
          displayName: (reqData.displayName || 'Участник').trim().slice(0, 80) || 'Участник',
          username: (reqData.username || 'user').trim().slice(0, 40) || 'user',
          avatarUrl: reqData.avatarUrl && reqData.avatarUrl.length <= 2000 ? reqData.avatarUrl : '',
          role: 'member',
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'communities', communityId), {
          membersCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await appendAuditLog(
        communityId,
        decision === 'approved' ? 'join_request_approved' : 'join_request_rejected',
        targetUserId,
        `${decision === 'approved' ? 'Одобрена' : 'Отклонена'} заявка @${reqData.username}`
      );
    },
    [firebaseUser, appendAuditLog]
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
        const isVideo =
          file.type.startsWith('video/') ||
          /\.(mp4|webm|mov|mkv|ogg|m4v)$/i.test(file.name);
        const isImage =
          file.type.startsWith('image/') ||
          /\.(jpe?g|png|webp|gif|bmp|heic|svg)$/i.test(file.name);
        mediaType = isVideo ? 'video' : isImage ? 'image' : 'none';

        mediaUrl = await uploadMediaFile(
          file,
          firebaseUser.uid,
          'communities',
          file.name,
          850000
        );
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
        removeCommunityMember,
        reportCommunityContent,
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

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { Chat, ChatInvite, ChatJoinRequest, ChatMember, UserPublic, VisibilityType } from '../types';
import { resolveApiUrl } from './api';
import {
  getBackendMode,
  getBearerAuthHeader,
  isFirebaseDegradedError,
  markFirebaseFailure,
  relayReadCollection,
  relayWriteBatch,
  RelayBatchOp,
} from './serverFailover';

const LOCAL_INVITES_KEY = 'mender_local_chat_invites_v1';
const LOCAL_REQUESTS_KEY = 'mender_local_join_requests_v1';

export function extractInviteCodeFromInput(rawInput: string): string {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return '';

  // Deep-link format: mender://invite/<code> or mender://invite?code=<code>
  const customSchemeMatch = trimmed.match(/^mender:\/\/(?:invite|chat)\/([^/?#\s]+)/i);
  if (customSchemeMatch?.[1]) {
    try {
      return decodeURIComponent(customSchemeMatch[1]).trim();
    } catch {
      return customSchemeMatch[1].trim();
    }
  }

  if (
    /^https?:\/\//i.test(trimmed) ||
    /^mender:\/\//i.test(trimmed) ||
    trimmed.startsWith('/?') ||
    trimmed.startsWith('?') ||
    /(?:[?&#])(?:invite|code)=/i.test(trimmed)
  ) {
    try {
      const normalizedUrl = trimmed.startsWith('/?')
        ? `https://mender.app${trimmed}`
        : trimmed.startsWith('?')
        ? `https://mender.app/${trimmed}`
        : /^https?:\/\//i.test(trimmed) || /^mender:\/\//i.test(trimmed)
        ? trimmed
        : `https://mender.app/?${trimmed.replace(/^[?&#]/, '')}`;
      const parsed = new URL(normalizedUrl);
      const fromInvite = parsed.searchParams.get('invite') || parsed.searchParams.get('code');
      if (fromInvite) {
        return fromInvite.trim();
      }
      if (parsed.hash) {
        const hashMatch = parsed.hash.match(/[?&#](?:invite|code)=([^&#\s]+)/i);
        if (hashMatch?.[1]) {
          return decodeURIComponent(hashMatch[1]).trim();
        }
      }
    } catch {
      // fallback to regex below
    }
    const match = trimmed.match(/[?&#](?:invite|code)=([^&#\s]+)/i);
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1]).trim();
      } catch {
        return match[1].trim();
      }
    }
    return '';
  }

  if (/^@?[a-zA-Z0-9_-]{3,128}$/.test(trimmed)) {
    return trimmed.trim();
  }

  return '';
}

export function buildInviteShareUrl(inviteCode: string): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://mender-sigma.vercel.app';
  return `${origin}/?invite=${encodeURIComponent(inviteCode)}`;
}

export function buildDirectUserInviteCode(uid: string): string {
  const clean = String(uid || '').trim();
  return clean ? `u_${clean}` : '';
}

export function buildDirectChatIdForPair(uidA: string, uidB: string): string {
  const sorted = [String(uidA || '').trim(), String(uidB || '').trim()].sort();
  return `dm_${sorted[0].slice(0, 20)}_${sorted[1].slice(0, 20)}`;
}

export function saveDirectUserInviteHint(params: {
  uid: string;
  displayName?: string;
  username?: string;
  avatarUrl?: string;
  bio?: string;
  viewerUid?: string;
}): ChatInvite | null {
  const targetUid = String(params.uid || '').trim();
  if (!targetUid) return null;
  const code = buildDirectUserInviteCode(targetUid);
  const viewerUid = String(params.viewerUid || targetUid).trim();
  const displayName = String(params.displayName || params.username || 'Пользователь').trim();
  const username = String(params.username || 'user').trim();
  const invite: ChatInvite = {
    inviteCode: code,
    chatId: buildDirectChatIdForPair(viewerUid, targetUid),
    chatType: 'direct',
    name: displayName,
    targetUsername: username,
    description: String(params.bio || `@${username}`),
    avatarUrl: String(params.avatarUrl || ''),
    visibility: 'private',
    joinByRequest: false,
    membersCount: 2,
    ownerId: targetUid,
    adminIds: [targetUid],
    createdBy: targetUid,
    isActive: true,
  };
  saveLocalInviteRecord(invite);
  return invite;
}

export function generateInviteCode(): string {
  const randPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `inv_${Date.now().toString(36)}_${randPart}`;
}

function readLocalInvitesMap(): Record<string, ChatInvite> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LOCAL_INVITES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ChatInvite>) : {};
  } catch {
    return {};
  }
}

export function saveLocalInviteRecord(invite: ChatInvite): void {
  if (typeof window === 'undefined' || !invite?.inviteCode) return;
  try {
    const map = readLocalInvitesMap();
    map[invite.inviteCode] = invite;
    localStorage.setItem(LOCAL_INVITES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function deactivateLocalInvitesForChat(chatId: string, exceptCode?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const map = readLocalInvitesMap();
    let changed = false;
    for (const key of Object.keys(map)) {
      if (map[key]?.chatId === chatId && key !== exceptCode && map[key].isActive !== false) {
        map[key] = { ...map[key], isActive: false };
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(LOCAL_INVITES_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore
  }
}

function readLocalRequestsMap(): Record<string, ChatJoinRequest & { createdAtMs?: number }> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LOCAL_REQUESTS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ChatJoinRequest & { createdAtMs?: number }>) : {};
  } catch {
    return {};
  }
}

function writeLocalRequestsMap(map: Record<string, ChatJoinRequest & { createdAtMs?: number }>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_REQUESTS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function isServerFallbackCondition(status: number, payload: any): boolean {
  if (status === 503 || status === 502 || status === 500 || status === 404) return true;
  const msg = String(payload?.error || '');
  return (
    msg.includes('SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED') ||
    msg.includes('Не удалось') === false && msg.includes('SERVICE_ACCOUNT')
  );
}

export function emitChatUpdatedEvent(detail: {
  chatId: string;
  visibility?: VisibilityType;
  joinByRequest?: boolean;
  hideMembersList?: boolean;
  callChatEnabled?: boolean;
  reactionsMode?: 'all' | 'selected' | 'off';
  allowedReactions?: string[];
  maxReactionsPerMessage?: number;
  tags?: string[];
  memberTags?: Record<string, string>;
  inviteCode?: string;
  membersCount?: number;
  name?: string;
  description?: string;
  avatarUrl?: string;
}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('mender:chat-updated', { detail }));
}

export function emitJoinRequestsUpdatedEvent(chatId: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('mender:join-requests-updated', { detail: { chatId } }));
}

export function emitChatMemberAddedEvent(chatId: string, member: ChatMember) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('mender:chat-member-added', { detail: { chatId, member } }));
}

export interface ResolvedInvitePreview {
  invite: ChatInvite;
  isMember: boolean;
  myRole: string | null;
  existingRequest: ChatJoinRequest | null;
}

export async function resolveChatInvitePreview(params: {
  codeOrUrl: string;
  localChatHint?: Chat | null;
  localUsersHint?: UserPublic[];
  currentUid?: string;
  isMemberHint?: boolean;
  hasCloudAuth: boolean;
}): Promise<ResolvedInvitePreview> {
  const code = extractInviteCodeFromInput(params.codeOrUrl);
  if (!code) {
    throw new Error('Некорректная ссылка-приглашение или QR-код');
  }

  let apiErrorStatus = 0;
  let apiErrorBody: any = null;

  try {
    const idToken = await auth.currentUser?.getIdToken?.();
    if (idToken) {
      const res = await fetch(resolveApiUrl(`/api/chats/invite?code=${encodeURIComponent(code)}`), {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.invite) {
        saveLocalInviteRecord(data.invite as ChatInvite);
        return {
          invite: data.invite as ChatInvite,
          isMember: Boolean(data.isMember),
          myRole: data.myRole || null,
          existingRequest: data.existingRequest || null,
        };
      }
      apiErrorStatus = res.status;
      apiErrorBody = data;
      // Only stop immediately for explicit non-fallback errors (e.g. revoked 410 or 400)
      if (res.status === 410 || res.status === 400) {
        throw new Error(data?.error || 'Эта ссылка-приглашение устарела или отозвана');
      }
    }
  } catch (err: any) {
    if (apiErrorStatus === 410 || apiErrorStatus === 400) {
      throw err;
    }
  }

  // Username resolution (@username or plain username)
  const rawCleanUsername = code.startsWith('@') ? code.slice(1).trim() : '';
  const cleanUsername = rawCleanUsername.toLowerCase();
  if (cleanUsername || (/^[a-zA-Z0-9_-]{3,40}$/.test(code) && !code.startsWith('inv_') && !code.startsWith('u_'))) {
    const targetUsernameKey = cleanUsername || code.toLowerCase();
    const rawUsernameCandidate = rawCleanUsername || code;
    let targetUid = '';
    let targetUserObj: UserPublic | null = null;

    const hinted = params.localUsersHint?.find(
      u =>
        String(u.username || '').toLowerCase() === targetUsernameKey ||
        (!rawCleanUsername && u.uid === code)
    );
    if (hinted) {
      targetUid = hinted.uid;
      targetUserObj = hinted;
    } else if (params.hasCloudAuth && auth.currentUser) {
      try {
        const qUser = query(collection(db, 'users'), where('username', '==', targetUsernameKey));
        const snap = await getDocs(qUser);
        if (!snap.empty) {
          const d = snap.docs[0];
          targetUserObj = { uid: d.id, ...d.data() } as UserPublic;
          targetUid = d.id;
        } else if (rawUsernameCandidate !== targetUsernameKey) {
          const qRaw = query(collection(db, 'users'), where('username', '==', rawUsernameCandidate));
          const rawSnap = await getDocs(qRaw);
          if (!rawSnap.empty) {
            const d = rawSnap.docs[0];
            targetUserObj = { uid: d.id, ...d.data() } as UserPublic;
            targetUid = d.id;
          }
        }
        // Fallback: plain UID without u_ prefix (legacy profile QR links)
        if (!targetUserObj && !rawCleanUsername && code.length >= 16) {
          const directUserSnap = await getDoc(doc(db, 'users', code)).catch(() => null);
          if (directUserSnap?.exists()) {
            targetUserObj = { uid: directUserSnap.id, ...directUserSnap.data() } as UserPublic;
            targetUid = directUserSnap.id;
          }
        }
      } catch {
        // ignore
      }
    }

    if (targetUid && targetUserObj) {
      const myUid = params.currentUid || targetUid;
      const dmChatId = buildDirectChatIdForPair(myUid, targetUid);
      let existingDm: any = null;
      if (params.hasCloudAuth && auth.currentUser) {
        existingDm = await getDoc(doc(db, 'chats', dmChatId)).catch(() => null);
      }
      const builtDirect: ChatInvite = {
        inviteCode: code,
        chatId: dmChatId,
        chatType: 'direct',
        name: String(targetUserObj.displayName || targetUserObj.username || 'Пользователь'),
        targetUsername: String(targetUserObj.username || targetUsernameKey),
        description: String(targetUserObj.bio || `@${targetUsernameKey}`),
        avatarUrl: String(targetUserObj.avatarUrl || ''),
        visibility: 'private',
        joinByRequest: false,
        membersCount: 2,
        ownerId: targetUid,
        adminIds: [targetUid],
        createdBy: targetUid,
        isActive: true,
      };
      saveLocalInviteRecord(builtDirect);
      return {
        invite: builtDirect,
        isMember: Boolean(existingDm?.exists()),
        myRole: existingDm?.exists() ? 'member' : null,
        existingRequest: null,
      };
    }
  }

  // Direct-chat QR invite resolution (u_<uid>)
  if (code.startsWith('u_') && code.length > 4) {
    const targetUid = code.slice(2).trim();
    const myUid = params.currentUid || targetUid;
    const dmChatId = buildDirectChatIdForPair(myUid, targetUid);

    if (params.hasCloudAuth && auth.currentUser) {
      try {
        const userSnap = await getDoc(doc(db, 'users', targetUid));
        if (userSnap.exists()) {
          const uData = userSnap.data() as UserPublic;
          const existingDm = await getDoc(doc(db, 'chats', dmChatId)).catch(() => null);
          const builtDirect: ChatInvite = {
            inviteCode: code,
            chatId: dmChatId,
            chatType: 'direct',
            name: String(uData.displayName || uData.username || 'Пользователь'),
            targetUsername: String(uData.username || 'user'),
            description: String(uData.bio || `@${uData.username || 'user'}`),
            avatarUrl: String(uData.avatarUrl || ''),
            visibility: 'private',
            joinByRequest: false,
            membersCount: 2,
            ownerId: targetUid,
            adminIds: [targetUid],
            createdBy: targetUid,
            isActive: true,
          };
          saveLocalInviteRecord(builtDirect);
          return {
            invite: builtDirect,
            isMember: Boolean(existingDm?.exists()),
            myRole: existingDm?.exists() ? 'member' : null,
            existingRequest: null,
          };
        }
      } catch {
        // fall through to localUsersHint / localInvites
      }
    }

    const hintedUser = params.localUsersHint?.find(u => u.uid === targetUid);
    if (hintedUser) {
      const builtDirect: ChatInvite = {
        inviteCode: code,
        chatId: dmChatId,
        chatType: 'direct',
        name: String(hintedUser.displayName || hintedUser.username || 'Пользователь'),
        targetUsername: String(hintedUser.username || 'user'),
        description: String(hintedUser.bio || `@${hintedUser.username || 'user'}`),
        avatarUrl: String(hintedUser.avatarUrl || ''),
        visibility: 'private',
        joinByRequest: false,
        membersCount: 2,
        ownerId: targetUid,
        adminIds: [targetUid],
        createdBy: targetUid,
        isActive: true,
      };
      saveLocalInviteRecord(builtDirect);
      return {
        invite: builtDirect,
        isMember: false,
        myRole: null,
        existingRequest: null,
      };
    }
  }

  // Client Firestore fallback (used when backend returns 503 or lacks SA credentials or offline)
  if (params.hasCloudAuth && auth.currentUser && params.currentUid) {
    const myUid = params.currentUid;
    let inviteDoc: ChatInvite | null = null;
    let chatDoc: Chat | null = null;

    try {
      const invSnap = await getDoc(doc(db, 'chat_invites', code));
      if (invSnap.exists()) {
        inviteDoc = invSnap.data() as ChatInvite;
      }
    } catch {
      // ignore read failure
    }

    if (inviteDoc) {
      if (inviteDoc.isActive === false) {
        throw new Error('Эта ссылка-приглашение была отозвана администратором');
      }
      try {
        const cSnap = await getDoc(doc(db, 'chats', inviteDoc.chatId));
        if (cSnap.exists()) {
          chatDoc = cSnap.data() as Chat;
        }
      } catch {
        // Private chats deny getDoc before membership; inviteDoc already contains preview
      }
      if (chatDoc?.inviteCode && chatDoc.inviteCode !== inviteDoc.inviteCode) {
        throw new Error('Эта ссылка-приглашение устарела');
      }
    } else {
      // Fallback lookup by raw chatId (for public chats or existing members/owners)
      const targetChatId = params.localChatHint?.chatId || code;
      try {
        const cSnap = await getDoc(doc(db, 'chats', targetChatId));
        if (cSnap.exists()) {
          chatDoc = cSnap.data() as Chat;
        }
      } catch {
        chatDoc = params.localChatHint || null;
      }

      if (chatDoc && (chatDoc.type === 'group' || chatDoc.type === 'channel')) {
        if (chatDoc.inviteCode) {
          try {
            const linkedInv = await getDoc(doc(db, 'chat_invites', chatDoc.inviteCode));
            if (linkedInv.exists()) {
              inviteDoc = linkedInv.data() as ChatInvite;
            }
          } catch {
            // ignore
          }
        }
      }
    }

    const effectiveChat = chatDoc || params.localChatHint || null;
    if (inviteDoc || (effectiveChat && (effectiveChat.type === 'group' || effectiveChat.type === 'channel'))) {
      const resolvedChatId = String(inviteDoc?.chatId || effectiveChat?.chatId || code);
      let isMember = Boolean(params.isMemberHint);
      let myRole: string | null = null;
      let existingRequest: ChatJoinRequest | null = null;

      try {
        const memSnap = await getDoc(doc(db, 'chats', resolvedChatId, 'members', myUid));
        if (memSnap.exists()) {
          isMember = true;
          myRole = (memSnap.data() as ChatMember).role;
        } else if ((effectiveChat?.ownerId || inviteDoc?.ownerId) === myUid) {
          isMember = true;
          myRole = 'owner';
        }
      } catch {
        if ((effectiveChat?.ownerId || inviteDoc?.ownerId) === myUid) {
          isMember = true;
          myRole = 'owner';
        }
      }

      try {
        const reqSnap = await getDoc(doc(db, 'chat_join_requests', `${resolvedChatId}_${myUid}`));
        if (reqSnap.exists()) {
          existingRequest = reqSnap.data() as ChatJoinRequest;
        }
      } catch {
        // ignore if non-existent
      }

      const resolvedVisibility: VisibilityType =
        (effectiveChat?.visibility || inviteDoc?.visibility) === 'private' ? 'private' : 'public';
      const resolvedJoinByRequest =
        typeof effectiveChat?.joinByRequest === 'boolean'
          ? effectiveChat.joinByRequest
          : typeof inviteDoc?.joinByRequest === 'boolean'
          ? inviteDoc.joinByRequest
          : resolvedVisibility === 'private';

      const builtInvite: ChatInvite = {
        inviteCode: String(inviteDoc?.inviteCode || effectiveChat?.inviteCode || resolvedChatId),
        chatId: resolvedChatId,
        chatType:
          (effectiveChat?.type || inviteDoc?.chatType) === 'channel' ? 'channel' : 'group',
        name: String(effectiveChat?.name || inviteDoc?.name || 'Чат'),
        description: String(effectiveChat?.description || inviteDoc?.description || ''),
        avatarUrl: String(effectiveChat?.avatarUrl || inviteDoc?.avatarUrl || ''),
        visibility: resolvedVisibility,
        joinByRequest: resolvedJoinByRequest,
        membersCount: Number(effectiveChat?.membersCount || inviteDoc?.membersCount || 1),
        ownerId: String(effectiveChat?.ownerId || inviteDoc?.ownerId || ''),
        adminIds: inviteDoc?.adminIds || [String(effectiveChat?.ownerId || myUid)],
        createdBy: String(inviteDoc?.createdBy || effectiveChat?.ownerId || myUid),
        isActive: true,
      };
      saveLocalInviteRecord(builtInvite);
      return {
        invite: builtInvite,
        isMember,
        myRole,
        existingRequest,
      };
    }
  }

  // Local / Offline storage fallback
  const localInvites = readLocalInvitesMap();
  const localInv =
    localInvites[code] ||
    Object.values(localInvites).find(inv => inv.chatId === code && inv.isActive !== false) ||
    null;
  if (localInv) {
    if (localInv.isActive === false) {
      throw new Error('Эта ссылка-приглашение была отозвана администратором');
    }
    const reqs = readLocalRequestsMap();
    const myReq = params.currentUid ? reqs[`${localInv.chatId}_${params.currentUid}`] || null : null;
    return {
      invite: localInv,
      isMember: Boolean(params.isMemberHint || (params.currentUid && localInv.ownerId === params.currentUid)),
      myRole: params.currentUid && localInv.ownerId === params.currentUid ? 'owner' : null,
      existingRequest: myReq,
    };
  }

  if (params.localChatHint && (params.localChatHint.type === 'group' || params.localChatHint.type === 'channel')) {
    const c = params.localChatHint;
    const inv: ChatInvite = {
      inviteCode: c.inviteCode || c.chatId,
      chatId: c.chatId,
      chatType: c.type === 'channel' ? 'channel' : 'group',
      name: c.name,
      description: c.description || '',
      avatarUrl: c.avatarUrl || '',
      visibility: c.visibility === 'private' ? 'private' : 'public',
      joinByRequest:
        typeof c.joinByRequest === 'boolean' ? c.joinByRequest : c.visibility === 'private',
      membersCount: Number(c.membersCount || 1),
      ownerId: c.ownerId,
      adminIds: [c.ownerId],
      createdBy: c.ownerId,
      isActive: true,
    };
    return {
      invite: inv,
      isMember: Boolean(params.isMemberHint || c.ownerId === params.currentUid),
      myRole: c.ownerId === params.currentUid ? 'owner' : null,
      existingRequest: null,
    };
  }

  if (apiErrorStatus && !isServerFallbackCondition(apiErrorStatus, apiErrorBody) && apiErrorBody?.error) {
    throw new Error(String(apiErrorBody.error));
  }
  throw new Error('Ссылка-приглашение недействительна или устарела');
}

export async function ensureOrRotateChatInvite(params: {
  chat: Chat;
  forceNew: boolean;
  joinByRequest?: boolean;
  currentUid?: string;
  members?: ChatMember[];
  hasCloudAuth: boolean;
}): Promise<ChatInvite> {
  const { chat, forceNew, joinByRequest, currentUid, members = [], hasCloudAuth } = params;
  const effectiveJoinByRequest =
    typeof joinByRequest === 'boolean'
      ? joinByRequest
      : typeof chat.joinByRequest === 'boolean'
      ? chat.joinByRequest
      : chat.visibility === 'private';

  try {
    const idToken = await auth.currentUser?.getIdToken?.();
    if (idToken) {
      const res = await fetch(resolveApiUrl('/api/chats/invite/rotate'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          chatId: chat.chatId,
          forceNew,
          joinByRequest: effectiveJoinByRequest,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.invite) {
        saveLocalInviteRecord(data.invite as ChatInvite);
        emitChatUpdatedEvent({
          chatId: chat.chatId,
          inviteCode: data.invite.inviteCode,
          joinByRequest: data.invite.joinByRequest,
        });
        return data.invite as ChatInvite;
      }
      if (res.status === 403 || res.status === 400) {
        throw new Error(data?.error || 'Нет прав для управления ссылкой');
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('Нет прав')) throw err;
  }

  const oldInviteCode = String(chat.inviteCode || '').trim();
  const shouldGenerateNew = forceNew || !oldInviteCode || oldInviteCode === chat.chatId;
  const nextInviteCode = shouldGenerateNew ? generateInviteCode() : oldInviteCode;
  const adminIds = Array.from(
    new Set([
      chat.ownerId,
      ...members
        .filter(m => m.role === 'owner' || m.role === 'admin' || m.role === 'moderator')
        .map(m => m.userId),
    ].filter(Boolean))
  ).slice(0, 50);

  if (hasCloudAuth && auth.currentUser && currentUid) {
    if (oldInviteCode && oldInviteCode !== nextInviteCode) {
      await updateDoc(doc(db, 'chat_invites', oldInviteCode), {
        isActive: false,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    const invitePayload = {
      inviteCode: nextInviteCode,
      chatId: chat.chatId,
      chatType: chat.type === 'channel' ? ('channel' as const) : ('group' as const),
      name: String(chat.name || 'Чат').slice(0, 100),
      description: String(chat.description || '').slice(0, 500),
      avatarUrl: String(chat.avatarUrl || '').slice(0, 2000),
      visibility: chat.visibility === 'private' ? ('private' as const) : ('public' as const),
      joinByRequest: effectiveJoinByRequest,
      membersCount: Math.max(1, Number(chat.membersCount || members.length || 1)),
      ownerId: chat.ownerId,
      adminIds: adminIds.length > 0 ? adminIds : [chat.ownerId],
      createdBy: currentUid,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'chat_invites', nextInviteCode), invitePayload);
    await updateDoc(doc(db, 'chats', chat.chatId), {
      inviteCode: nextInviteCode,
      joinByRequest: effectiveJoinByRequest,
      updatedAt: serverTimestamp(),
    });
  }

  const localInvite: ChatInvite = {
    inviteCode: nextInviteCode,
    chatId: chat.chatId,
    chatType: chat.type === 'channel' ? 'channel' : 'group',
    name: chat.name,
    description: chat.description || '',
    avatarUrl: chat.avatarUrl || '',
    visibility: chat.visibility === 'private' ? 'private' : 'public',
    joinByRequest: effectiveJoinByRequest,
    membersCount: Math.max(1, Number(chat.membersCount || members.length || 1)),
    ownerId: chat.ownerId,
    adminIds: adminIds.length > 0 ? adminIds : [chat.ownerId],
    createdBy: currentUid || chat.ownerId,
    isActive: true,
  };
  if (shouldGenerateNew) {
    deactivateLocalInvitesForChat(chat.chatId, nextInviteCode);
  }
  saveLocalInviteRecord(localInvite);
  emitChatUpdatedEvent({
    chatId: chat.chatId,
    inviteCode: nextInviteCode,
    joinByRequest: effectiveJoinByRequest,
  });
  return localInvite;
}

export async function updateChatAccessSettings(params: {
  chat: Chat;
  visibility: VisibilityType;
  joinByRequest: boolean;
  hideMembersList?: boolean;
  currentUid?: string;
  members?: ChatMember[];
  hasCloudAuth: boolean;
}): Promise<{
  visibility: VisibilityType;
  joinByRequest: boolean;
  hideMembersList: boolean;
  inviteCode: string;
  invite: ChatInvite;
}> {
  const { chat, visibility, currentUid, members = [], hasCloudAuth } = params;
  const effectiveJoinByRequest = visibility === 'public' ? false : Boolean(params.joinByRequest);
  const effectiveHideMembersList =
    typeof params.hideMembersList === 'boolean'
      ? chat.type === 'channel'
        ? true
        : params.hideMembersList
      : chat.type === 'channel'
      ? true
      : Boolean(chat.hideMembersList);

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
          chatId: chat.chatId,
          visibility,
          joinByRequest: effectiveJoinByRequest,
          hideMembersList: effectiveHideMembersList,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.chat) {
        if (data.invite) {
          saveLocalInviteRecord(data.invite as ChatInvite);
        }
        emitChatUpdatedEvent({
          chatId: chat.chatId,
          visibility: data.chat.visibility,
          joinByRequest: data.chat.joinByRequest,
          hideMembersList: Boolean(data.chat.hideMembersList),
          inviteCode: data.chat.inviteCode,
        });
        return {
          visibility: data.chat.visibility,
          joinByRequest: data.chat.joinByRequest,
          hideMembersList: Boolean(data.chat.hideMembersList),
          inviteCode: data.chat.inviteCode,
          invite: data.invite,
        };
      }
      if (res.status === 403 || res.status === 400) {
        throw new Error(data?.error || 'Не удалось обновить настройки доступа');
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('Не удалось обновить') || err?.message?.includes('Только владелец')) {
      throw err;
    }
  }

  const inviteCode =
    chat.inviteCode && chat.inviteCode !== chat.chatId ? chat.inviteCode : generateInviteCode();
  const adminIds = Array.from(
    new Set([
      chat.ownerId,
      ...members
        .filter(m => m.role === 'owner' || m.role === 'admin' || m.role === 'moderator')
        .map(m => m.userId),
    ].filter(Boolean))
  ).slice(0, 50);

  if (hasCloudAuth && auth.currentUser && currentUid) {
    await updateDoc(doc(db, 'chats', chat.chatId), {
      visibility,
      joinByRequest: effectiveJoinByRequest,
      hideMembersList: effectiveHideMembersList,
      inviteCode,
      updatedAt: serverTimestamp(),
    });

    const invRef = doc(db, 'chat_invites', inviteCode);
    const invSnap = await getDoc(invRef).catch(() => null);
    if (invSnap && invSnap.exists()) {
      await updateDoc(invRef, {
        visibility,
        joinByRequest: effectiveJoinByRequest,
        adminIds: adminIds.length > 0 ? adminIds : [chat.ownerId],
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(invRef, {
        inviteCode,
        chatId: chat.chatId,
        chatType: chat.type === 'channel' ? 'channel' : 'group',
        name: String(chat.name || 'Чат').slice(0, 100),
        description: String(chat.description || '').slice(0, 500),
        avatarUrl: String(chat.avatarUrl || '').slice(0, 2000),
        visibility,
        joinByRequest: effectiveJoinByRequest,
        membersCount: Math.max(1, Number(chat.membersCount || members.length || 1)),
        ownerId: chat.ownerId,
        adminIds: adminIds.length > 0 ? adminIds : [chat.ownerId],
        createdBy: currentUid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  const localInvite: ChatInvite = {
    inviteCode,
    chatId: chat.chatId,
    chatType: chat.type === 'channel' ? 'channel' : 'group',
    name: chat.name,
    description: chat.description || '',
    avatarUrl: chat.avatarUrl || '',
    visibility,
    joinByRequest: effectiveJoinByRequest,
    membersCount: Math.max(1, Number(chat.membersCount || members.length || 1)),
    ownerId: chat.ownerId,
    adminIds: adminIds.length > 0 ? adminIds : [chat.ownerId],
    createdBy: currentUid || chat.ownerId,
    isActive: true,
  };
  saveLocalInviteRecord(localInvite);
  emitChatUpdatedEvent({
    chatId: chat.chatId,
    visibility,
    joinByRequest: effectiveJoinByRequest,
    hideMembersList: effectiveHideMembersList,
    inviteCode,
  });

  return {
    visibility,
    joinByRequest: effectiveJoinByRequest,
    hideMembersList: effectiveHideMembersList,
    inviteCode,
    invite: localInvite,
  };
}

export async function updateChatReactionSettings(params: {
  chat: Chat;
  reactionsMode: 'all' | 'selected' | 'off';
  allowedReactions: string[];
  maxReactionsPerMessage: number;
  currentUid?: string;
  hasCloudAuth: boolean;
}): Promise<{
  reactionsMode: 'all' | 'selected' | 'off';
  allowedReactions: string[];
  maxReactionsPerMessage: number;
}> {
  const { chat, currentUid, hasCloudAuth } = params;
  const reactionsMode: 'all' | 'selected' | 'off' =
    params.reactionsMode === 'selected' || params.reactionsMode === 'off'
      ? params.reactionsMode
      : 'all';
  const allowedReactions = Array.from(
    new Set(
      (params.allowedReactions || [])
        .filter((x): x is string => typeof x === 'string')
        .map(x => x.trim().slice(0, 16))
        .filter(Boolean)
    )
  ).slice(0, 16);
  const rawMax = Number(params.maxReactionsPerMessage);
  const maxReactionsPerMessage = Number.isFinite(rawMax)
    ? Math.max(1, Math.min(10, Math.round(rawMax)))
    : 5;

  let serverSaved = false;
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
          chatId: chat.chatId,
          reactionsMode,
          allowedReactions,
          maxReactionsPerMessage,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.chat) {
        serverSaved = true;
      } else if (res.status === 403 || res.status === 400) {
        throw new Error(data?.error || 'Не удалось обновить настройки реакций');
      }
    }
  } catch (err: any) {
    if (
      err?.message?.includes('Не удалось обновить') ||
      err?.message?.includes('Только владелец')
    ) {
      throw err;
    }
  }

  if (!serverSaved && hasCloudAuth && auth.currentUser && currentUid && getBackendMode() !== 'server_failover') {
    try {
      await updateDoc(doc(db, 'chats', chat.chatId), {
        reactionsMode,
        allowedReactions,
        maxReactionsPerMessage,
        updatedAt: serverTimestamp(),
      });
    } catch (err: any) {
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      } else {
        throw err;
      }
    }
  }

  await relayWriteBatch([
    {
      op: 'update',
      path: `chats/${chat.chatId}`,
      data: {
        reactionsMode,
        allowedReactions,
        maxReactionsPerMessage,
        updatedAt: '__SERVER_TIMESTAMP__',
      },
    },
  ]).catch(() => false);

  emitChatUpdatedEvent({
    chatId: chat.chatId,
    reactionsMode,
    allowedReactions,
    maxReactionsPerMessage,
  });

  return {
    reactionsMode,
    allowedReactions,
    maxReactionsPerMessage,
  };
}

export async function updateChatTagsSettings(params: {
  chat: Chat;
  tags?: string[];
  memberTags?: Record<string, string>;
  currentUid?: string;
  hasCloudAuth: boolean;
}): Promise<{
  tags: string[];
  memberTags: Record<string, string>;
}> {
  const { chat, currentUid, hasCloudAuth } = params;
  const rawTags = Array.isArray(params.tags)
    ? params.tags
    : Array.isArray(chat.tags)
    ? chat.tags
    : [];
  const tags = Array.from(
    new Set(
      rawTags
        .filter((x): x is string => typeof x === 'string')
        .map(x => x.replace(/^#+/, '').trim().slice(0, 24))
        .filter(Boolean)
    )
  ).slice(0, 10);

  const rawMemberTags =
    params.memberTags && typeof params.memberTags === 'object'
      ? params.memberTags
      : chat.memberTags || {};
  const memberTags: Record<string, string> = {};
  for (const [uidKey, val] of Object.entries(rawMemberTags)) {
    const cleanUid = String(uidKey || '').trim();
    if (!cleanUid || typeof val !== 'string') continue;
    const cleanVal = val.trim().slice(0, 24);
    if (!cleanVal) continue;
    memberTags[cleanUid] = cleanVal;
    if (Object.keys(memberTags).length >= 50) break;
  }

  let serverSaved = false;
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
          chatId: chat.chatId,
          tags,
          memberTags,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.chat) {
        serverSaved = true;
      } else if (res.status === 403 || res.status === 400) {
        throw new Error(data?.error || 'Не удалось обновить теги');
      }
    }
  } catch (err: any) {
    if (
      err?.message?.includes('Не удалось обновить') ||
      err?.message?.includes('Только владелец')
    ) {
      throw err;
    }
  }

  if (!serverSaved && hasCloudAuth && auth.currentUser && currentUid && getBackendMode() !== 'server_failover') {
    try {
      await updateDoc(doc(db, 'chats', chat.chatId), {
        tags,
        memberTags,
        updatedAt: serverTimestamp(),
      });
    } catch (err: any) {
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      } else {
        throw err;
      }
    }
  }

  await relayWriteBatch([
    {
      op: 'update',
      path: `chats/${chat.chatId}`,
      data: {
        tags,
        memberTags,
        updatedAt: '__SERVER_TIMESTAMP__',
      },
    },
  ]).catch(() => false);

  emitChatUpdatedEvent({
    chatId: chat.chatId,
    tags,
    memberTags,
  });

  return { tags, memberTags };
}

export function mergePendingJoinRequestsWithLocal(
  chatId: string,
  remoteItems: Array<ChatJoinRequest & { createdAtMs?: number }>
): Array<ChatJoinRequest & { createdAtMs?: number }> {
  const localMap = readLocalRequestsMap();
  const byId = new Map<string, ChatJoinRequest & { createdAtMs?: number }>();
  for (const r of remoteItems) {
    if (r?.chatId === chatId) {
      byId.set(r.requestId, r);
    }
  }
  for (const r of Object.values(localMap)) {
    if (r?.chatId === chatId) {
      const existing = byId.get(r.requestId);
      // Prefer reviewed local state if local already resolved it
      if (!existing || r.status !== 'pending') {
        byId.set(r.requestId, r);
      }
    }
  }
  return Array.from(byId.values())
    .filter(r => r.status === 'pending')
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

export async function listPendingJoinRequests(params: {
  chat: Chat;
  currentUid?: string;
  hasCloudAuth: boolean;
}): Promise<Array<ChatJoinRequest & { createdAtMs?: number }>> {
  const { chat, currentUid, hasCloudAuth } = params;
  if (!currentUid) return [];

  const mergeAndSort = (
    remoteItems: Array<ChatJoinRequest & { createdAtMs?: number }>
  ): Array<ChatJoinRequest & { createdAtMs?: number }> =>
    mergePendingJoinRequestsWithLocal(chat.chatId, remoteItems);

  try {
    const authHeaders = await getBearerAuthHeader(currentUid);
    if (authHeaders.Authorization) {
      const res = await fetch(
        resolveApiUrl(`/api/chats/join-requests/list?chatId=${encodeURIComponent(chat.chatId)}`),
        {
          headers: authHeaders,
          signal: AbortSignal.timeout(5000),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.requests)) {
        return mergeAndSort(data.requests);
      }
      if (res.status === 403 || res.status === 400) {
        return [];
      }
    }
  } catch {
    // fallback below
  }

  if (hasCloudAuth && auth.currentUser && getBackendMode() !== 'server_failover') {
    try {
      const colRef = collection(db, 'chat_join_requests');
      const isOwner = chat.ownerId === currentUid;
      const q = isOwner
        ? query(colRef, where('chatOwnerId', '==', currentUid))
        : query(colRef, where('adminIds', 'array-contains', currentUid));
      const snap = await Promise.race([
        getDocs(q),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 6500)),
      ]);
      const list: Array<ChatJoinRequest & { createdAtMs?: number }> = [];
      snap.forEach(d => {
        const data = d.data() as ChatJoinRequest;
        if (data.chatId === chat.chatId) {
          const tsSec = (data.createdAt as any)?.seconds;
          list.push({
            ...data,
            createdAtMs: typeof tsSec === 'number' ? tsSec * 1000 : Date.now(),
          });
        }
      });
      return mergeAndSort(list);
    } catch (err) {
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      }
      // fallback to relay / local cache below
    }
  }

  const relayRows = await relayReadCollection<ChatJoinRequest & { createdAtMs?: number }>(
    'chat_join_requests',
    100
  ).catch(() => []);
  return mergeAndSort(relayRows);
}

export async function submitInviteJoinOrRequest(params: {
  invite: ChatInvite;
  message?: string;
  profile: UserPublic | null;
  hasCloudAuth: boolean;
}): Promise<{
  mode: 'joined' | 'already_member' | 'requested';
  chatId: string;
  request?: ChatJoinRequest;
}> {
  const { invite, profile, hasCloudAuth } = params;
  const cleanMsg = String(params.message || '').trim().slice(0, 300);

  const safeDisplayName = String(profile?.displayName || '').trim().slice(0, 80) || 'Участник';
  const safeUsername = String(profile?.username || '').trim().slice(0, 40) || 'user';
  const safeAvatarUrl = String(profile?.avatarUrl || '').slice(0, 2000);

  try {
    const authHeaders = await getBearerAuthHeader(profile?.uid);
    if (authHeaders.Authorization) {
      const res = await fetch(resolveApiUrl('/api/chats/join-requests/submit'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          inviteCode: invite.inviteCode,
          chatId: invite.chatId,
          message: cleanMsg,
          displayName: safeDisplayName,
          username: safeUsername,
          avatarUrl: safeAvatarUrl,
        }),
        signal: AbortSignal.timeout(6000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.mode === 'requested') {
          if (data.request?.requestId) {
            const reqMap = readLocalRequestsMap();
            reqMap[String(data.request.requestId)] = {
              ...data.request,
              createdAtMs: Date.now(),
            };
            writeLocalRequestsMap(reqMap);
          }
          emitJoinRequestsUpdatedEvent(invite.chatId);
        }
        return data;
      }
      if (res.status === 400 || res.status === 403 || res.status === 410) {
        throw new Error(data?.error || 'Не удалось присоединиться к чату');
      }
    }
  } catch (err: any) {
    if (
      err?.message?.includes('Не удалось') ||
      err?.message?.includes('устарела') ||
      err?.message?.includes('действующая') ||
      err?.message?.includes('отозвана')
    ) {
      throw err;
    }
  }

  if (!profile?.uid) {
    throw new Error('Необходима авторизация');
  }
  const myUid = profile.uid;

  if (hasCloudAuth && auth.currentUser && getBackendMode() !== 'server_failover') {
    try {
      // Check if already a member
      const memSnap = await Promise.race([
        getDoc(doc(db, 'chats', invite.chatId, 'members', myUid)),
        new Promise<null>(res => setTimeout(() => res(null), 5000)),
      ]).catch(() => null);
      if (memSnap && memSnap.exists()) {
        await updateDoc(doc(db, 'users', myUid, 'memberships', invite.chatId), {
          isHidden: false,
          hasLeft: false,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        return { mode: 'already_member', chatId: invite.chatId };
      }

      if (!invite.joinByRequest) {
        await setDoc(doc(db, 'chats', invite.chatId, 'members', myUid), {
          chatId: invite.chatId,
          userId: myUid,
          role: 'member',
          displayName: String(profile.displayName || 'Участник').slice(0, 80),
          avatarUrl: String(profile.avatarUrl || '').slice(0, 2000),
          joinedAt: serverTimestamp(),
        });

        const userMemRef = doc(db, 'users', myUid, 'memberships', invite.chatId);
        const userMemSnap = await getDoc(userMemRef).catch(() => null);
        if (userMemSnap && userMemSnap.exists()) {
          await updateDoc(userMemRef, {
            isHidden: false,
            hasLeft: false,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        } else {
          await setDoc(userMemRef, {
            userId: myUid,
            chatId: invite.chatId,
            role: 'member',
            isPinned: false,
            isMuted: false,
            isHidden: false,
            hasLeft: false,
            joinedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        try {
          const chatSnap = await getDoc(doc(db, 'chats', invite.chatId));
          if (chatSnap.exists()) {
            const cData = chatSnap.data() as Chat;
            const nextCount = Number(cData.membersCount || 1) + 1;
            await updateDoc(doc(db, 'chats', invite.chatId), {
              lastMessageText: cData.lastMessageText,
              lastMessageType: cData.lastMessageType,
              lastMessageSenderId: myUid,
              membersCount: nextCount,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            await updateDoc(doc(db, 'chat_invites', invite.inviteCode), {
              membersCount: nextCount,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        } catch {
          // ignore non-critical counter sync
        }

        return { mode: 'joined', chatId: invite.chatId };
      }

      // Requires approval -> create/update pending join request
      const requestId = `${invite.chatId}_${myUid}`;
      const reqRef = doc(db, 'chat_join_requests', requestId);
      const existingReqSnap = await getDoc(reqRef).catch(() => null);

      if (existingReqSnap && existingReqSnap.exists()) {
        const prevData = existingReqSnap.data() as ChatJoinRequest;
        if (prevData.status === 'pending') {
          return { mode: 'requested', chatId: invite.chatId, request: prevData };
        }
        if (prevData.status === 'rejected') {
          await updateDoc(reqRef, {
            status: 'pending',
            message: cleanMsg,
            inviteCode: invite.inviteCode,
            updatedAt: serverTimestamp(),
          });
          const updatedReq: ChatJoinRequest = {
            ...prevData,
            status: 'pending',
            message: cleanMsg,
            inviteCode: invite.inviteCode,
          };
          emitJoinRequestsUpdatedEvent(invite.chatId);
          return { mode: 'requested', chatId: invite.chatId, request: updatedReq };
        }
      }

      const reqDoc: ChatJoinRequest = {
        requestId,
        chatId: invite.chatId,
        chatType: invite.chatType,
        chatName: invite.name.slice(0, 100),
        chatOwnerId: invite.ownerId,
        adminIds:
          invite.adminIds && invite.adminIds.length > 0 ? invite.adminIds : [invite.ownerId],
        userId: myUid,
        displayName: safeDisplayName,
        username: safeUsername,
        avatarUrl: safeAvatarUrl,
        inviteCode: invite.inviteCode,
        message: cleanMsg,
        status: 'pending',
      };

      await setDoc(reqRef, {
        ...reqDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const reqMap = readLocalRequestsMap();
      reqMap[requestId] = { ...reqDoc, createdAtMs: Date.now() };
      writeLocalRequestsMap(reqMap);
      emitJoinRequestsUpdatedEvent(invite.chatId);
      return { mode: 'requested', chatId: invite.chatId, request: reqDoc };
    } catch (err) {
      if (!isFirebaseDegradedError(err)) {
        throw err;
      }
      markFirebaseFailure(err);
    }
  }

  // Relay / Local fallback
  if (!invite.joinByRequest) {
    await relayWriteBatch([
      {
        op: 'set',
        path: `chats/${invite.chatId}/members/${myUid}`,
        data: {
          chatId: invite.chatId,
          userId: myUid,
          role: 'member',
          displayName: safeDisplayName,
          avatarUrl: safeAvatarUrl,
          joinedAt: '__SERVER_TIMESTAMP__',
        },
      },
    ]).catch(() => false);
    return { mode: 'joined', chatId: invite.chatId };
  }
  const requestId = `${invite.chatId}_${myUid}`;
  const reqMap = readLocalRequestsMap();
  const localReq: ChatJoinRequest & { createdAtMs?: number } = {
    requestId,
    chatId: invite.chatId,
    chatType: invite.chatType,
    chatName: invite.name,
    chatOwnerId: invite.ownerId,
    adminIds: invite.adminIds && invite.adminIds.length > 0 ? invite.adminIds : [invite.ownerId],
    userId: myUid,
    displayName: safeDisplayName,
    username: safeUsername,
    avatarUrl: safeAvatarUrl,
    inviteCode: invite.inviteCode,
    message: cleanMsg,
    status: 'pending',
    createdAtMs: Date.now(),
  };
  reqMap[requestId] = localReq;
  writeLocalRequestsMap(reqMap);
  await relayWriteBatch([
    {
      op: 'set',
      path: `chat_join_requests/${requestId}`,
      data: {
        ...localReq,
        createdAt: '__SERVER_TIMESTAMP__',
        updatedAt: '__SERVER_TIMESTAMP__',
      },
    },
  ]).catch(() => false);
  emitJoinRequestsUpdatedEvent(invite.chatId);
  return { mode: 'requested', chatId: invite.chatId, request: localReq };
}

export async function reviewJoinRequestAction(params: {
  requestObj: ChatJoinRequest;
  chat: Chat;
  decision: 'approve' | 'reject';
  currentUid?: string;
  hasCloudAuth: boolean;
}): Promise<{ ok: true; status: 'approved' | 'rejected'; membersCount?: number }> {
  const { requestObj, chat, decision, currentUid, hasCloudAuth } = params;
  const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
  const applicantUid = requestObj.userId;

  const persistLocalReviewedState = (nextCountValue: number) => {
    const reqMap = readLocalRequestsMap();
    reqMap[requestObj.requestId] = {
      ...requestObj,
      ...(reqMap[requestObj.requestId] || {}),
      status: nextStatus,
      reviewedBy: currentUid,
    };
    writeLocalRequestsMap(reqMap);
    emitJoinRequestsUpdatedEvent(chat.chatId);
    if (decision === 'approve') {
      emitChatMemberAddedEvent(chat.chatId, {
        chatId: chat.chatId,
        userId: applicantUid,
        role: 'member',
        displayName: String(requestObj.displayName || 'Участник').slice(0, 80),
        avatarUrl: String(requestObj.avatarUrl || '').slice(0, 2000),
      });
      emitChatUpdatedEvent({ chatId: chat.chatId, membersCount: nextCountValue });
    }
  };

  try {
    const authHeaders = await getBearerAuthHeader(currentUid);
    if (authHeaders.Authorization) {
      const res = await fetch(resolveApiUrl('/api/chats/join-requests/review'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          requestId: requestObj.requestId,
          chatId: chat.chatId,
          decision,
          action: decision,
          membersCount: Number(chat.membersCount || 1),
        }),
        signal: AbortSignal.timeout(6500),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const finalCount =
          typeof data.membersCount === 'number'
            ? data.membersCount
            : decision === 'approve'
            ? Number(chat.membersCount || 1) + 1
            : Number(chat.membersCount || 1);
        persistLocalReviewedState(finalCount);
        return {
          ok: true,
          status: data.status || nextStatus,
          membersCount: finalCount,
        };
      }
      if (res.status === 403 || res.status === 400 || res.status === 409) {
        throw new Error(data?.error || 'Не удалось обработать заявку');
      }
    }
  } catch (err: any) {
    if (
      err?.message?.includes('рассмотрена') ||
      err?.message?.includes('Только владелец') ||
      err?.message?.includes('Некорректный')
    ) {
      throw err;
    }
  }

  let nextCount = Number(chat.membersCount || 1);
  const relayOps: RelayBatchOp[] = [
    {
      op: 'set',
      path: `chat_join_requests/${requestObj.requestId}`,
      data: {
        ...requestObj,
        status: nextStatus,
        reviewedBy: currentUid || chat.ownerId,
        updatedAt: '__SERVER_TIMESTAMP__',
      },
    },
  ];
  if (decision === 'approve') {
    nextCount = Number(chat.membersCount || 1) + 1;
    relayOps.push(
      {
        op: 'set',
        path: `chats/${chat.chatId}/members/${applicantUid}`,
        data: {
          chatId: chat.chatId,
          userId: applicantUid,
          role: 'member',
          displayName: String(requestObj.displayName || 'Участник').slice(0, 80),
          avatarUrl: String(requestObj.avatarUrl || '').slice(0, 2000),
          joinedAt: '__SERVER_TIMESTAMP__',
        },
      },
      {
        op: 'set',
        path: `users/${applicantUid}/memberships/${chat.chatId}`,
        data: {
          userId: applicantUid,
          chatId: chat.chatId,
          role: 'member',
          reviewedBy: currentUid || chat.ownerId,
          isPinned: false,
          isMuted: false,
          isHidden: false,
          hasLeft: false,
          joinedAt: '__SERVER_TIMESTAMP__',
          updatedAt: '__SERVER_TIMESTAMP__',
        },
      },
      {
        op: 'update',
        path: `chats/${chat.chatId}`,
        data: {
          membersCount: nextCount,
          updatedAt: '__SERVER_TIMESTAMP__',
        },
      }
    );
  }

  if (hasCloudAuth && auth.currentUser && currentUid && getBackendMode() !== 'server_failover') {
    try {
      const reqRef = doc(db, 'chat_join_requests', requestObj.requestId);
      await Promise.race([
        updateDoc(reqRef, {
          status: nextStatus,
          reviewedBy: currentUid,
          updatedAt: serverTimestamp(),
        }).catch(async err => {
          const code = String(err?.code || '').toLowerCase();
          if (code.includes('not-found')) {
            return;
          }
          throw err;
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), 7500)),
      ]);

      if (decision === 'approve') {
        const memberDocRef = doc(db, 'chats', chat.chatId, 'members', applicantUid);
        const existingMem = await getDoc(memberDocRef).catch(() => null);
        if (existingMem && existingMem.exists()) {
          if (existingMem.data()?.role !== 'member') {
            await updateDoc(memberDocRef, { role: 'member' }).catch(() => {});
          }
          nextCount = Number(chat.membersCount || 1);
        } else {
          await setDoc(memberDocRef, {
            chatId: chat.chatId,
            userId: applicantUid,
            role: 'member',
            displayName: String(requestObj.displayName || '').trim().slice(0, 80) || 'Участник',
            avatarUrl: String(requestObj.avatarUrl || '').slice(0, 2000),
            joinedAt: serverTimestamp(),
          });
          await updateDoc(doc(db, 'chats', chat.chatId), {
            membersCount: nextCount,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          if (chat.inviteCode) {
            await updateDoc(doc(db, 'chat_invites', chat.inviteCode), {
              membersCount: nextCount,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }

        const memRef = doc(db, 'users', applicantUid, 'memberships', chat.chatId);
        await setDoc(memRef, {
          userId: applicantUid,
          chatId: chat.chatId,
          role: 'member',
          isPinned: false,
          isMuted: false,
          isHidden: false,
          hasLeft: false,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(async () => {
          await updateDoc(memRef, {
            role: 'member',
            isHidden: false,
            hasLeft: false,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        });
      }

      persistLocalReviewedState(nextCount);
      return { ok: true, status: nextStatus, membersCount: nextCount };
    } catch (err) {
      if (isFirebaseDegradedError(err)) {
        markFirebaseFailure(err);
      } else {
        // Still attempt relay mirror before failing if Firestore rule/doc edge case occurred
        const relayed = await relayWriteBatch(relayOps).catch(() => false);
        if (relayed) {
          persistLocalReviewedState(nextCount);
          return { ok: true, status: nextStatus, membersCount: nextCount };
        }
        throw err;
      }
    }
  }

  await relayWriteBatch(relayOps).catch(() => false);
  persistLocalReviewedState(nextCount);
  return { ok: true, status: nextStatus, membersCount: nextCount };
}

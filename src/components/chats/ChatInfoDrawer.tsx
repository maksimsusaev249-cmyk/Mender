import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  X,
  Loader2,
  Users,
  Crown,
  Shield,
  ShieldCheck,
  UserMinus,
  Sparkles,
  Pin,
  VolumeX,
  Ban,
  ShieldAlert,
  Image as ImageIcon,
  Film,
  Mic,
  Phone,
  Video,
  Search,
  Archive,
  ArchiveRestore,
  Trash2,
  LogOut,
  QrCode,
  Copy,
  Check,
  Globe,
  Lock,
  Share2,
  RefreshCw,
  UserCheck,
  ChevronRight,
  EyeOff,
  MessageSquare,
  MessageSquareOff,
  Camera,
  Tag,
  Hash,
  SlidersHorizontal,
  Plus,
} from 'lucide-react';
import { Chat, ChatInvite, ChatJoinRequest, ChatMember, Message, UserPublic, VisibilityType } from '../../types';
import { getSyncCachedMediaUrl, resolvePlayableMediaUrl } from '../../utils/media';
import { OfflineMediaImage, OfflineMediaVideo } from '../common/OfflineMedia';
import { LeaveChatModal } from './LeaveChatModal';
import { MenderPlusBadge } from '../common/MenderPlusBadge';
import { StoriesStrip, HighlightsStrip } from '../stories/StoriesAndHighlights';
import QRCode from 'qrcode';
import { auth } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import {
  buildDirectUserInviteCode,
  buildInviteShareUrl,
  ensureOrRotateChatInvite,
  listPendingJoinRequests,
  resolveChatInvitePreview,
  reviewJoinRequestAction,
  saveDirectUserInviteHint,
  updateChatAccessSettings,
  updateChatReactionSettings,
  updateChatTagsSettings,
} from '../../utils/chatInvites';
import {
  ChatReactionsMode,
  clampMaxReactionsPerMessage,
  DEFAULT_CHAT_MAX_REACTIONS,
  DEFAULT_QUICK_REACTIONS,
  extractSingleEmojiToken,
  MAX_ALLOWED_CHAT_REACTIONS,
  MAX_CHAT_MAX_REACTIONS,
  MIN_CHAT_MAX_REACTIONS,
  normalizeChatReactionsMode,
  REACTION_EMOJI_CATALOG,
  sanitizeReactionsList,
} from '../../utils/reactionConfig';

const ROLE_LABELS: Record<string, string> = {
  owner: 'Владелец',
  admin: 'Администратор',
  moderator: 'Модератор',
  member: 'Участник',
};

interface ChatInfoDrawerProps {
  activeChat: Chat;
  otherUser?: UserPublic;
  blockedOtherUser: boolean;
  myUid?: string;
  activeChatMembers: ChatMember[];
  candidateUsersToAdd?: UserPublic[];
  messages: Message[];
  canManageMembers: boolean;
  isOwnerOrAdmin: boolean;
  onClose: () => void;
  onOpenUserProfile: (userOrUid: UserPublic | string) => void;
  onStartCall: (type: 'audio' | 'video', targetChat: Chat) => void;
  onOpenWallpaperModal: () => void;
  onTogglePinChat: (chatId: string) => void;
  onToggleMuteChat: (chatId: string) => void;
  onToggleArchiveChat: (chatId: string) => void;
  onDeleteChatForMe: (chatId: string) => Promise<void>;
  onDeleteChatForBoth: (chatId: string) => Promise<void>;
  onBlockToggle: (uid: string, currentlyBlocked: boolean) => void;
  onOpenReportModal: () => void;
  onOpenSearchInChat: () => void;
  onOpenLightbox: (url: string) => void;
  onAddMember?: (
    chatId: string,
    contactOrUser: UserPublic | string,
    role: 'member' | 'moderator' | 'admin'
  ) => Promise<void>;
  onUpdateMemberRole: (
    chatId: string,
    memberUid: string,
    newRole: 'admin' | 'moderator' | 'member'
  ) => Promise<void>;
  onRemoveMember: (chatId: string, memberUid: string) => Promise<void>;
  initialModal?: 'qr' | 'requests' | 'members' | null;
}

export const ChatInfoDrawer: React.FC<ChatInfoDrawerProps> = ({
  activeChat,
  otherUser,
  blockedOtherUser,
  myUid,
  activeChatMembers,
  messages,
  canManageMembers,
  isOwnerOrAdmin,
  onClose,
  onOpenUserProfile,
  onStartCall,
  onOpenWallpaperModal,
  onTogglePinChat,
  onToggleMuteChat,
  onToggleArchiveChat,
  onDeleteChatForMe,
  onDeleteChatForBoth,
  onBlockToggle,
  onOpenReportModal,
  onOpenSearchInChat,
  onOpenLightbox,
  onUpdateMemberRole,
  onRemoveMember,
  initialModal = null,
}) => {
  const { profile: myProfile, isCloudSession, isEmailVerificationPending, menderPlus } = useAuth();
  const hasCloudAuth = Boolean(isCloudSession && !isEmailVerificationPending && auth.currentUser);

  const [drawerTab, setDrawerTab] = useState<'overview' | 'media'>('overview');
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [deletingChat, setDeletingChat] = useState(false);
  const [showQrModal, setShowQrModal] = useState(initialModal === 'qr');
  const [showRequestsModal, setShowRequestsModal] = useState(initialModal === 'requests');
  const [showMembersModal, setShowMembersModal] = useState(initialModal === 'members');
  const [membersSearchQuery, setMembersSearchQuery] = useState('');
  const [directQrTarget, setDirectQrTarget] = useState<'self' | 'peer'>('self');

  const [inviteData, setInviteData] = useState<ChatInvite | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [joinRequests, setJoinRequests] = useState<Array<ChatJoinRequest & { createdAtMs?: number }>>(
    []
  );
  const [loadingInvite, setLoadingInvite] = useState(false);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [sharedFeedback, setSharedFeedback] = useState<string | null>(null);
  const [rotatingInvite, setRotatingInvite] = useState(false);
  const [reviewingRequestId, setReviewingRequestId] = useState<string | null>(null);
  const [requestFeedback, setRequestFeedback] = useState<string | null>(null);

  const [currentVisibility, setCurrentVisibility] = useState<VisibilityType>(
    activeChat.visibility === 'private' ? 'private' : 'public'
  );
  const [currentJoinByRequest, setCurrentJoinByRequest] = useState<boolean>(
    typeof activeChat.joinByRequest === 'boolean'
      ? activeChat.joinByRequest
      : activeChat.visibility === 'private'
  );
  const [currentHideMembersList, setCurrentHideMembersList] = useState<boolean>(
    activeChat.type === 'channel' ? true : Boolean(activeChat.hideMembersList)
  );
  const [savingAccessSettings, setSavingAccessSettings] = useState(false);
  const [accessFeedback, setAccessFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [reactionsMode, setReactionsMode] = useState<ChatReactionsMode>(() =>
    normalizeChatReactionsMode(activeChat.reactionsMode)
  );
  const [allowedReactions, setAllowedReactions] = useState<string[]>(() => {
    const clean = sanitizeReactionsList(
      activeChat.allowedReactions,
      MAX_ALLOWED_CHAT_REACTIONS,
      false
    );
    return clean.length > 0 ? clean : [...DEFAULT_QUICK_REACTIONS];
  });
  const [maxReactionsPerMessage, setMaxReactionsPerMessage] = useState<number>(() =>
    clampMaxReactionsPerMessage(activeChat.maxReactionsPerMessage, DEFAULT_CHAT_MAX_REACTIONS)
  );
  const [customChatReactionInput, setCustomChatReactionInput] = useState('');
  const [savingReactionSettings, setSavingReactionSettings] = useState(false);
  const [reactionSettingsFeedback, setReactionSettingsFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [managementTab, setManagementTab] = useState<'access' | 'reactions' | 'tags'>('access');
  const [chatTags, setChatTags] = useState<string[]>(() =>
    Array.isArray(activeChat.tags)
      ? activeChat.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 10)
      : []
  );
  const [memberTagsMap, setMemberTagsMap] = useState<Record<string, string>>(() =>
    activeChat.memberTags && typeof activeChat.memberTags === 'object'
      ? { ...activeChat.memberTags }
      : {}
  );
  const [tagInput, setTagInput] = useState('');
  const [selectedTagMemberUid, setSelectedTagMemberUid] = useState<string>('');
  const [memberTagInput, setMemberTagInput] = useState('');
  const [savingTags, setSavingTags] = useState(false);
  const [tagsFeedback, setTagsFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const isSystemChat =
    activeChat.peerUserId === 'mender_security_bot' ||
    activeChat.chatId.startsWith('chat_system_security_') ||
    activeChat.peerUserId === 'mender_channels_bot' ||
    activeChat.chatId.startsWith('chat_system_channels_');
  const canManageGroupChannel =
    activeChat.type !== 'direct' && !isSystemChat && (isOwnerOrAdmin || canManageMembers);

  useEffect(() => {
    setReactionsMode(normalizeChatReactionsMode(activeChat.reactionsMode));
    const clean = sanitizeReactionsList(
      activeChat.allowedReactions,
      MAX_ALLOWED_CHAT_REACTIONS,
      false
    );
    setAllowedReactions(clean.length > 0 ? clean : [...DEFAULT_QUICK_REACTIONS]);
    setMaxReactionsPerMessage(
      clampMaxReactionsPerMessage(activeChat.maxReactionsPerMessage, DEFAULT_CHAT_MAX_REACTIONS)
    );
  }, [
    activeChat.chatId,
    activeChat.reactionsMode,
    activeChat.allowedReactions,
    activeChat.maxReactionsPerMessage,
  ]);

  useEffect(() => {
    setChatTags(
      Array.isArray(activeChat.tags)
        ? activeChat.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 10)
        : []
    );
    setMemberTagsMap(
      activeChat.memberTags && typeof activeChat.memberTags === 'object'
        ? { ...activeChat.memberTags }
        : {}
    );
  }, [activeChat.chatId, activeChat.tags, activeChat.memberTags]);

  useEffect(() => {
    if (activeChatMembers.length === 0) return;
    const stillValid = selectedTagMemberUid && activeChatMembers.some(m => m.userId === selectedTagMemberUid);
    if (!stillValid) {
      const preferred =
        activeChatMembers.find(m => m.userId === myUid)?.userId || activeChatMembers[0].userId;
      setSelectedTagMemberUid(preferred);
      setMemberTagInput(memberTagsMap[preferred] || '');
    }
  }, [activeChatMembers, myUid, selectedTagMemberUid]);

  const handleSaveTags = async (
    nextTags: string[],
    nextMemberTags: Record<string, string>,
    successMsg?: string
  ) => {
    if (savingTags || !canManageGroupChannel) return;
    setSavingTags(true);
    setTagsFeedback(null);
    try {
      const saved = await updateChatTagsSettings({
        chat: activeChat,
        tags: nextTags,
        memberTags: nextMemberTags,
        currentUid: myUid,
        hasCloudAuth,
      });
      setChatTags(saved.tags);
      setMemberTagsMap(saved.memberTags);
      setTagsFeedback({
        type: 'ok',
        text: successMsg || 'Теги обновлены',
      });
    } catch (err: any) {
      setTagsFeedback({
        type: 'err',
        text: err?.message || 'Не удалось сохранить теги',
      });
    } finally {
      setSavingTags(false);
    }
  };

  const handleAddChatTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, 24);
    if (!clean) return;
    if (chatTags.some(t => t.toLowerCase() === clean.toLowerCase())) {
      setTagInput('');
      return;
    }
    if (chatTags.length >= 10) {
      setTagsFeedback({ type: 'err', text: 'Можно добавить максимум 10 тегов' });
      return;
    }
    const next = [...chatTags, clean];
    setChatTags(next);
    setTagInput('');
    void handleSaveTags(next, memberTagsMap, `Тег #${clean} добавлен`);
  };

  const handleRemoveChatTag = (tagToRemove: string) => {
    const next = chatTags.filter(t => t !== tagToRemove);
    setChatTags(next);
    void handleSaveTags(next, memberTagsMap, `Тег #${tagToRemove} удалён`);
  };

  const handleSaveMemberTag = (targetUid: string, rawLabel: string) => {
    if (!targetUid) return;
    const clean = rawLabel.trim().replace(/\s+/g, ' ').slice(0, 24);
    const nextMemberTags: Record<string, string> = { ...memberTagsMap };
    if (clean) {
      nextMemberTags[targetUid] = clean;
    } else {
      delete nextMemberTags[targetUid];
    }
    setMemberTagsMap(nextMemberTags);
    setMemberTagInput(clean);
    const memberName =
      activeChatMembers.find(m => m.userId === targetUid)?.displayName || 'участника';
    void handleSaveTags(
      chatTags,
      nextMemberTags,
      clean ? `Тег «${clean}» назначен для ${memberName}` : `Тег снят у ${memberName}`
    );
  };

  const handleSaveReactionSettings = async (
    nextMode: ChatReactionsMode = reactionsMode,
    nextAllowed: string[] = allowedReactions,
    nextMaxPerMsg: number = maxReactionsPerMessage
  ) => {
    if (savingReactionSettings || !canManageGroupChannel) return;
    setSavingReactionSettings(true);
    setReactionSettingsFeedback(null);
    const effectiveAllowed =
      nextAllowed.length > 0
        ? sanitizeReactionsList(nextAllowed, MAX_ALLOWED_CHAT_REACTIONS, false)
        : [...DEFAULT_QUICK_REACTIONS];
    const effectiveMax = clampMaxReactionsPerMessage(nextMaxPerMsg, DEFAULT_CHAT_MAX_REACTIONS);
    try {
      const saved = await updateChatReactionSettings({
        chat: activeChat,
        reactionsMode: nextMode,
        allowedReactions: effectiveAllowed,
        maxReactionsPerMessage: effectiveMax,
        currentUid: myUid,
        hasCloudAuth,
      });
      setReactionsMode(saved.reactionsMode);
      setAllowedReactions(
        saved.allowedReactions.length > 0 ? saved.allowedReactions : [...DEFAULT_QUICK_REACTIONS]
      );
      setMaxReactionsPerMessage(saved.maxReactionsPerMessage);
      setReactionSettingsFeedback({
        type: 'ok',
        text:
          saved.reactionsMode === 'off'
            ? 'Реакции в чате выключены'
            : saved.reactionsMode === 'selected'
            ? `Выбрано реакций: ${saved.allowedReactions.length}/16 · до ${saved.maxReactionsPerMessage} на сообщение`
            : `Включены все реакции · до ${saved.maxReactionsPerMessage} на сообщение`,
      });
    } catch (err: any) {
      setReactionSettingsFeedback({
        type: 'err',
        text: err?.message || 'Не удалось сохранить настройки реакций',
      });
    } finally {
      setSavingReactionSettings(false);
    }
  };

  const { setChatCallChatEnabled, updateGroupOrChannelAvatar } = useChat();
  const [savingCallChatSetting, setSavingCallChatSetting] = useState(false);
  const [uploadingGroupAvatar, setUploadingGroupAvatar] = useState(false);
  const [groupAvatarError, setGroupAvatarError] = useState<string | null>(null);
  const groupAvatarInputRef = React.useRef<HTMLInputElement>(null);
  const [callChatFeedback, setCallChatFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const isCallChatEnabled = activeChat.callChatEnabled !== false;
  const canManageCallChat = activeChat.type === 'direct' || canManageGroupChannel;

  const handleToggleCallChat = async (enabled: boolean) => {
    if (savingCallChatSetting) return;
    setSavingCallChatSetting(true);
    setCallChatFeedback(null);
    try {
      const ok = await setChatCallChatEnabled(activeChat.chatId, enabled);
      if (ok) {
        setCallChatFeedback({
          type: 'ok',
          text: enabled ? 'Чат внутри звонка включён' : 'Чат внутри звонка отключён',
        });
      } else {
        setCallChatFeedback({
          type: 'err',
          text: 'Не удалось сохранить настройки чата звонка',
        });
      }
    } catch (err: any) {
      setCallChatFeedback({
        type: 'err',
        text: err?.message || 'Ошибка изменения настроек чата звонка',
      });
    } finally {
      setSavingCallChatSetting(false);
      setTimeout(() => setCallChatFeedback(null), 3500);
    }
  };

  const canStartCalls =
    !isSystemChat &&
    (activeChat.type !== 'channel' || canManageMembers || isOwnerOrAdmin);
  const canDeleteForBoth =
    !isSystemChat &&
    (activeChat.type === 'direct' || (Boolean(myUid) && activeChat.ownerId === myUid));

  const isChannelChat = activeChat.type === 'channel';
  const isGroupChat = activeChat.type === 'group';
  const canViewMembersList =
    activeChat.type !== 'direct' &&
    !isSystemChat &&
    (canManageMembers || (isGroupChat && !currentHideMembersList));
  const totalMembersCount = Math.max(
    activeChat.membersCount || 1,
    canViewMembersList ? activeChatMembers.length : 1
  );
  const membersMenuTitle = isChannelChat ? 'Список подписчиков' : 'Список участников';

  const rolePriority: Record<string, number> = {
    owner: 0,
    admin: 1,
    moderator: 2,
    member: 3,
  };
  const filteredMembers = activeChatMembers
    .filter(member => {
      const q = membersSearchQuery.trim().toLowerCase();
      if (!q) return true;
      const roleTitle = (ROLE_LABELS[member.role] || member.role).toLowerCase();
      return (
        (member.displayName || '').toLowerCase().includes(q) ||
        roleTitle.includes(q)
      );
    })
    .slice()
    .sort((a, b) => {
      const pa = rolePriority[a.role] ?? 9;
      const pb = rolePriority[b.role] ?? 9;
      if (pa !== pb) return pa - pb;
      return (a.displayName || '').localeCompare(b.displayName || '', 'ru');
    });

  const mediaMessages = messages.filter(
    m => m.type === 'image' || m.type === 'video' || m.type === 'video_circle'
  );
  const voiceMessages = messages.filter(m => m.type === 'voice');

  const generateQrForCode = async (code: string) => {
    if (!code) return;
    const shareUrl = buildInviteShareUrl(code);
    try {
      const qrcodeUrl = await QRCode.toDataURL(shareUrl, {
        width: 220,
        margin: 2,
        color: { dark: '#19191A', light: '#FFFFFF' },
      });
      setQrDataUrl(qrcodeUrl);
    } catch {
      setQrDataUrl('');
    }
  };

  useEffect(() => {
    setCurrentVisibility(activeChat.visibility === 'private' ? 'private' : 'public');
    setCurrentJoinByRequest(
      typeof activeChat.joinByRequest === 'boolean'
        ? activeChat.joinByRequest
        : activeChat.visibility === 'private'
    );
    setCurrentHideMembersList(
      activeChat.type === 'channel' ? true : Boolean(activeChat.hideMembersList)
    );
  }, [activeChat.chatId, activeChat.type, activeChat.visibility, activeChat.joinByRequest, activeChat.hideMembersList]);

  useEffect(() => {
    if (initialModal === 'members') setShowMembersModal(true);
    else if (initialModal === 'qr') setShowQrModal(true);
    else if (initialModal === 'requests') setShowRequestsModal(true);
  }, [initialModal]);

  useEffect(() => {
    const onSubModalEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showMembersModal) {
        e.preventDefault();
        e.stopPropagation();
        setShowMembersModal(false);
      } else if (showQrModal) {
        e.preventDefault();
        e.stopPropagation();
        setShowQrModal(false);
      } else if (showRequestsModal) {
        e.preventDefault();
        e.stopPropagation();
        setShowRequestsModal(false);
      }
    };
    window.addEventListener('keydown', onSubModalEsc, true);
    return () => window.removeEventListener('keydown', onSubModalEsc, true);
  }, [showMembersModal, showQrModal, showRequestsModal]);

  const loadInviteAndRequests = async () => {
    if (activeChat.type === 'direct' || isSystemChat) return;
    setLoadingInvite(true);
    setInviteError(null);

    try {
      let resolvedInvite: ChatInvite | null = null;
      const lookupKey = activeChat.inviteCode || activeChat.chatId;
      try {
        const preview = await resolveChatInvitePreview({
          codeOrUrl: lookupKey,
          localChatHint: activeChat,
          currentUid: myUid,
          isMemberHint: true,
          hasCloudAuth,
        });
        resolvedInvite = preview.invite;
      } catch {
        resolvedInvite = null;
      }

      if (
        canManageGroupChannel &&
        (!resolvedInvite ||
          !resolvedInvite.inviteCode ||
          resolvedInvite.inviteCode === activeChat.chatId)
      ) {
        resolvedInvite = await ensureOrRotateChatInvite({
          chat: activeChat,
          forceNew: false,
          joinByRequest: currentJoinByRequest,
          currentUid: myUid,
          members: activeChatMembers,
          hasCloudAuth,
        });
      }

      if (resolvedInvite) {
        setInviteData(resolvedInvite);
        await generateQrForCode(resolvedInvite.inviteCode);
      } else if (activeChat.inviteCode) {
        await generateQrForCode(activeChat.inviteCode);
      } else {
        setInviteError('Пригласительная ссылка ещё не создана администратором.');
      }
    } catch (err: any) {
      setInviteError(err?.message || 'Не удалось загрузить QR-код и ссылку');
    } finally {
      setLoadingInvite(false);
    }

    if (canManageGroupChannel) {
      setLoadingRequests(true);
      try {
        const reqs = await listPendingJoinRequests({
          chat: activeChat,
          currentUid: myUid,
          hasCloudAuth,
        });
        setJoinRequests(reqs);
      } catch {
        setJoinRequests([]);
      } finally {
        setLoadingRequests(false);
      }
    }
  };

  const isDirectChat = activeChat.type === 'direct' && !isSystemChat;
  const resolvedPeerUid =
    otherUser?.uid ||
    (activeChat.peerUserId && activeChat.peerUserId !== myUid
      ? activeChat.peerUserId
      : activeChat.ownerId && activeChat.ownerId !== myUid
      ? activeChat.ownerId
      : '');
  const canSwitchDirectQrTarget = Boolean(
    isDirectChat && myUid && resolvedPeerUid && resolvedPeerUid !== myUid
  );

  useEffect(() => {
    if (!isDirectChat) return;
    setLoadingInvite(true);
    setInviteError(null);
    const usePeer = directQrTarget === 'peer' && canSwitchDirectQrTarget;
    const targetUid = usePeer ? resolvedPeerUid : myUid || resolvedPeerUid;
    if (!targetUid) {
      setQrDataUrl('');
      setInviteError('Не удалось определить профиль для QR-кода');
      setLoadingInvite(false);
      return;
    }

    if (usePeer) {
      saveDirectUserInviteHint({
        uid: resolvedPeerUid,
        displayName: otherUser?.displayName || activeChat.name,
        username: otherUser?.username,
        avatarUrl: otherUser?.avatarUrl || activeChat.avatarUrl,
        bio: otherUser?.bio,
        viewerUid: myUid,
      });
    } else if (myProfile?.uid) {
      saveDirectUserInviteHint({
        uid: myProfile.uid,
        displayName: myProfile.displayName,
        username: myProfile.username,
        avatarUrl: myProfile.avatarUrl,
        bio: myProfile.bio,
        viewerUid: myProfile.uid,
      });
    }

    const directCode = buildDirectUserInviteCode(targetUid);
    void generateQrForCode(directCode).finally(() => setLoadingInvite(false));
  }, [
    isDirectChat,
    directQrTarget,
    canSwitchDirectQrTarget,
    resolvedPeerUid,
    myUid,
    activeChat.chatId,
    activeChat.name,
    activeChat.avatarUrl,
    otherUser?.displayName,
    otherUser?.username,
    otherUser?.avatarUrl,
    myProfile?.uid,
    myProfile?.displayName,
    myProfile?.username,
    myProfile?.avatarUrl,
  ]);

  useEffect(() => {
    if (activeChat.type !== 'direct' && !isSystemChat) {
      void loadInviteAndRequests();
    }
  }, [activeChat.chatId, activeChat.inviteCode, canManageGroupChannel]);

  useEffect(() => {
    const onJoinReqUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.chatId === activeChat.chatId && canManageGroupChannel) {
        void listPendingJoinRequests({
          chat: activeChat,
          currentUid: myUid,
          hasCloudAuth,
        }).then(setJoinRequests);
      }
    };
    const onChatUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.chatId !== activeChat.chatId) return;
      if (detail.visibility) setCurrentVisibility(detail.visibility);
      if (typeof detail.joinByRequest === 'boolean') {
        setCurrentJoinByRequest(detail.joinByRequest);
      }
      if (typeof detail.hideMembersList === 'boolean') {
        setCurrentHideMembersList(
          activeChat.type === 'channel' ? true : detail.hideMembersList
        );
      }
      if (Array.isArray(detail.tags)) {
        setChatTags(detail.tags);
      }
      if (detail.memberTags && typeof detail.memberTags === 'object') {
        setMemberTagsMap(detail.memberTags);
      }
      if (detail.inviteCode) {
        void generateQrForCode(detail.inviteCode);
      }
    };
    window.addEventListener('mender:join-requests-updated', onJoinReqUpdated);
    window.addEventListener('mender:chat-updated', onChatUpdated);
    return () => {
      window.removeEventListener('mender:join-requests-updated', onJoinReqUpdated);
      window.removeEventListener('mender:chat-updated', onChatUpdated);
    };
  }, [activeChat.chatId, canManageGroupChannel, myUid, hasCloudAuth]);

  const handleRotateInvite = async () => {
    if (rotatingInvite || !canManageGroupChannel) return;
    setRotatingInvite(true);
    setInviteError(null);
    try {
      const nextInvite = await ensureOrRotateChatInvite({
        chat: activeChat,
        forceNew: true,
        joinByRequest: currentJoinByRequest,
        currentUid: myUid,
        members: activeChatMembers,
        hasCloudAuth,
      });
      setInviteData(nextInvite);
      await generateQrForCode(nextInvite.inviteCode);
    } catch (err: any) {
      setInviteError(err?.message || 'Не удалось сбросить ссылку');
    } finally {
      setRotatingInvite(false);
    }
  };

  const handleSaveAccessSettings = async (
    nextVisibility: VisibilityType,
    nextJoinByRequest: boolean,
    nextHideMembersList: boolean = currentHideMembersList
  ) => {
    if (savingAccessSettings || !canManageGroupChannel) return;
    setSavingAccessSettings(true);
    setAccessFeedback(null);
    const effectiveReq = nextVisibility === 'public' ? false : nextJoinByRequest;
    const effectiveHideMembers = isChannelChat ? true : Boolean(nextHideMembersList);
    const hideChanged = effectiveHideMembers !== currentHideMembersList;
    try {
      const result = await updateChatAccessSettings({
        chat: activeChat,
        visibility: nextVisibility,
        joinByRequest: effectiveReq,
        hideMembersList: effectiveHideMembers,
        currentUid: myUid,
        members: activeChatMembers,
        hasCloudAuth,
      });
      setCurrentVisibility(result.visibility);
      setCurrentJoinByRequest(result.joinByRequest);
      setCurrentHideMembersList(isChannelChat ? true : result.hideMembersList);
      setInviteData(result.invite);
      await generateQrForCode(result.inviteCode);
      setAccessFeedback({
        type: 'ok',
        text: hideChanged
          ? result.hideMembersList
            ? 'Список участников скрыт от обычных пользователей'
            : 'Список участников снова открыт для всех в группе'
          : result.visibility === 'public'
          ? 'Тип доступа изменён на «Открытый»'
          : result.joinByRequest
          ? 'Закрытый доступ: включён приём по заявкам'
          : 'Закрытый доступ: вход по приглашению без одобрения',
      });
    } catch (err: any) {
      setAccessFeedback({
        type: 'err',
        text: err?.message || 'Не удалось обновить настройки приватности',
      });
    } finally {
      setSavingAccessSettings(false);
    }
  };

  const handleReviewRequest = async (
    requestObj: ChatJoinRequest,
    decision: 'approve' | 'reject'
  ) => {
    if (reviewingRequestId) return;
    setReviewingRequestId(requestObj.requestId);
    setRequestFeedback(null);
    try {
      await reviewJoinRequestAction({
        requestObj,
        chat: activeChat,
        decision,
        currentUid: myUid,
        hasCloudAuth,
      });
      setJoinRequests(prev => prev.filter(r => r.requestId !== requestObj.requestId));
      setRequestFeedback(
        decision === 'approve'
          ? `${requestObj.displayName} принят(а) в ${activeChat.type === 'channel' ? 'канал' : 'группу'}`
          : `Заявка от ${requestObj.displayName} отклонена`
      );
    } catch (err: any) {
      setRequestFeedback(err?.message || 'Ошибка обработки заявки');
    } finally {
      setReviewingRequestId(null);
    }
  };

  const directTargetUid =
    directQrTarget === 'peer' && canSwitchDirectQrTarget
      ? resolvedPeerUid
      : myUid || resolvedPeerUid;
  const effectiveInviteCode = isDirectChat
    ? buildDirectUserInviteCode(directTargetUid)
    : inviteData?.inviteCode || activeChat.inviteCode || activeChat.chatId;
  const shareUrl = buildInviteShareUrl(effectiveInviteCode);

  const handleCopyInviteLink = () => {
    navigator.clipboard
      .writeText(shareUrl)
      .then(() => {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2500);
      })
      .catch(() => {});
  };

  const handleShareInviteLink = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: isDirectChat
            ? directQrTarget === 'peer' && canSwitchDirectQrTarget
              ? activeChat.name
              : myProfile?.displayName || 'Mender'
            : activeChat.name,
          text: isDirectChat
            ? directQrTarget === 'peer' && canSwitchDirectQrTarget
              ? `Написать ${activeChat.name} в Mender`
              : `Написать мне в личные сообщения в Mender`
            : `Присоединяйтесь к ${activeChat.type === 'channel' ? 'каналу' : 'группе'} «${activeChat.name}» в Mender`,
          url: shareUrl,
        });
        setSharedFeedback('Окно отправки открыто');
        setTimeout(() => setSharedFeedback(null), 2500);
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }
    navigator.clipboard
      .writeText(shareUrl)
      .then(() => {
        setSharedFeedback('Ссылка скопирована для отправки');
        setTimeout(() => setSharedFeedback(null), 2500);
      })
      .catch(() => {});
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex justify-end"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-md bg-white border-l border-[#E1E3E6] shadow-2xl h-full flex flex-col overflow-hidden text-[#19191A]"
      >
        {/* Top bar */}
        <div className="bg-white border-b border-[#E1E3E6] px-4 py-3 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#19191A] text-xs font-semibold transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-[#0077FF]" />
            <span>Назад</span>
          </button>
          <h3 className="text-sm font-bold text-[#19191A] truncate px-2">Информация</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#818C99] hover:text-[#19191A] hover:bg-[#F2F3F5] cursor-pointer"
            title="Закрыть"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Profile summary + quick action strip */}
        <div className="px-5 pt-5 pb-4 border-b border-[#E1E3E6] bg-[#F7F8FA] shrink-0">
          <div className="flex items-center gap-3.5">
            <div
              onClick={() => {
                if (isOwnerOrAdmin && activeChat.type !== 'direct' && !isSystemChat) {
                  groupAvatarInputRef.current?.click();
                }
              }}
              className={`relative w-16 h-16 rounded-full overflow-hidden border border-[#E1E3E6] shrink-0 bg-white ${
                isOwnerOrAdmin && activeChat.type !== 'direct' && !isSystemChat ? 'cursor-pointer group' : ''
              }`}
              title={
                isOwnerOrAdmin && activeChat.type !== 'direct' && !isSystemChat
                  ? 'Нажмите, чтобы сменить аватар группы/канала'
                  : undefined
              }
            >
              <img
                src={activeChat.avatarUrl}
                alt={activeChat.name}
                className="w-full h-full object-cover"
              />
              {isOwnerOrAdmin && activeChat.type !== 'direct' && !isSystemChat && (
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                  {uploadingGroupAvatar ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Camera className="w-5 h-5" />
                  )}
                </div>
              )}
              <input
                ref={groupAvatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploadingGroupAvatar(true);
                  setGroupAvatarError(null);
                  try {
                    await updateGroupOrChannelAvatar(activeChat.chatId, file);
                  } catch (err: any) {
                    setGroupAvatarError(err?.message || 'Не удалось обновить аватар');
                  } finally {
                    setUploadingGroupAvatar(false);
                    if (groupAvatarInputRef.current) groupAvatarInputRef.current.value = '';
                  }
                }}
              />
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="text-base font-bold text-[#19191A] truncate flex items-center gap-1.5">
                <span className="truncate">{activeChat.name}</span>
                {isDirectChat && !isSystemChat && otherUser && (
                  <MenderPlusBadge user={otherUser} size="xs" />
                )}
              </h4>
              {groupAvatarError && (
                <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md mt-1">
                  {groupAvatarError}
                </div>
              )}
              <div className="text-xs text-[#818C99] flex items-center gap-1.5 mt-0.5">
                <span>
                  {activeChat.type === 'direct'
                    ? otherUser?.username
                      ? `@${otherUser.username}`
                      : 'Личный диалог'
                    : activeChat.type === 'group'
                    ? 'Беседа'
                    : 'Канал'}
                </span>
                {activeChat.type !== 'direct' && !isSystemChat && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setShowMembersModal(true)}
                      className="tabular-nums hover:text-[#0077FF] transition-colors cursor-pointer font-medium"
                    >
                      {totalMembersCount} {isChannelChat ? 'подписчиков' : 'участников'}
                    </button>
                  </>
                )}
              </div>
              {activeChat.description && (
                <p className="text-xs text-[#626D7A] mt-1 line-clamp-2">{activeChat.description}</p>
              )}
              {activeChat.type !== 'direct' && !isSystemChat && chatTags.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {chatTags.map(tag => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#EBF3FF] text-[#0077FF] text-[10px] font-semibold"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Action bar */}
          <div className={`grid gap-2 mt-4 ${canStartCalls ? 'grid-cols-4' : 'grid-cols-2'}`}>
            {canStartCalls && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartCall('audio', activeChat);
                  }}
                  className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-white border border-[#E1E3E6] hover:border-[#0077FF]/40 text-[#19191A] text-[11px] font-medium transition-colors cursor-pointer"
                  title={activeChat.type === 'channel' ? 'Аудиозвонок / трансляция в канале' : 'Аудио'}
                >
                  <Phone className="w-4 h-4 text-[#0077FF]" />
                  <span>Аудио</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartCall('video', activeChat);
                  }}
                  className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-white border border-[#E1E3E6] hover:border-[#0077FF]/40 text-[#19191A] text-[11px] font-medium transition-colors cursor-pointer"
                  title={activeChat.type === 'channel' ? 'Видеозвонок / трансляция в канале' : 'Видео'}
                >
                  <Video className="w-4 h-4 text-[#0077FF]" />
                  <span>Видео</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSearchInChat();
              }}
              className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-white border border-[#E1E3E6] hover:border-[#0077FF]/40 text-[#19191A] text-[11px] font-medium transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4 text-[#0077FF]" />
              <span>Поиск</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleMuteChat(activeChat.chatId)}
              className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-[11px] font-medium transition-colors cursor-pointer ${
                activeChat.isMuted
                  ? 'bg-[#E5EBF1] border-[#0077FF]/40 text-[#0077FF]'
                  : 'bg-white border-[#E1E3E6] hover:border-[#0077FF]/40 text-[#19191A]'
              }`}
            >
              <VolumeX className="w-4 h-4 text-[#0077FF]" />
              <span>{activeChat.isMuted ? 'Вкл. звук' : 'Без звука'}</span>
            </button>
          </div>

          {/* Drawer Tabs */}
          <div className="flex bg-[#EDEFEF] p-1 rounded-xl mt-4">
            <button
              type="button"
              onClick={() => setDrawerTab('overview')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                drawerTab === 'overview'
                  ? 'bg-white text-[#0077FF] shadow-2xs'
                  : 'text-[#626D7A] hover:text-[#19191A]'
              }`}
            >
              Управление
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('media')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer tabular-nums ${
                drawerTab === 'media'
                  ? 'bg-white text-[#0077FF] shadow-2xs'
                  : 'text-[#626D7A] hover:text-[#19191A]'
              }`}
            >
              Медиа ({mediaMessages.length + voiceMessages.length})
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {drawerTab === 'media' ? (
            <div className="space-y-4">
              {mediaMessages.length === 0 && voiceMessages.length === 0 ? (
                <div className="py-10 text-center bg-[#F7F8FA] border border-[#E1E3E6] rounded-2xl px-4">
                  <ImageIcon className="w-8 h-8 text-[#818C99] mx-auto mb-2" />
                  <p className="text-xs font-semibold text-[#19191A]">Медиафайлов пока нет</p>
                  <p className="text-[11px] text-[#818C99] mt-1">
                    Отправленные в этом чате фото, видео и голосовые появятся здесь.
                  </p>
                </div>
              ) : (
                <>
                  {mediaMessages.length > 0 && (
                    <div>
                      <div className="text-xs font-semibold text-[#818C99] mb-2 flex items-center gap-1.5">
                        <Film className="w-3.5 h-3.5 text-[#0077FF]" />
                        <span>Фото и видео ({mediaMessages.length})</span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {mediaMessages.flatMap(m => {
                          const entries =
                            m.mediaItems && m.mediaItems.length > 0
                              ? m.mediaItems.map((mi, idx) => ({
                                  key: `${m.messageId}_${idx}`,
                                  mediaId: `${m.messageId}_${idx}`,
                                  url: mi.url,
                                  type: mi.type,
                                  content: m.content,
                                }))
                              : [
                                  {
                                    key: m.messageId,
                                    mediaId: m.messageId,
                                    url: m.mediaUrl,
                                    type: m.type,
                                    content: m.content,
                                  },
                                ];
                          return entries.map(entry => {
                            const syncUrl = getSyncCachedMediaUrl(entry.url, entry.mediaId);
                            if (entry.type === 'image') {
                              return (
                                <button
                                  key={entry.key}
                                  type="button"
                                  onClick={async () => {
                                    const resolved =
                                      (await resolvePlayableMediaUrl(entry.url, entry.mediaId)) ||
                                      syncUrl;
                                    if (resolved) onOpenLightbox(resolved);
                                  }}
                                  className="aspect-square rounded-xl overflow-hidden bg-[#EDEFEF] border border-[#E1E3E6] cursor-pointer group"
                                >
                                  <OfflineMediaImage
                                    src={entry.url}
                                    mediaId={entry.mediaId}
                                    alt={entry.content || 'Фото'}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                  />
                                </button>
                              );
                            }
                            return (
                              <div
                                key={entry.key}
                                className="aspect-square rounded-xl overflow-hidden bg-black border border-[#E1E3E6] relative"
                              >
                                <OfflineMediaVideo
                                  src={entry.url}
                                  mediaId={entry.mediaId}
                                  controls
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            );
                          });
                        })}
                      </div>
                    </div>
                  )}

                  {voiceMessages.length > 0 && (
                    <div>
                      <div className="text-xs font-semibold text-[#818C99] mb-2 flex items-center gap-1.5">
                        <Mic className="w-3.5 h-3.5 text-[#0077FF]" />
                        <span>Голосовые ({voiceMessages.length})</span>
                      </div>
                      <div className="space-y-1.5">
                        {voiceMessages.map(m => (
                          <div
                            key={m.messageId}
                            className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between text-xs"
                          >
                            <span className="font-medium text-[#19191A] truncate">
                              {m.senderName}
                            </span>
                            <span className="font-mono text-[11px] text-[#818C99] tabular-nums shrink-0">
                              0:{(m.duration || 1).toString().padStart(2, '0')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              {/* Истории и Актуальное канала */}
              {isChannelChat && !isSystemChat && (
                <div className="space-y-2.5">
                  <StoriesStrip
                    ownerType="channel"
                    ownerId={activeChat.chatId}
                    ownerName={activeChat.name}
                    canPublish={Boolean(myUid && activeChat.ownerId === myUid && menderPlus.isActive)}
                    publishBlockedReason={
                      myUid && activeChat.ownerId === myUid && !menderPlus.isActive
                        ? 'Публикация историй от имени канала доступна владельцу с Mender+'
                        : undefined
                    }
                    title="Истории канала"
                  />
                  <HighlightsStrip
                    ownerType="channel"
                    ownerId={activeChat.chatId}
                    ownerName={activeChat.name}
                    canEdit={Boolean(myUid && activeChat.ownerId === myUid && menderPlus.isActive)}
                  />
                </div>
              )}

              {/* Unified Management Card for Groups & Channels (Owner, Admin, Moderator) */}
              {activeChat.type !== 'direct' && !isSystemChat && (
                <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#0077FF] min-w-0">
                      <SlidersHorizontal className="w-4 h-4 text-[#0077FF] shrink-0" />
                      <span className="truncate">
                        {isChannelChat ? 'Управление каналом' : 'Управление группой'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(savingAccessSettings ||
                        savingReactionSettings ||
                        savingCallChatSetting ||
                        savingTags) && <Loader2 className="w-3.5 h-3.5 text-[#0077FF] animate-spin" />}
                      {canManageGroupChannel && (
                        <span className="px-2 py-0.5 rounded-full bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold">
                          {activeChatMembers.find(m => m.userId === myUid)?.role === 'owner' ||
                          activeChat.ownerId === myUid
                            ? 'Владелец'
                            : activeChatMembers.find(m => m.userId === myUid)?.role === 'admin'
                            ? 'Админ'
                            : 'Модер'}
                        </span>
                      )}
                    </div>
                  </div>

                  {canManageGroupChannel ? (
                    <>
                      {/* 3 compact unified tabs: Доступ | Реакции и звонок | Теги */}
                      <div className="grid grid-cols-3 gap-1 bg-[#EDEFEF] p-1 rounded-xl">
                        <button
                          type="button"
                          onClick={() => setManagementTab('access')}
                          className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 truncate ${
                            managementTab === 'access'
                              ? 'bg-white text-[#0077FF] shadow-2xs'
                              : 'text-[#626D7A] hover:text-[#19191A]'
                          }`}
                        >
                          {currentVisibility === 'private' ? (
                            <Lock className="w-3 h-3 shrink-0" />
                          ) : (
                            <Globe className="w-3 h-3 shrink-0" />
                          )}
                          <span>Доступ</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setManagementTab('reactions')}
                          className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 truncate ${
                            managementTab === 'reactions'
                              ? 'bg-white text-[#0077FF] shadow-2xs'
                              : 'text-[#626D7A] hover:text-[#19191A]'
                          }`}
                        >
                          <Sparkles className="w-3 h-3 shrink-0" />
                          <span>Реакции</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setManagementTab('tags')}
                          className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 truncate ${
                            managementTab === 'tags'
                              ? 'bg-white text-[#0077FF] shadow-2xs'
                              : 'text-[#626D7A] hover:text-[#19191A]'
                          }`}
                        >
                          <Tag className="w-3 h-3 shrink-0" />
                          <span>Теги</span>
                          {chatTags.length > 0 && (
                            <span className="px-1 rounded-full bg-[#EBF3FF] text-[#0077FF] text-[9px] tabular-nums">
                              {chatTags.length}
                            </span>
                          )}
                        </button>
                      </div>

                      {managementTab === 'access' && (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={savingAccessSettings}
                              onClick={() => handleSaveAccessSettings('public', false)}
                              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 disabled:opacity-60 ${
                                currentVisibility === 'public'
                                  ? 'bg-[#E5EBF1] border-[#0077FF] text-[#19191A]'
                                  : 'bg-white border-[#E1E3E6] text-[#656565] hover:text-[#19191A]'
                              }`}
                            >
                              <Globe className="w-4 h-4 text-[#0077FF] shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-bold truncate">Открытый</div>
                                <div className="text-[10px] text-[#818C99] truncate">
                                  Виден в поиске
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              disabled={savingAccessSettings}
                              onClick={() => handleSaveAccessSettings('private', true)}
                              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 disabled:opacity-60 ${
                                currentVisibility === 'private'
                                  ? 'bg-[#E5EBF1] border-[#0077FF] text-[#19191A]'
                                  : 'bg-white border-[#E1E3E6] text-[#656565] hover:text-[#19191A]'
                              }`}
                            >
                              <Lock className="w-4 h-4 text-amber-500 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-bold truncate">Закрытый</div>
                                <div className="text-[10px] text-[#818C99] truncate">
                                  По QR и ссылке
                                </div>
                              </div>
                            </button>
                          </div>

                          {currentVisibility === 'private' && (
                            <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] flex items-center justify-between gap-3">
                              <div className="flex items-start gap-2 min-w-0">
                                <UserCheck className="w-4 h-4 text-[#0077FF] shrink-0 mt-0.5" />
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-[#19191A]">
                                    Принимать по заявкам
                                  </div>
                                  <div className="text-[10px] text-[#818C99] leading-snug">
                                    {currentJoinByRequest
                                      ? 'Новые участники ждут вашего подтверждения'
                                      : 'Вход сразу по QR-коду или ссылке'}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={currentJoinByRequest}
                                disabled={savingAccessSettings}
                                onClick={() =>
                                  handleSaveAccessSettings('private', !currentJoinByRequest)
                                }
                                className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-60 ${
                                  currentJoinByRequest ? 'bg-[#0077FF]' : 'bg-[#9CA3AF]'
                                }`}
                              >
                                <div
                                  className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                                    currentJoinByRequest ? 'translate-x-5' : 'translate-x-0'
                                  }`}
                                />
                              </button>
                            </div>
                          )}

                          {isGroupChat ? (
                            <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] flex items-center justify-between gap-3">
                              <div className="flex items-start gap-2 min-w-0">
                                <EyeOff className="w-4 h-4 text-[#0077FF] shrink-0 mt-0.5" />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-bold text-[#19191A]">
                                      Скрыть список участников
                                    </span>
                                    {totalMembersCount >= 100 && (
                                      <span className="px-1.5 py-0.5 rounded-full bg-[#E5EBF1] text-[#0077FF] text-[10px] font-bold tabular-nums">
                                        100+ чел.
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-[#818C99] leading-snug">
                                    {currentHideMembersList
                                      ? 'Список видят только владелец, админы и модеры'
                                      : 'Обычные участники видят кто в группе'}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={currentHideMembersList}
                                disabled={savingAccessSettings}
                                onClick={() =>
                                  handleSaveAccessSettings(
                                    currentVisibility,
                                    currentJoinByRequest,
                                    !currentHideMembersList
                                  )
                                }
                                className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-60 ${
                                  currentHideMembersList ? 'bg-[#0077FF]' : 'bg-[#9CA3AF]'
                                }`}
                              >
                                <div
                                  className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                                    currentHideMembersList ? 'translate-x-5' : 'translate-x-0'
                                  }`}
                                />
                              </button>
                            </div>
                          ) : (
                            <div className="px-3 py-2 rounded-xl bg-white border border-[#E1E3E6] text-[11px] text-[#626D7A] flex items-center gap-2">
                              <Lock className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                              <span>
                                Подписчики канала скрыты от посторонних — список видят владелец, админы и модеры.
                              </span>
                            </div>
                          )}

                          {/* QR & Join Requests inside unified card */}
                          <div className="grid grid-cols-2 gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setShowQrModal(true)}
                              className="py-2.5 px-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                            >
                              <QrCode className="w-4 h-4 shrink-0" />
                              <span>QR-код</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowRequestsModal(true);
                                void loadInviteAndRequests();
                              }}
                              className="py-2.5 px-3 rounded-xl bg-white hover:bg-[#EDEFEF] border border-[#DCE1E6] text-[#19191A] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <UserCheck className="w-4 h-4 text-[#0077FF] shrink-0" />
                              <span>По заявкам</span>
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                                  joinRequests.length > 0
                                    ? 'bg-[#0077FF] text-white'
                                    : 'bg-[#E5EBF1] text-[#0077FF]'
                                }`}
                              >
                                {joinRequests.length}
                              </span>
                            </button>
                          </div>

                          {accessFeedback && (
                            <div
                              className={`text-[11px] font-medium px-3 py-2 rounded-lg border ${
                                accessFeedback.type === 'ok'
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600'
                                  : 'bg-rose-500/15 border-rose-500/30 text-rose-500'
                              }`}
                            >
                              {accessFeedback.text}
                            </div>
                          )}
                        </div>
                      )}

                      {managementTab === 'reactions' && (
                        <div className="space-y-2.5">
                          {/* Compact In-Call Chat Switch */}
                          <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] flex items-center justify-between gap-3">
                            <div className="flex items-start gap-2 min-w-0">
                              {isCallChatEnabled ? (
                                <MessageSquare className="w-4 h-4 text-[#0077FF] shrink-0 mt-0.5" />
                              ) : (
                                <MessageSquareOff className="w-4 h-4 text-[#818C99] shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-bold text-[#19191A]">
                                    Чат внутри звонка
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                                      isCallChatEnabled
                                        ? 'bg-emerald-50 text-emerald-600'
                                        : 'bg-zinc-100 text-zinc-500'
                                    }`}
                                  >
                                    {isCallChatEnabled ? 'Активен' : 'Выкл'}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#818C99] leading-snug">
                                  {isChannelChat
                                    ? 'Переписка участников во время звонка/эфира канала'
                                    : 'Переписка параллельно групповому звонку'}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isCallChatEnabled}
                              disabled={savingCallChatSetting}
                              onClick={() => handleToggleCallChat(!isCallChatEnabled)}
                              className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-60 ${
                                isCallChatEnabled ? 'bg-[#0077FF]' : 'bg-[#9CA3AF]'
                              }`}
                            >
                              <div
                                className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                                  isCallChatEnabled ? 'translate-x-5' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>

                          {callChatFeedback && (
                            <div
                              className={`text-[11px] font-medium px-3 py-2 rounded-lg border ${
                                callChatFeedback.type === 'ok'
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600'
                                  : 'bg-rose-500/15 border-rose-500/30 text-rose-500'
                              }`}
                            >
                              {callChatFeedback.text}
                            </div>
                          )}

                          {/* Режим реакций */}
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-semibold text-[#626D7A]">
                              Доступные реакции (список)
                            </div>
                            <div className="space-y-1.5">
                              {(
                                [
                                  {
                                    id: 'all' as const,
                                    title: 'Все реакции',
                                    desc: 'Участники могут ставить любые свои быстрые реакции (до 16 шт.)',
                                  },
                                  {
                                    id: 'selected' as const,
                                    title: 'Только выбранные',
                                    desc: `Разрешены только выбранные реакции (${allowedReactions.length} / ${MAX_ALLOWED_CHAT_REACTIONS})`,
                                  },
                                  {
                                    id: 'off' as const,
                                    title: 'Выкл',
                                    desc: 'Новые реакции под сообщениями отключены',
                                  },
                                ] as const
                              ).map(item => {
                                const selected = reactionsMode === item.id;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    disabled={savingReactionSettings}
                                    onClick={() => {
                                      setReactionsMode(item.id);
                                      void handleSaveReactionSettings(
                                        item.id,
                                        allowedReactions,
                                        maxReactionsPerMessage
                                      );
                                    }}
                                    className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer disabled:opacity-60 ${
                                      selected
                                        ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                                        : 'bg-white border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold leading-snug">
                                        {item.title}
                                      </div>
                                      <div className="text-[10px] text-[#818C99] leading-snug mt-0.5">
                                        {item.desc}
                                      </div>
                                    </div>
                                    <div
                                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                        selected
                                          ? 'border-[#0077FF] bg-[#0077FF] text-white'
                                          : 'border-[#C5CCD6] bg-white'
                                      }`}
                                    >
                                      {selected && <Check className="w-2.5 h-2.5" />}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {reactionsMode === 'selected' && (
                            <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-[#19191A]">
                                  Выберите реакции
                                </span>
                                <span className="text-[10px] font-bold text-[#0077FF] tabular-nums">
                                  {allowedReactions.length} / {MAX_ALLOWED_CHAT_REACTIONS}
                                </span>
                              </div>

                              <div className="flex flex-wrap gap-1.5">
                                {Array.from(
                                  new Set([...REACTION_EMOJI_CATALOG, ...allowedReactions])
                                ).map(emoji => {
                                  const active = allowedReactions.includes(emoji);
                                  return (
                                    <button
                                      key={emoji}
                                      type="button"
                                      disabled={
                                        savingReactionSettings ||
                                        (!active && allowedReactions.length >= MAX_ALLOWED_CHAT_REACTIONS)
                                      }
                                      onClick={() => {
                                        const next = active
                                          ? allowedReactions.length > 1
                                            ? allowedReactions.filter(e => e !== emoji)
                                            : allowedReactions
                                          : [...allowedReactions, emoji].slice(
                                              0,
                                              MAX_ALLOWED_CHAT_REACTIONS
                                            );
                                        setAllowedReactions(next);
                                        void handleSaveReactionSettings(
                                          'selected',
                                          next,
                                          maxReactionsPerMessage
                                        );
                                      }}
                                      className={`w-8 h-8 rounded-lg border text-base flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                                        active
                                          ? 'bg-[#EBF3FF] border-[#0077FF] ring-1 ring-[#0077FF] scale-105'
                                          : 'bg-[#F7F8FA] border-[#E1E3E6] hover:border-[#0077FF]/50'
                                      }`}
                                    >
                                      {emoji}
                                    </button>
                                  );
                                })}
                              </div>

                              <div className="flex items-center gap-1.5 pt-1">
                                <input
                                  type="text"
                                  value={customChatReactionInput}
                                  onChange={e => setCustomChatReactionInput(e.target.value)}
                                  placeholder="Свой эмодзи (напр. 🫶)"
                                  maxLength={16}
                                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#F7F8FA] border border-[#E1E3E6] text-xs text-[#19191A] outline-none focus:border-[#0077FF]"
                                />
                                <button
                                  type="button"
                                  disabled={
                                    savingReactionSettings ||
                                    allowedReactions.length >= MAX_ALLOWED_CHAT_REACTIONS
                                  }
                                  onClick={() => {
                                    const token = extractSingleEmojiToken(customChatReactionInput);
                                    if (!token) return;
                                    const next = sanitizeReactionsList(
                                      [...allowedReactions, token],
                                      MAX_ALLOWED_CHAT_REACTIONS,
                                      false
                                    );
                                    setAllowedReactions(next);
                                    setCustomChatReactionInput('');
                                    void handleSaveReactionSettings(
                                      'selected',
                                      next,
                                      maxReactionsPerMessage
                                    );
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 shrink-0"
                                >
                                  Добавить
                                </button>
                              </div>
                            </div>
                          )}

                          {reactionsMode !== 'off' && (
                            <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-[#19191A]">
                                  Макс. реакций на сообщении
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-[#EBF3FF] text-[#0077FF] text-[11px] font-bold tabular-nums">
                                  {maxReactionsPerMessage} / {MAX_CHAT_MAX_REACTIONS}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={MIN_CHAT_MAX_REACTIONS}
                                max={MAX_CHAT_MAX_REACTIONS}
                                step={1}
                                value={maxReactionsPerMessage}
                                onChange={e =>
                                  setMaxReactionsPerMessage(
                                    clampMaxReactionsPerMessage(e.target.value, DEFAULT_CHAT_MAX_REACTIONS)
                                  )
                                }
                                onMouseUp={() =>
                                  void handleSaveReactionSettings(
                                    reactionsMode,
                                    allowedReactions,
                                    maxReactionsPerMessage
                                  )
                                }
                                onTouchEnd={() =>
                                  void handleSaveReactionSettings(
                                    reactionsMode,
                                    allowedReactions,
                                    maxReactionsPerMessage
                                  )
                                }
                                className="w-full accent-[#0077FF] cursor-pointer"
                              />
                              <div className="flex flex-wrap items-center gap-1">
                                {[1, 3, 5, 6, 7, 8, 9, 10].map(limitVal => (
                                  <button
                                    key={limitVal}
                                    type="button"
                                    disabled={savingReactionSettings}
                                    onClick={() => {
                                      setMaxReactionsPerMessage(limitVal);
                                      void handleSaveReactionSettings(
                                        reactionsMode,
                                        allowedReactions,
                                        limitVal
                                      );
                                    }}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-bold tabular-nums cursor-pointer border transition-colors ${
                                      maxReactionsPerMessage === limitVal
                                        ? 'bg-[#0077FF] text-white border-[#0077FF]'
                                        : 'bg-[#F7F8FA] text-[#626D7A] border-[#E1E3E6] hover:border-[#0077FF]/50'
                                    }`}
                                  >
                                    {limitVal}
                                  </button>
                                ))}
                              </div>
                              <div className="text-[10px] text-[#818C99]">
                                Ограничивает количество разных реакций под одним сообщением (максимум от 5 до 10, доступно 1–10).
                              </div>
                            </div>
                          )}

                          {reactionSettingsFeedback && (
                            <div
                              className={`text-[11px] font-medium px-3 py-2 rounded-lg border ${
                                reactionSettingsFeedback.type === 'ok'
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600'
                                  : 'bg-rose-500/15 border-rose-500/30 text-rose-500'
                              }`}
                            >
                              {reactionSettingsFeedback.text}
                            </div>
                          )}
                        </div>
                      )}

                      {managementTab === 'tags' && (
                        <div className="space-y-3">
                          {/* Теги группы / канала */}
                          <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#19191A]">
                                <Hash className="w-3.5 h-3.5 text-[#0077FF]" />
                                <span>
                                  {isChannelChat ? 'Теги канала' : 'Теги группы'}
                                </span>
                              </div>
                              <span className="text-[10px] font-bold text-[#0077FF] tabular-nums">
                                {chatTags.length} / 10
                              </span>
                            </div>

                            {chatTags.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {chatTags.map(tag => (
                                  <span
                                    key={tag}
                                    className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-[#EBF3FF] text-[#0077FF] text-[11px] font-semibold"
                                  >
                                    <span>#{tag}</span>
                                    <button
                                      type="button"
                                      disabled={savingTags}
                                      onClick={() => handleRemoveChatTag(tag)}
                                      className="p-0.5 rounded-full hover:bg-[#0077FF]/15 text-[#0077FF] cursor-pointer"
                                      title="Удалить тег"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-[#818C99]">
                                Пока нет тегов — добавьте темы, чтобы участники быстрее ориентировались.
                              </div>
                            )}

                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={tagInput}
                                onChange={e => setTagInput(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleAddChatTag(tagInput);
                                  }
                                }}
                                placeholder="Новый тег (напр. новости)"
                                maxLength={24}
                                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#F7F8FA] border border-[#E1E3E6] text-xs text-[#19191A] outline-none focus:border-[#0077FF]"
                              />
                              <button
                                type="button"
                                disabled={savingTags || chatTags.length >= 10 || !tagInput.trim()}
                                onClick={() => handleAddChatTag(tagInput)}
                                className="px-2.5 py-1.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Добавить</span>
                              </button>
                            </div>

                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {['Общение', 'Новости', 'Игры', 'IT', 'Работа', 'Музыка']
                                .filter(preset => !chatTags.some(t => t.toLowerCase() === preset.toLowerCase()))
                                .slice(0, 5)
                                .map(preset => (
                                  <button
                                    key={preset}
                                    type="button"
                                    disabled={savingTags || chatTags.length >= 10}
                                    onClick={() => handleAddChatTag(preset)}
                                    className="px-2 py-0.5 rounded-full bg-[#F7F8FA] hover:bg-[#EBF3FF] border border-[#E1E3E6] hover:border-[#0077FF]/40 text-[10px] font-semibold text-[#626D7A] hover:text-[#0077FF] cursor-pointer disabled:opacity-40 transition-colors"
                                  >
                                    + #{preset}
                                  </button>
                                ))}
                            </div>
                          </div>

                          {/* Индивидуальные теги участников и модераторов */}
                          <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#19191A]">
                                <Tag className="w-3.5 h-3.5 text-[#0077FF]" />
                                <span>Теги участников и модераторов</span>
                              </div>
                              <span className="text-[10px] font-bold text-[#818C99] tabular-nums">
                                {Object.keys(memberTagsMap).length}
                              </span>
                            </div>

                            {activeChatMembers.length === 0 ? (
                              <div className="text-[11px] text-[#818C99]">
                                Участники появятся после загрузки списка.
                              </div>
                            ) : (
                              <>
                                <select
                                  value={selectedTagMemberUid}
                                  onChange={e => {
                                    const nextUid = e.target.value;
                                    setSelectedTagMemberUid(nextUid);
                                    setMemberTagInput(memberTagsMap[nextUid] || '');
                                  }}
                                  className="w-full px-2.5 py-2 rounded-lg bg-[#F7F8FA] border border-[#E1E3E6] text-xs font-medium text-[#19191A] outline-none focus:border-[#0077FF]"
                                >
                                  {activeChatMembers.map(member => (
                                    <option key={member.userId} value={member.userId}>
                                      {member.displayName} ({ROLE_LABELS[member.role] || member.role})
                                      {memberTagsMap[member.userId] ? ` · ${memberTagsMap[member.userId]}` : ''}
                                    </option>
                                  ))}
                                </select>

                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={memberTagInput}
                                    onChange={e => setMemberTagInput(e.target.value)}
                                    onKeyDown={e => {
                                      if (e.key === 'Enter' && selectedTagMemberUid) {
                                        e.preventDefault();
                                        handleSaveMemberTag(selectedTagMemberUid, memberTagInput);
                                      }
                                    }}
                                    placeholder="Тег участника (напр. Модер, VIP)"
                                    maxLength={24}
                                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#F7F8FA] border border-[#E1E3E6] text-xs text-[#19191A] outline-none focus:border-[#0077FF]"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingTags || !selectedTagMemberUid}
                                    onClick={() =>
                                      handleSaveMemberTag(selectedTagMemberUid, memberTagInput)
                                    }
                                    className="px-2.5 py-1.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 shrink-0"
                                  >
                                    Сохранить
                                  </button>
                                  {selectedTagMemberUid && memberTagsMap[selectedTagMemberUid] && (
                                    <button
                                      type="button"
                                      disabled={savingTags}
                                      onClick={() => handleSaveMemberTag(selectedTagMemberUid, '')}
                                      className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer disabled:opacity-50 shrink-0"
                                      title="Снять тег"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>

                                <div className="flex flex-wrap gap-1">
                                  {['Главный модер', 'Админ', 'Поддержка', 'Редактор', 'VIP'].map(
                                    presetLabel => (
                                      <button
                                        key={presetLabel}
                                        type="button"
                                        disabled={savingTags || !selectedTagMemberUid}
                                        onClick={() =>
                                          handleSaveMemberTag(selectedTagMemberUid, presetLabel)
                                        }
                                        className="px-2 py-0.5 rounded-full bg-[#F7F8FA] hover:bg-[#EBF3FF] border border-[#E1E3E6] hover:border-[#0077FF]/40 text-[10px] font-semibold text-[#626D7A] hover:text-[#0077FF] cursor-pointer disabled:opacity-40 transition-colors"
                                      >
                                        {presetLabel}
                                      </button>
                                    )
                                  )}
                                </div>

                                {Object.keys(memberTagsMap).length > 0 && (
                                  <div className="pt-1 border-t border-[#E1E3E6] space-y-1">
                                    {Object.entries(memberTagsMap).map(([uidKey, label]) => {
                                      const mem = activeChatMembers.find(m => m.userId === uidKey);
                                      return (
                                        <div
                                          key={uidKey}
                                          className="flex items-center justify-between gap-2 text-[11px] py-1"
                                        >
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setSelectedTagMemberUid(uidKey);
                                              setMemberTagInput(label);
                                            }}
                                            className="truncate text-[#19191A] font-medium hover:text-[#0077FF] cursor-pointer text-left"
                                          >
                                            {mem?.displayName || uidKey}
                                          </button>
                                          <div className="flex items-center gap-1 shrink-0">
                                            <span className="px-2 py-0.5 rounded-full bg-[#EBF3FF] text-[#0077FF] font-semibold text-[10px]">
                                              {label}
                                            </span>
                                            <button
                                              type="button"
                                              disabled={savingTags}
                                              onClick={() => handleSaveMemberTag(uidKey, '')}
                                              className="p-0.5 rounded text-[#818C99] hover:text-rose-600 cursor-pointer"
                                              title="Снять тег"
                                            >
                                              <X className="w-3 h-3" />
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </>
                            )}
                          </div>

                          {tagsFeedback && (
                            <div
                              className={`text-[11px] font-medium px-3 py-2 rounded-lg border ${
                                tagsFeedback.type === 'ok'
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600'
                                  : 'bg-rose-500/15 border-rose-500/30 text-rose-500'
                              }`}
                            >
                              {tagsFeedback.text}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    /* Compact read-only summary for regular members */
                    <div className="space-y-2.5">
                      <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] space-y-1.5 text-xs text-[#626D7A]">
                        <div className="flex items-center justify-between gap-2">
                          <span>Доступ:</span>
                          <span className="font-semibold text-[#19191A]">
                            {currentVisibility === 'private' ? 'Закрытый' : 'Открытый'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>Реакции:</span>
                          <span className="font-semibold text-[#19191A]">
                            {reactionsMode === 'off'
                              ? 'Выключены'
                              : reactionsMode === 'selected'
                              ? `Выбрано (${allowedReactions.length}) · до ${maxReactionsPerMessage}`
                              : `Все · до ${maxReactionsPerMessage}`}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>Чат в звонке:</span>
                          <span className="font-semibold text-[#19191A]">
                            {isCallChatEnabled ? 'Включён' : 'Выключен'}
                          </span>
                        </div>
                      </div>

                      {(isChannelChat || currentHideMembersList) && !canViewMembersList && (
                        <div className="text-[11px] text-[#626D7A] bg-white border border-[#E1E3E6] rounded-xl px-3 py-2 flex items-center gap-2">
                          <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span>
                            {isChannelChat
                              ? 'Список подписчиков канала скрыт — его видят только владелец, админы и модераторы.'
                              : 'Администрация скрыла список участников группы.'}
                          </span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setShowQrModal(true)}
                        className="w-full py-2.5 px-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                      >
                        <QrCode className="w-4 h-4 shrink-0" />
                        <span>QR-код и ссылка</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Direct Chat Controls: In-Call Chat & Personal QR-Code */}
              {isDirectChat && !isSystemChat && (
                <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#0077FF]">
                      <MessageSquare className="w-4 h-4 text-[#0077FF]" />
                      <span>Чат в звонке и QR-код</span>
                    </div>
                    {savingCallChatSetting && (
                      <Loader2 className="w-3.5 h-3.5 text-[#0077FF] animate-spin" />
                    )}
                  </div>

                  <div className="p-3 rounded-xl bg-white border border-[#E1E3E6] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-[#19191A]">
                          {isCallChatEnabled ? 'Чат в звонках доступен' : 'Чат в звонках отключён'}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                            isCallChatEnabled
                              ? 'bg-emerald-50 text-emerald-600'
                              : 'bg-zinc-100 text-zinc-500'
                          }`}
                        >
                          {isCallChatEnabled ? 'Активен' : 'Отключён'}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#818C99] leading-snug mt-0.5">
                        {isCallChatEnabled
                          ? 'Во время аудио- и видеозвонка собеседники могут переписываться прямо в окне звонка.'
                          : 'Чат внутри звонка отключён для этого диалога.'}
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={isCallChatEnabled}
                      disabled={savingCallChatSetting}
                      onClick={() => handleToggleCallChat(!isCallChatEnabled)}
                      className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-60 ${
                        isCallChatEnabled ? 'bg-[#0077FF]' : 'bg-[#9CA3AF]'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                          isCallChatEnabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {callChatFeedback && (
                    <div
                      className={`text-[11px] font-medium px-3 py-2 rounded-lg border ${
                        callChatFeedback.type === 'ok'
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600'
                          : 'bg-rose-500/15 border-rose-500/30 text-rose-500'
                      }`}
                    >
                      {callChatFeedback.text}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowQrModal(true)}
                    className="w-full py-2.5 px-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  >
                    <QrCode className="w-4 h-4 shrink-0" />
                    <span>QR-код личного чата</span>
                  </button>
                </div>
              )}

              {/* Members / Subscribers Menu Item (opens dedicated list modal) */}
              {activeChat.type !== 'direct' && !isSystemChat && (
                <button
                  type="button"
                  onClick={() => {
                    setMembersSearchQuery('');
                    setShowMembersModal(true);
                  }}
                  className="w-full p-3.5 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                      <Users className="w-4.5 h-4.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#19191A] truncate">
                        {membersMenuTitle}
                      </div>
                      <div className="text-[11px] text-[#818C99] truncate">
                        {canViewMembersList
                          ? `Открыть список (${totalMembersCount})`
                          : `Скрыто настройками · ${totalMembersCount} ${isChannelChat ? 'подп.' : 'уч.'}`}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!canViewMembersList && (
                      <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    )}
                    <span className="px-2 py-0.5 rounded-full bg-[#E5EBF1] text-[#0077FF] text-[11px] font-bold tabular-nums">
                      {totalMembersCount}
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#818C99]" />
                  </div>
                </button>
              )}

              {/* Settings buttons */}
              <div className="v7-btn-list">
                {otherUser && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenUserProfile(otherUser);
                    }}
                    className="v7-btn text-xs"
                  >
                    <Users className="w-4 h-4 shrink-0" />
                    <span>Открыть профиль собеседника</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenWallpaperModal();
                  }}
                  className="v7-btn-secondary text-xs"
                >
                  <Sparkles className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>Оформление и фон чата</span>
                </button>

                <button
                  type="button"
                  onClick={() => onTogglePinChat(activeChat.chatId)}
                  className="v7-btn-secondary text-xs"
                >
                  <Pin className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>{activeChat.isPinned ? 'Открепить чат' : 'Закрепить чат'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleArchiveChat(activeChat.chatId)}
                  className="v7-btn-secondary text-xs"
                >
                  {activeChat.isArchived ? (
                    <ArchiveRestore className="w-4 h-4 text-[#0077FF] shrink-0" />
                  ) : (
                    <Archive className="w-4 h-4 text-[#0077FF] shrink-0" />
                  )}
                  <span>{activeChat.isArchived ? 'Вернуть из архива' : 'В архив'}</span>
                </button>

                {activeChat.type !== 'direct' && (
                  <button
                    type="button"
                    onClick={() => setShowLeaveModal(true)}
                    className="v7-btn-danger text-xs"
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>Покинуть {activeChat.type === 'channel' ? 'канал' : 'группу'}</span>
                  </button>
                )}
              </div>

              {/* Block & Report & Delete */}
              <div className="pt-4 border-t border-[#E1E3E6] v7-btn-list">
                {otherUser && (
                  <button
                    type="button"
                    onClick={() => onBlockToggle(otherUser.uid, blockedOtherUser)}
                    className="v7-btn-danger text-xs"
                  >
                    <Ban className="w-4 h-4 shrink-0" />
                    <span>
                      {blockedOtherUser
                        ? 'Разблокировать пользователя'
                        : 'Заблокировать пользователя'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenReportModal}
                  className="v7-btn-secondary text-xs"
                >
                  <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Пожаловаться</span>
                </button>

                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-rose-500">
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Удалить чат</span>
                  </div>
                  <button
                    type="button"
                    disabled={deletingChat}
                    onClick={async () => {
                      setDeletingChat(true);
                      try {
                        await onDeleteChatForMe(activeChat.chatId);
                        onClose();
                      } finally {
                        setDeletingChat(false);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#E1E3E6] hover:bg-[#EDEFEF] text-left cursor-pointer disabled:opacity-50"
                  >
                    <div className="text-xs font-bold text-[#19191A]">Удалить у себя</div>
                    <div className="text-[10px] text-[#818C99]">
                      Чат исчезнет только из вашего списка
                    </div>
                  </button>
                  {canDeleteForBoth && (
                    <button
                      type="button"
                      disabled={deletingChat}
                      onClick={async () => {
                        setDeletingChat(true);
                        try {
                          await onDeleteChatForBoth(activeChat.chatId);
                          onClose();
                        } finally {
                          setDeletingChat(false);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 hover:bg-rose-500/25 text-left cursor-pointer disabled:opacity-50"
                    >
                      <div className="text-xs font-bold text-rose-500">
                        {activeChat.type === 'direct' ? 'Удалить у двоих' : 'Удалить у всех'}
                      </div>
                      <div className="text-[10px] text-rose-500/80">
                        {activeChat.type === 'direct'
                          ? 'Удалит переписку у вас и у собеседника'
                          : 'Удалит чат и сообщения для всех участников'}
                      </div>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {showQrModal && !isSystemChat && (
        <div
          className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={e => {
            e.stopPropagation();
            setShowQrModal(false);
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-t-3xl sm:rounded-2xl shadow-2xl text-[#19191A] max-h-[88dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E1E3E6] flex items-center justify-between gap-2 bg-[#F7F8FA] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                  <QrCode className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-[#19191A] truncate">
                    {isDirectChat ? 'QR-код личного чата' : 'Пригласительная ссылка и QR-код'}
                  </h4>
                  <p className="text-[11px] text-[#818C99] truncate">{activeChat.name}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {!isDirectChat && canManageGroupChannel && (
                  <button
                    type="button"
                    onClick={handleRotateInvite}
                    disabled={rotatingInvite || loadingInvite}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E1E3E6] text-[11px] font-semibold text-[#0077FF] hover:bg-[#EDEFEF] cursor-pointer disabled:opacity-50"
                  >
                    {rotatingInvite ? 'Сброс...' : 'Сбросить'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowQrModal(false)}
                  className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
                  title="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {canSwitchDirectQrTarget && (
                <div className="grid grid-cols-2 gap-1.5 bg-[#EDEFEF] p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setDirectQrTarget('self')}
                    className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer truncate ${
                      directQrTarget === 'self'
                        ? 'bg-white text-[#0077FF] shadow-2xs'
                        : 'text-[#626D7A] hover:text-[#19191A]'
                    }`}
                  >
                    Мой QR-код
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectQrTarget('peer')}
                    className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer truncate ${
                      directQrTarget === 'peer'
                        ? 'bg-white text-[#0077FF] shadow-2xs'
                        : 'text-[#626D7A] hover:text-[#19191A]'
                    }`}
                  >
                    QR собеседника
                  </button>
                </div>
              )}

              <p className="text-xs text-[#626D7A] leading-relaxed text-center">
                {isDirectChat
                  ? directQrTarget === 'peer' && canSwitchDirectQrTarget
                    ? `Отсканируйте QR-код, чтобы открыть личный диалог с ${activeChat.name}.`
                    : 'Дайте отсканировать этот QR-код или отправьте ссылку, чтобы собеседник сразу открыл с вами личный чат.'
                  : `Новые участники подключаются в ${
                      activeChat.type === 'channel' ? 'канал' : 'группу'
                    } по этому QR-коду или пригласительной ссылке.`}
              </p>

              {loadingInvite && !qrDataUrl ? (
                <div className="py-8 flex flex-col items-center justify-center gap-2 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6]">
                  <Loader2 className="w-6 h-6 text-[#0077FF] animate-spin" />
                  <span className="text-xs text-[#818C99]">Подготовка QR-кода...</span>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center p-4 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-3">
                  {qrDataUrl && (
                    <div
                      className="p-2.5 rounded-2xl border border-[#E1E3E6] shadow-2xs"
                      style={{ backgroundColor: '#FFFFFF' }}
                    >
                      <img src={qrDataUrl} alt="QR-код приглашения" className="w-44 h-44 block" />
                    </div>
                  )}

                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    onClick={e => (e.target as HTMLInputElement).select()}
                    className="w-full bg-white border border-[#DCE1E6] rounded-xl py-2 px-3 text-[11px] font-mono text-[#19191A] truncate select-all"
                  />

                  <div className="grid grid-cols-2 gap-2 w-full">
                    <button
                      type="button"
                      onClick={handleCopyInviteLink}
                      className="py-2.5 px-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedLink ? (
                        <Check className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{copiedLink ? 'Скопировано' : 'Копировать'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleShareInviteLink}
                      className="py-2.5 px-3 rounded-xl bg-[#E5EBF1] hover:bg-[#DCE5EE] text-[#0077FF] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Поделиться</span>
                    </button>
                  </div>

                  {sharedFeedback && (
                    <div className="text-[11px] text-emerald-500 font-medium">{sharedFeedback}</div>
                  )}
                </div>
              )}

              {inviteError && (
                <div className="flex items-center justify-between gap-2 text-xs text-rose-500 bg-rose-500/10 border border-rose-500/25 px-3 py-2 rounded-xl">
                  <span>{inviteError}</span>
                  {!isDirectChat && (
                    <button
                      type="button"
                      onClick={loadInviteAndRequests}
                      className="font-semibold underline cursor-pointer shrink-0"
                    >
                      Повторить
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showRequestsModal && !isDirectChat && !isSystemChat && canManageGroupChannel && (
        <div
          className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={e => {
            e.stopPropagation();
            setShowRequestsModal(false);
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-t-3xl sm:rounded-2xl shadow-2xl text-[#19191A] max-h-[88dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E1E3E6] flex items-center justify-between gap-2 bg-[#F7F8FA] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                  <UserCheck className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-[#19191A] truncate">
                      Заявки на вступление
                    </h4>
                    <span className="px-2 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] font-bold tabular-nums shrink-0">
                      {joinRequests.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#818C99] truncate">{activeChat.name}</p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={loadInviteAndRequests}
                  disabled={loadingRequests}
                  className="p-2 rounded-xl bg-white border border-[#E1E3E6] text-[#0077FF] hover:bg-[#EDEFEF] cursor-pointer disabled:opacity-50"
                  title="Обновить заявки"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingRequests ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setShowRequestsModal(false)}
                  className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
                  title="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-3 flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {currentVisibility === 'private' && (
                <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <Lock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#19191A]">Принимать по заявкам</div>
                      <div className="text-[10px] text-[#818C99]">
                        {currentJoinByRequest
                          ? 'Включено: участники ждут вашего одобрения'
                          : 'Выключено: вход по QR/ссылке сразу'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={currentJoinByRequest}
                    disabled={savingAccessSettings}
                    onClick={() => handleSaveAccessSettings('private', !currentJoinByRequest)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-60 ${
                      currentJoinByRequest ? 'bg-[#0077FF]' : 'bg-[#9CA3AF]'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        currentJoinByRequest ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )}

              {requestFeedback && (
                <div className="text-xs font-medium px-3 py-2 rounded-xl bg-[#E5EBF1] text-[#0077FF]">
                  {requestFeedback}
                </div>
              )}

              {loadingRequests && joinRequests.length === 0 ? (
                <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[#818C99]">
                  <Loader2 className="w-5 h-5 text-[#0077FF] animate-spin" />
                  <span>Загрузка заявок...</span>
                </div>
              ) : joinRequests.length === 0 ? (
                <div className="p-5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] text-xs text-[#818C99] text-center space-y-2 leading-relaxed">
                  <UserCheck className="w-8 h-8 text-[#0077FF] mx-auto" />
                  <div className="font-bold text-[#19191A]">Новых заявок пока нет</div>
                  <p className="text-[11px]">
                    Пользователи, перешедшие по QR-коду или ссылке, появятся здесь для одобрения.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {joinRequests.map(req => (
                    <div
                      key={req.requestId}
                      className="p-3 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={
                            req.avatarUrl ||
                            `https://ui-avatars.com/api/?name=${encodeURIComponent(
                              req.displayName
                            )}&background=6366f1&color=fff&bold=true`
                          }
                          alt={req.displayName}
                          className="w-9 h-9 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                        />
                        <div className="min-w-0 flex-1">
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

                      {req.message && (
                        <div className="text-xs text-[#656565] bg-white border border-[#E1E3E6] px-3 py-2 rounded-xl italic">
                          «{req.message}»
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={reviewingRequestId === req.requestId}
                          onClick={() => handleReviewRequest(req, 'approve')}
                          className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                        >
                          Принять
                        </button>
                        <button
                          type="button"
                          disabled={reviewingRequestId === req.requestId}
                          onClick={() => handleReviewRequest(req, 'reject')}
                          className="py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                        >
                          Отклонить
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-[#E1E3E6] flex items-center justify-between gap-2 bg-[#F7F8FA] shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowRequestsModal(false);
                  setShowQrModal(true);
                }}
                className="flex-1 py-2.5 px-3 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <QrCode className="w-4 h-4 shrink-0" />
                <span>Открыть QR-код</span>
              </button>
              <button
                type="button"
                onClick={() => setShowRequestsModal(false)}
                className="py-2.5 px-4 rounded-xl bg-white border border-[#E1E3E6] hover:bg-[#EDEFEF] text-[#19191A] text-xs font-semibold cursor-pointer"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

      {showMembersModal && activeChat.type !== 'direct' && !isSystemChat && (
        <div
          className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={e => {
            e.stopPropagation();
            setShowMembersModal(false);
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-t-3xl sm:rounded-2xl shadow-2xl text-[#19191A] max-h-[88dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E1E3E6] flex items-center justify-between gap-2 bg-[#F7F8FA] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                  {canViewMembersList ? (
                    <Users className="w-4.5 h-4.5" />
                  ) : (
                    <Lock className="w-4.5 h-4.5 text-amber-500" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-[#19191A] truncate">
                      {membersMenuTitle}
                    </h4>
                    <span className="px-2 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] font-bold tabular-nums shrink-0">
                      {totalMembersCount}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#818C99] truncate">{activeChat.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMembersModal(false)}
                className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer shrink-0"
                title="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {isGroupChat && canManageGroupChannel && (
                <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <EyeOff className="w-4 h-4 text-[#0077FF] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-[#19191A]">
                          Скрывать кто сидит в группе
                        </span>
                        {totalMembersCount >= 100 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#E5EBF1] text-[#0077FF] text-[10px] font-bold">
                            100+ чел.
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-[#818C99]">
                        {currentHideMembersList
                          ? 'Обычные участники не видят список — только владелец и модераторы'
                          : 'Список открыт всем участникам группы (можно скрыть при росте до 100+ чел.)'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={currentHideMembersList}
                    disabled={savingAccessSettings}
                    onClick={() =>
                      handleSaveAccessSettings(
                        currentVisibility,
                        currentJoinByRequest,
                        !currentHideMembersList
                      )
                    }
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-60 ${
                      currentHideMembersList ? 'bg-[#0077FF]' : 'bg-[#9CA3AF]'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        currentHideMembersList ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )}

              {!canViewMembersList ? (
                <div className="p-6 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] text-center space-y-2.5">
                  <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center mx-auto">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold text-[#19191A]">
                    {isChannelChat ? 'Список подписчиков скрыт' : 'Список участников скрыт'}
                  </div>
                  <p className="text-xs text-[#626D7A] leading-relaxed">
                    {isChannelChat
                      ? `В каналах просматривать список подписчиков могут только владелец, администраторы и модераторы. Всего подписчиков: ${totalMembersCount}.`
                      : `Администрация группы скрыла список участников. Всего участников: ${totalMembersCount}.`}
                  </p>
                </div>
              ) : (
                <>
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#818C99] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={membersSearchQuery}
                      onChange={e => setMembersSearchQuery(e.target.value)}
                      placeholder={
                        isChannelChat
                          ? 'Поиск по подписчикам или роли...'
                          : 'Поиск по участникам или роли...'
                      }
                      className="w-full bg-[#F7F8FA] border border-[#E1E3E6] rounded-xl pl-9 pr-3 py-2 text-xs text-[#19191A] placeholder:text-[#818C99] focus:outline-none focus:border-[#0077FF]"
                    />
                  </div>

                  {isChannelChat && (
                    <div className="px-3 py-2 rounded-xl bg-[#EBF3FF] border border-[#0077FF]/20 text-[11px] text-[#0077FF] font-medium flex items-center gap-2">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Список подписчиков виден только владельцу и модераторам канала.</span>
                    </div>
                  )}

                  {filteredMembers.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[#818C99] bg-[#F7F8FA] rounded-2xl border border-[#E1E3E6]">
                      {membersSearchQuery.trim()
                        ? 'По вашему запросу никого не найдено'
                        : 'Список пока пуст'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredMembers.map(member => (
                        <div
                          key={member.userId}
                          className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2"
                        >
                          <div
                            onClick={() => {
                              setShowMembersModal(false);
                              onOpenUserProfile(member.userId);
                            }}
                            className="flex items-center gap-2.5 overflow-hidden cursor-pointer group flex-1 min-w-0"
                          >
                            <img
                              src={member.avatarUrl}
                              alt={member.displayName}
                              className="w-9 h-9 rounded-full object-cover shrink-0 border border-[#E1E3E6]"
                            />
                            <div className="overflow-hidden min-w-0">
                              <div className="text-xs font-semibold text-[#19191A] group-hover:text-[#0077FF] truncate">
                                {member.displayName}
                                {member.userId === myUid ? ' (Вы)' : ''}
                              </div>
                              <div className="text-[10px] text-[#0077FF] font-medium flex items-center gap-1 flex-wrap">
                                {member.role === 'owner' && (
                                  <Crown className="w-3 h-3 text-amber-500 shrink-0" />
                                )}
                                {member.role === 'admin' && (
                                  <Shield className="w-3 h-3 text-[#0077FF] shrink-0" />
                                )}
                                {member.role === 'moderator' && (
                                  <ShieldCheck className="w-3 h-3 text-emerald-500 shrink-0" />
                                )}
                                <span>{ROLE_LABELS[member.role] || member.role}</span>
                                {memberTagsMap[member.userId] && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-[#EBF3FF] text-[#0077FF] text-[9px] font-bold">
                                    {memberTagsMap[member.userId]}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {canManageGroupChannel && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedTagMemberUid(member.userId);
                                  setMemberTagInput(memberTagsMap[member.userId] || '');
                                  setDrawerTab('overview');
                                  setManagementTab('tags');
                                  setShowMembersModal(false);
                                }}
                                className="px-2 py-1 rounded-lg bg-white border border-[#E1E3E6] hover:border-[#0077FF]/40 text-[10px] font-semibold text-[#0077FF] cursor-pointer flex items-center gap-1"
                                title="Назначить или изменить тег"
                              >
                                <Tag className="w-3 h-3" />
                                <span>{memberTagsMap[member.userId] ? 'Тег' : '+ Тег'}</span>
                              </button>
                            )}
                            {canManageMembers &&
                              member.userId !== myUid &&
                              member.role !== 'owner' && (
                                <>
                                  {isOwnerOrAdmin && (
                                    <select
                                      value={member.role}
                                      onChange={e =>
                                        onUpdateMemberRole(
                                          activeChat.chatId,
                                          member.userId,
                                          e.target.value as 'admin' | 'moderator' | 'member'
                                        )
                                      }
                                      className="bg-white border border-[#E1E3E6] rounded-lg text-[11px] text-[#19191A] px-2 py-1 focus:outline-none focus:border-[#0077FF]"
                                    >
                                      <option value="member">Участник</option>
                                      <option value="moderator">Модератор</option>
                                      <option value="admin">Администратор</option>
                                    </select>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onRemoveMember(activeChat.chatId, member.userId)}
                                    className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 cursor-pointer"
                                    title={isChannelChat ? 'Удалить из канала' : 'Удалить из группы'}
                                  >
                                    <UserMinus className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="px-5 py-3 border-t border-[#E1E3E6] flex items-center justify-end bg-[#F7F8FA] shrink-0">
              <button
                type="button"
                onClick={() => setShowMembersModal(false)}
                className="py-2 px-4 rounded-xl bg-white border border-[#E1E3E6] hover:bg-[#EDEFEF] text-[#19191A] text-xs font-semibold cursor-pointer"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

      {showLeaveModal && (
        <LeaveChatModal
          chatId={activeChat.chatId}
          chatName={activeChat.name}
          chatType={activeChat.type === 'channel' ? 'channel' : 'group'}
          isOwner={Boolean(myUid && activeChat.ownerId === myUid)}
          onClose={() => setShowLeaveModal(false)}
          onLeft={() => {
            setShowLeaveModal(false);
            onClose();
          }}
        />
      )}
    </div>
  );
};

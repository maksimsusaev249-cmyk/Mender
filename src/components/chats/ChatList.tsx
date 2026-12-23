import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { useCommunities, ClientDialogSummary } from '../../context/CommunityContext';
import {
  Search,
  Users,
  Radio,
  Pin,
  PinOff,
  VolumeX,
  Volume2,
  Sparkles,
  MessageSquarePlus,
  ShieldCheck,
  CheckCircle2,
  Crown,
  X,
  Image as ImageIcon,
  Mic,
  Video,
  MoreVertical,
  Archive,
  ArchiveRestore,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Smile,
  FolderPlus,
  Folder,
  Pencil,
  Check,
  LogOut,
  QrCode,
  Building2,
} from 'lucide-react';
import { CreateGroupModal } from './CreateGroupModal';
import { ChatFolderModal } from './ChatFolderModal';
import { FolderPickerModal } from '../common/FolderPickerModal';
import { LeaveChatModal } from './LeaveChatModal';
import { SearchModal } from '../search/SearchModal';
import { WallpaperStudioModal } from '../wallpapers/WallpaperStudioModal';
import { QrLinkScannerModal } from '../auth/QrLinkScannerModal';
import { Avatar } from '../common/Avatar';
import { MenderPlusBadge } from '../common/MenderPlusBadge';
import { TypingIndicatorText } from '../common/TypingIndicatorText';
import { listChatDrafts } from '../../utils/offlineSync';
import { Chat, ChatFolder } from '../../types';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import { PullToRefreshBanner } from '../common/PullToRefreshBanner';

interface ChatMenuState {
  chat: Chat;
  x: number;
  y: number;
}

export const ChatList: React.FC = () => {
  const {
    chats,
    activeChatId,
    setActiveChatId,
    unreadCountByChat,
    markChatAsRead,
    chatFolders,
    createChatFolder,
    updateChatFolder,
    deleteChatFolder,
    toggleChatInFolder,
    usersDirectory,
    typingUsersByChat,
    startDirectChatWithUser,
    togglePinChat,
    toggleMuteChat,
    toggleArchiveChat,
    deleteChatForMe,
    deleteChatForBoth,
    refreshPageDataNow,
  } = useChat();
  const { profile, isUserBlocked } = useAuth();
  const {
    allClientDialogs,
    totalClientUnreadCount,
    activeClientDialog,
    openClientDialogInChats,
    closeClientDialog,
  } = useCommunities();

  const { pullDistance, isPullRefreshing, pullJustUpdated, pullHandlers } = usePullToRefresh(() =>
    refreshPageDataNow({ force: true })
  );

  useEffect(() => {
    void refreshPageDataNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  const [filter, setFilter] = useState<'all' | 'direct' | 'group' | 'channel' | 'clients'>('all');
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [allChatFoldersModalOpen, setAllChatFoldersModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<ChatFolder | null>(null);
  const [initialFolderChatId, setInitialFolderChatId] = useState<string | null>(null);
  const [localQuery, setLocalQuery] = useState('');
  const [showArchiveView, setShowArchiveView] = useState(false);
  const [menuState, setMenuState] = useState<ChatMenuState | null>(null);
  const [leaveModalChat, setLeaveModalChat] = useState<Chat | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [menuError, setMenuError] = useState('');
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  }));

  useEffect(() => {
    try {
      const pendingFolderId = sessionStorage.getItem('mender_pending_chat_folder');
      if (pendingFolderId) {
        sessionStorage.removeItem('mender_pending_chat_folder');
        setShowArchiveView(false);
        setActiveFolderId(pendingFolderId);
      }
    } catch {
      // ignore
    }
    const onOpenFolder = (e: Event) => {
      const custom = e as CustomEvent<string | null>;
      setShowArchiveView(false);
      setActiveFolderId(custom.detail || null);
    };
    window.addEventListener('mender:open-chat-folder', onOpenFolder);
    return () => window.removeEventListener('mender:open-chat-folder', onOpenFolder);
  }, []);

  useEffect(() => {
    if (activeFolderId && !chatFolders.some(f => f.folderId === activeFolderId)) {
      setActiveFolderId(null);
    }
  }, [activeFolderId, chatFolders]);

  const foldersScrollRef = useRef<HTMLDivElement | null>(null);
  const folderDragRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    didDrag: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, didDrag: false });
  const [canScrollFoldersLeft, setCanScrollFoldersLeft] = useState(false);
  const [canScrollFoldersRight, setCanScrollFoldersRight] = useState(false);

  const updateFoldersScrollState = useCallback(() => {
    const el = foldersScrollRef.current;
    if (!el) {
      setCanScrollFoldersLeft(false);
      setCanScrollFoldersRight(false);
      return;
    }
    setCanScrollFoldersLeft(el.scrollLeft > 4);
    setCanScrollFoldersRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateFoldersScrollState();
    const el = foldersScrollRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
        updateFoldersScrollState();
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', updateFoldersScrollState);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateFoldersScrollState);
      ro.observe(el);
    }

    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', updateFoldersScrollState);
      if (ro) ro.disconnect();
    };
  }, [updateFoldersScrollState, chatFolders.length, activeFolderId, showArchiveView]);

  const scrollFoldersBy = (delta: number) => {
    const el = foldersScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const handleFoldersMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = foldersScrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;

    folderDragRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      didDrag: false,
    };

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!folderDragRef.current.active || !foldersScrollRef.current) return;
      const dx = moveEvent.clientX - folderDragRef.current.startX;
      if (Math.abs(dx) > 5) {
        folderDragRef.current.didDrag = true;
      }
      if (folderDragRef.current.didDrag) {
        foldersScrollRef.current.scrollLeft = folderDragRef.current.startScrollLeft - dx;
        updateFoldersScrollState();
      }
    };

    const onMouseUp = () => {
      folderDragRef.current.active = false;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.setTimeout(() => {
        folderDragRef.current.didDrag = false;
      }, 0);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  useEffect(() => {
    if (!menuState) {
      setMenuError('');
      return;
    }
    const syncViewport = () => {
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    syncViewport();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) {
        setMenuState(null);
      }
    };
    window.addEventListener('resize', syncViewport);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuState, busyAction]);
  const [createModalType, setCreateModalType] = useState<'direct' | 'group' | 'channel' | null>(
    null
  );
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [showWallpaperModal, setShowWallpaperModal] = useState(false);
  const [showQrScannerModal, setShowQrScannerModal] = useState(false);
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>(() =>
    listChatDrafts(profile?.uid)
  );

  useEffect(() => {
    const syncDrafts = () => setChatDrafts(listChatDrafts(profile?.uid));
    syncDrafts();
    window.addEventListener('mender:drafts-updated', syncDrafts);
    return () => window.removeEventListener('mender:drafts-updated', syncDrafts);
  }, [profile?.uid]);

  const normalizedQuery = localQuery.trim().toLowerCase();

  const usersById = useMemo(() => {
    const map = new Map<string, (typeof usersDirectory)[number]>();
    usersDirectory.forEach(u => map.set(u.uid, u));
    return map;
  }, [usersDirectory]);

  const unblockedChats = useMemo(() => {
    return chats.filter(chat => {
      if (chat.type === 'direct') {
        const otherUid = chat.ownerId === profile?.uid ? chat.peerUserId : chat.ownerId;
        if (otherUid && isUserBlocked(otherUid)) return false;
      }
      return true;
    });
  }, [chats, profile?.uid, isUserBlocked]);

  const activeUnblockedChats = useMemo(
    () => unblockedChats.filter(c => !c.isArchived),
    [unblockedChats]
  );

  const archivedUnblockedChats = useMemo(
    () => unblockedChats.filter(c => Boolean(c.isArchived)),
    [unblockedChats]
  );

  const unreadByTab = useMemo(() => {
    const counts = { all: totalClientUnreadCount, direct: 0, group: 0, channel: 0, clients: totalClientUnreadCount };
    for (const chat of activeUnblockedChats) {
      const u = unreadCountByChat[chat.chatId] || 0;
      if (u <= 0) continue;
      counts.all += u;
      if (chat.type === 'direct') counts.direct += u;
      else if (chat.type === 'group') counts.group += u;
      else if (chat.type === 'channel') counts.channel += u;
    }
    return counts;
  }, [activeUnblockedChats, unreadCountByChat, totalClientUnreadCount]);

  const activeFolder = useMemo(
    () => (activeFolderId ? chatFolders.find(f => f.folderId === activeFolderId) || null : null),
    [activeFolderId, chatFolders]
  );

  const chatMatchesFolder = (chat: Chat, folder: ChatFolder) => {
    const inIds = Array.isArray(folder.chatIds) && folder.chatIds.includes(chat.chatId);
    const inTypes =
      Array.isArray(folder.includeTypes) && folder.includeTypes.includes(chat.type);
    return inIds || inTypes;
  };

  const filteredChats = useMemo(() => {
    if (!showArchiveView && !activeFolder && filter === 'clients') {
      return [];
    }
    const sourceList = showArchiveView ? archivedUnblockedChats : activeUnblockedChats;
    return sourceList.filter(chat => {
      if (!showArchiveView && activeFolder) {
        if (!chatMatchesFolder(chat, activeFolder)) return false;
      } else if (!showArchiveView && filter !== 'all' && chat.type !== filter) {
        return false;
      }
      if (!normalizedQuery) return true;
      const nameMatch = chat.name?.toLowerCase().includes(normalizedQuery);
      const lastMsgMatch = chat.lastMessageText?.toLowerCase().includes(normalizedQuery);
      const descMatch = chat.description?.toLowerCase().includes(normalizedQuery);
      return Boolean(nameMatch || lastMsgMatch || descMatch);
    });
  }, [
    showArchiveView,
    archivedUnblockedChats,
    activeUnblockedChats,
    activeFolder,
    filter,
    normalizedQuery,
  ]);

  const visibleClientDialogs = useMemo<ClientDialogSummary[]>(() => {
    if (showArchiveView || activeFolder) return [];
    if (filter !== 'all' && filter !== 'clients') return [];

    const list = [...allClientDialogs];
    if (
      activeClientDialog &&
      !list.some((d) => d.dialogId === activeClientDialog.dialogId)
    ) {
      list.unshift(activeClientDialog);
    }

    if (!normalizedQuery) return list;
    return list.filter((d) => {
      const hay = [
        d.title,
        d.subtitle,
        d.lastMessageText,
        d.community?.name || '',
        d.community?.handle || '',
        d.thread?.clientUsername || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [
    showArchiveView,
    activeFolder,
    filter,
    allClientDialogs,
    activeClientDialog,
    normalizedQuery,
  ]);

  const pinnedChats = useMemo(
    () => filteredChats.filter(c => c.isPinned),
    [filteredChats]
  );
  const regularChats = useMemo(
    () => filteredChats.filter(c => !c.isPinned),
    [filteredChats]
  );

  const getSafeChatMs = useCallback((ts?: any): number => {
    if (!ts) return 0;
    try {
      if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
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
      return 0;
    } catch {
      return 0;
    }
  }, []);

  const mergedRegularFeed = useMemo(() => {
    const items: Array<
      | { kind: 'chat'; id: string; sortMs: number; chat: Chat }
      | { kind: 'client'; id: string; sortMs: number; dialog: ClientDialogSummary }
    > = [
      ...regularChats.map((chat) => ({
        kind: 'chat' as const,
        id: chat.chatId,
        sortMs: getSafeChatMs(chat.updatedAt),
        chat,
      })),
      ...visibleClientDialogs.map((dialog) => ({
        kind: 'client' as const,
        id: dialog.dialogId,
        sortMs: dialog.updatedAtMs || 0,
        dialog,
      })),
    ];
    items.sort((a, b) => {
      const diff = b.sortMs - a.sortMs;
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });
    return items;
  }, [regularChats, visibleClientDialogs, getSafeChatMs]);

  const otherRegisteredUsers = useMemo(() => {
    const seenUsernames = new Set<string>();
    if (profile?.username) {
      seenUsernames.add(profile.username.toLowerCase());
    }
    return usersDirectory.filter(u => {
      if (u.uid === profile?.uid || isUserBlocked(u.uid)) return false;
      const uname = (u.username || '').toLowerCase();
      if (uname && seenUsernames.has(uname)) return false;
      if (uname) seenUsernames.add(uname);
      return true;
    });
  }, [usersDirectory, profile?.uid, profile?.username, isUserBlocked]);

  const matchedUsers = useMemo(() => {
    if (!normalizedQuery) return [];
    return otherRegisteredUsers.filter(
      u =>
        u.displayName?.toLowerCase().includes(normalizedQuery) ||
        u.username?.toLowerCase().includes(normalizedQuery)
    );
  }, [otherRegisteredUsers, normalizedQuery]);

  const formatChatTime = (ts?: any) => {
    const ms = getSafeChatMs(ts);
    if (!ms) return '';
    try {
      const date = new Date(ms);
      if (Number.isNaN(date.getTime())) return '';
      const now = new Date();
      const sameDay =
        date.getDate() === now.getDate() &&
        date.getMonth() === now.getMonth() &&
        date.getFullYear() === now.getFullYear();
      if (sameDay) {
        return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      }
      const yesterday = new Date(now);
      yesterday.setDate(now.getDate() - 1);
      if (
        date.getDate() === yesterday.getDate() &&
        date.getMonth() === yesterday.getMonth() &&
        date.getFullYear() === yesterday.getFullYear()
      ) {
        return 'Вчера';
      }
      return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
    } catch {
      return '';
    }
  };

  const renderChatRow = (chat: Chat) => {
    const isActive = chat.chatId === activeChatId;
    const isSystemSecurityChat =
      chat.peerUserId === 'mender_security_bot' ||
      chat.chatId.startsWith('chat_system_security_');
    const isSystemChannelsChat =
      chat.peerUserId === 'mender_channels_bot' ||
      chat.chatId.startsWith('chat_system_channels_');
    const isAnySystemChat = isSystemSecurityChat || isSystemChannelsChat;

    const otherUid =
      chat.type === 'direct'
        ? chat.ownerId === profile?.uid
          ? chat.peerUserId
          : chat.ownerId
        : null;
    const peerProfile = otherUid ? usersById.get(otherUid) : undefined;
    const isOnline = Boolean(peerProfile?.status === 'online' && !isAnySystemChat);
    const isSentByMe = Boolean(profile?.uid && chat.lastMessageSenderId === profile.uid);
    const chatTypingUsers = typingUsersByChat[chat.chatId] || [];
    const chatDraftText = chatDrafts[chat.chatId] || '';
    const unreadCount = unreadCountByChat[chat.chatId] || 0;

    const mediaPreviewIcon =
      chat.lastMessageType === 'image' ? (
        <ImageIcon className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
      ) : chat.lastMessageType === 'voice' ? (
        <Mic className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
      ) : chat.lastMessageType === 'video' || chat.lastMessageType === 'video_circle' ? (
        <Video className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
      ) : chat.lastMessageType === 'sticker' ? (
        <Smile className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
      ) : null;

    const openChatMenuAt = (chatObj: Chat, clientX: number, clientY: number) => {
      setMenuState({
        chat: chatObj,
        x: clientX,
        y: clientY,
      });
    };

    return (
      <div
        key={chat.chatId}
        onClick={() => {
          closeClientDialog();
          setActiveChatId(chat.chatId);
          markChatAsRead(chat.chatId);
        }}
        onContextMenu={e => {
          e.preventDefault();
          e.stopPropagation();
          openChatMenuAt(chat, e.clientX, e.clientY);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            closeClientDialog();
            setActiveChatId(chat.chatId);
            markChatAsRead(chat.chatId);
          }
        }}
        className={`group relative px-3.5 py-2.5 min-h-[64px] sm:min-h-[60px] min-w-0 flex items-center gap-3 transition-colors cursor-pointer ${
          isActive
            ? 'mx-1.5 sm:mx-2 my-0.5 rounded-xl bg-[#EBF3FF]/90 dark:bg-[#0077FF]/15 text-[#18191C] dark:text-[#F2F4F8]'
            : 'border-b border-[#ECEFF4]/75 dark:border-[#23262E]/80 hover:bg-[#F3F5F8]/80 dark:hover:bg-[#1E2128]'
        }`}
      >
        {/* Avatar */}
        <div className="relative shrink-0">
          <Avatar
            src={chat.avatarUrl}
            name={chat.name}
            isSystemSecurity={isSystemSecurityChat}
            className="w-11.5 h-11.5 sm:w-10.5 sm:h-10.5 rounded-full"
          />
          {isSystemSecurityChat ? (
            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#0077FF] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191B1F]">
              <ShieldCheck className="w-2.5 h-2.5" />
            </span>
          ) : isSystemChannelsChat ? (
            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-amber-500 text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191B1F]">
              <Crown className="w-2.5 h-2.5" />
            </span>
          ) : isOnline ? (
            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#34C759] ring-2 ring-white dark:ring-[#191B1F]" />
          ) : chat.type === 'group' ? (
            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#0077FF] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191B1F]">
              <Users className="w-2.5 h-2.5" />
            </span>
          ) : chat.type === 'channel' ? (
            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#2688EB] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191B1F]">
              <Radio className="w-2.5 h-2.5" />
            </span>
          ) : null}
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <h4
                className={`text-[14.5px] sm:text-[13.5px] font-semibold truncate flex items-center gap-1 ${
                  isActive ? 'text-[#0077FF]' : 'text-[#18191C]'
                }`}
              >
                <span className="truncate">{chat.name}</span>
                {chat.type === 'direct' && peerProfile && !isAnySystemChat && (
                  <MenderPlusBadge user={peerProfile} size="xs" />
                )}
              </h4>
              {isAnySystemChat && (
                <CheckCircle2
                  className="w-3.5 h-3.5 text-[#0077FF] shrink-0"
                  aria-label="Официальный бот Mender"
                />
              )}
              {chat.isMuted && (
                <VolumeX className="w-3.5 h-3.5 text-[#717B8C] shrink-0" aria-label="Без звука" />
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {chat.isPinned && (
                <Pin className="w-3 h-3 text-[#0077FF] shrink-0" aria-label="Закреплён" />
              )}
              <span className="text-[11px] text-[#717B8C] tabular-nums">
                {formatChatTime(chat.updatedAt)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1 min-w-0 text-[13px] sm:text-xs text-[#626D7A]">
              {chatTypingUsers.length > 0 ? (
                <TypingIndicatorText
                  typingUsers={chatTypingUsers}
                  isDirect={chat.type === 'direct'}
                  showPrefix={chat.type !== 'direct'}
                  className="text-[#0077FF] font-medium min-w-0"
                />
              ) : chatDraftText ? (
                <>
                  <span className="text-[#E64646] font-semibold shrink-0">Черновик:</span>
                  <p className="truncate text-[#18191C]">{chatDraftText}</p>
                </>
              ) : (
                <>
                  {isSentByMe && (
                    <span className="text-[#0077FF] font-medium shrink-0">Вы:</span>
                  )}
                  {mediaPreviewIcon}
                  <p className="truncate">
                    {chat.lastMessageText || chat.description || 'Открыть диалог'}
                  </p>
                </>
              )}
            </div>
            {unreadCount > 0 && (
              <span
                className={`min-w-[20px] h-[20px] px-1.5 rounded-full text-[11px] font-bold leading-[20px] text-center tabular-nums shrink-0 ${
                  chat.isMuted
                    ? 'bg-[#CBD5E1] dark:bg-[#333945] text-[#334155] dark:text-[#CBD5E1]'
                    : 'bg-[#0077FF] text-white'
                }`}
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </div>
        </div>

        {/* Three-dots Chat Menu Button (ghost, hover-revealed on desktop) */}
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            openChatMenuAt(chat, rect.right, rect.bottom + 6);
          }}
          className="w-9 h-9 sm:w-8 sm:h-8 rounded-xl bg-transparent hover:bg-[#EAEFF6] md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 opacity-80 flex items-center justify-center text-[#717B8C] hover:text-[#18191C] transition-all cursor-pointer shrink-0"
          title="Действия с чатом"
          aria-label={`Действия для чата ${chat.name}`}
        >
          <MoreVertical className="w-4 h-4" />
        </button>
      </div>
    );
  };

  const renderClientDialogRow = (dialog: ClientDialogSummary) => {
    const isActive = !activeChatId && activeClientDialog?.dialogId === dialog.dialogId;
    const isStaff = dialog.viewerRole === 'staff';
    const isSentByMe = Boolean(profile?.uid && dialog.lastMessageSenderId === profile.uid);
    const communityTitle = dialog.community?.name || 'Сообщество';

    return (
      <div
        key={dialog.dialogId}
        onClick={() => {
          setActiveChatId(null);
          openClientDialogInChats(dialog.communityId, dialog.clientId);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setActiveChatId(null);
            openClientDialogInChats(dialog.communityId, dialog.clientId);
          }
        }}
        className={`group relative px-3.5 py-2.5 min-h-[64px] sm:min-h-[60px] min-w-0 flex items-center gap-3 transition-colors cursor-pointer ${
          isActive
            ? 'mx-1.5 sm:mx-2 my-0.5 rounded-xl bg-[#EBF3FF]/90 dark:bg-[#0077FF]/15 text-[#18191C] dark:text-[#F2F4F8]'
            : 'border-b border-[#ECEFF4]/75 dark:border-[#23262E]/80 hover:bg-[#F3F5F8]/80 dark:hover:bg-[#1E2128]'
        }`}
      >
        <div className="relative shrink-0">
          <Avatar
            src={dialog.avatarUrl}
            name={dialog.title}
            className="w-11.5 h-11.5 sm:w-10.5 sm:h-10.5 rounded-full"
          />
          <span
            className={`absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191B1F] ${
              isStaff ? 'bg-[#0077FF]' : 'bg-[#10B981]'
            }`}
          >
            <Building2 className="w-2.5 h-2.5" />
          </span>
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <h4
                className={`text-[14.5px] sm:text-[13.5px] font-semibold truncate ${
                  isActive ? 'text-[#0077FF]' : 'text-[#18191C]'
                }`}
              >
                {dialog.title}
              </h4>
              <span
                className={`px-1.5 py-0.2 rounded-md text-[9.5px] font-bold shrink-0 ${
                  dialog.status === 'closed'
                    ? 'bg-[#F3F5F8] text-[#717B8C]'
                    : isStaff
                    ? 'bg-[#EBF3FF] text-[#0077FF]'
                    : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {dialog.status === 'closed' ? 'Закрыто' : isStaff ? 'Клиент' : 'Сообщество'}
              </span>
            </div>

            <span className="text-[11px] text-[#717B8C] tabular-nums shrink-0">
              {formatChatTime(dialog.updatedAt)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1 min-w-0 text-[13px] sm:text-xs text-[#626D7A]">
              {isSentByMe ? (
                <span className="text-[#0077FF] font-medium shrink-0">Вы:</span>
              ) : isStaff && dialog.lastMessageSenderId !== dialog.clientId && dialog.lastStaffResponderName ? (
                <span className="text-[#0077FF] font-medium shrink-0">
                  {dialog.lastStaffResponderName}:
                </span>
              ) : null}
              <p className="truncate">
                {dialog.lastMessageText ||
                  (isStaff ? `Обращение в «${communityTitle}»` : `Написать в «${communityTitle}»`)}
              </p>
            </div>

            {dialog.unreadCount > 0 && (
              <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#0077FF] text-white text-[11px] font-bold leading-[20px] text-center tabular-nums shrink-0">
                {dialog.unreadCount > 99 ? '99+' : dialog.unreadCount}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="w-full min-w-0 overflow-hidden bg-white flex flex-col h-full shrink-0 select-none text-[#18191C] transition-colors duration-200">
      {/* Header & Controls */}
      <div className="px-3.5 pt-3 pb-0 border-b border-[#ECEFF4] dark:border-[#262930] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {showArchiveView && (
              <button
                type="button"
                onClick={() => setShowArchiveView(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-transparent hover:bg-[#F3F5F8] dark:hover:bg-[#22252A] text-[#18191C] dark:text-[#F2F4F8] flex items-center justify-center cursor-pointer transition-colors shrink-0"
                title="Назад ко всем чатам"
              >
                <ArrowLeft className="w-4 h-4 text-[#0077FF]" />
              </button>
            )}
            <div className="flex items-baseline gap-1.5 min-w-0">
              <h2 className="text-[19px] sm:text-[17px] font-bold tracking-tight text-[#18191C] dark:text-[#F2F4F8] whitespace-nowrap">
                {showArchiveView ? 'Архив' : 'Чаты'}
              </h2>
              <span className="text-xs text-[#717B8C] dark:text-[#8E96A4] font-medium tabular-nums">
                {showArchiveView
                  ? archivedUnblockedChats.length
                  : activeUnblockedChats.length + allClientDialogs.length}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {profile?.uid && (
              <button
                type="button"
                onClick={() => {
                  closeClientDialog();
                  setActiveChatId(`chat_system_security_${profile.uid}`);
                }}
                className="min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl hover:bg-[#F3F5F8] dark:hover:bg-[#22252A] text-[#717B8C] hover:text-[#0077FF] dark:text-[#949CA8] dark:hover:text-[#4DA3FF] transition-colors cursor-pointer flex items-center justify-center"
                title="Mender Безопасность"
                aria-label="Mender Безопасность"
              >
                <ShieldCheck className="w-[18px] h-[18px]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowQrScannerModal(true)}
              className="min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl hover:bg-[#F3F5F8] dark:hover:bg-[#22252A] text-[#717B8C] hover:text-[#0077FF] dark:text-[#949CA8] dark:hover:text-[#4DA3FF] transition-colors cursor-pointer flex items-center justify-center"
              title="Сканировать QR-код или вставить ссылку (личный чат, группа, канал)"
              aria-label="Сканировать QR-код"
            >
              <QrCode className="w-[18px] h-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => setShowWallpaperModal(true)}
              className="min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl hover:bg-[#F3F5F8] dark:hover:bg-[#22252A] text-[#717B8C] hover:text-[#0077FF] dark:text-[#949CA8] dark:hover:text-[#4DA3FF] transition-colors cursor-pointer flex items-center justify-center"
              title="Фоны чатов"
              aria-label="Фоны чатов"
            >
              <Sparkles className="w-[18px] h-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => setCreateModalType('direct')}
              className="ml-1 min-h-[36px] sm:min-h-[34px] px-3 sm:px-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 active:scale-[0.98]"
              title="Создать чат, беседу или канал"
              aria-label="Написать"
            >
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Написать</span>
              <span className="sm:hidden">Новый</span>
            </button>
          </div>
        </div>

        {/* Live Inline Search Input */}
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-[#717B8C] dark:text-[#8E96A4] absolute left-3 pointer-events-none" />
          <input
            type="text"
            value={localQuery}
            onChange={e => setLocalQuery(e.target.value)}
            placeholder={showArchiveView ? 'Поиск в архиве…' : 'Поиск диалогов и контактов…'}
            className="w-full bg-[#F3F5F8] dark:bg-[#22252A] focus:bg-white dark:focus:bg-[#15171A] border border-transparent focus:border-[#0077FF]/45 rounded-xl py-2 sm:py-1.5 pl-8.5 pr-8 text-[15px] sm:text-xs text-[#18191C] dark:text-[#F2F4F8] placeholder-[#828C9D] dark:placeholder-[#818C99] focus:outline-none focus:ring-2 focus:ring-[#0077FF]/12 transition-all"
          />
          {localQuery && (
            <button
              type="button"
              onClick={() => setLocalQuery('')}
              className="absolute right-2 p-1 rounded-md text-[#717B8C] hover:text-[#18191C] dark:text-[#949CA8] dark:hover:text-[#F2F4F8] cursor-pointer"
              title="Очистить поиск"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Unified Scrollable Filter & Folders Bar (underline style, wheel, drag, touch & left/right arrows) */}
        {!showArchiveView ? (
          <div className="relative flex items-center gap-1 min-w-0">
            {canScrollFoldersLeft && (
              <button
                type="button"
                onClick={() => scrollFoldersBy(-160)}
                aria-label="Прокрутить вкладки влево"
                title="Прокрутить влево"
                className="w-7 h-7 mb-1 rounded-lg bg-[#F3F5F8] hover:bg-[#E5E9F0] dark:bg-[#22252A] dark:hover:bg-[#2D323C] text-[#2C3138] dark:text-[#E2E8F0] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            )}

            <div
              ref={foldersScrollRef}
              onScroll={updateFoldersScrollState}
              onMouseDown={handleFoldersMouseDown}
              onClickCapture={e => {
                if (folderDragRef.current.didDrag) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              className={`flex-1 min-w-0 flex items-center gap-4 sm:gap-3.5 overflow-x-auto no-scrollbar touch-pan-x select-none ${
                canScrollFoldersLeft || canScrollFoldersRight
                  ? 'cursor-grab active:cursor-grabbing'
                  : ''
              }`}
            >
              {(
                [
                  { id: 'all', label: 'Все' },
                  { id: 'direct', label: 'Личные' },
                  { id: 'group', label: 'Беседы' },
                  { id: 'channel', label: 'Каналы' },
                  { id: 'clients', label: 'Клиенты' },
                ] as const
              ).map(tab => {
                const isActive = !activeFolderId && filter === tab.id;
                const unread = unreadByTab[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveFolderId(null);
                      setFilter(tab.id);
                    }}
                    className={`relative min-h-[38px] pb-2 pt-1 text-[13px] sm:text-[12.5px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer ${
                      isActive
                        ? 'text-[#0077FF] dark:text-[#4DA3FF]'
                        : 'text-[#717B8C] dark:text-[#8E96A4] hover:text-[#18191C] dark:hover:text-[#F2F4F8]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {unread > 0 && (
                      <span
                        className={`min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-bold leading-[17px] text-center tabular-nums ${
                          isActive
                            ? 'bg-[#0077FF] text-white'
                            : 'bg-[#0077FF]/12 dark:bg-[#0077FF]/25 text-[#0077FF] dark:text-[#60A5FA]'
                        }`}
                      >
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                    {isActive && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[#0077FF] dark:bg-[#4DA3FF]" />
                    )}
                  </button>
                );
              })}

              {chatFolders.length > 0 && (
                <span
                  className="w-px h-3.5 bg-[#E1E3E6] dark:bg-[#2C303A] shrink-0 mb-1"
                  aria-hidden="true"
                />
              )}

              {chatFolders.map(folder => {
                const isFolderActive = activeFolderId === folder.folderId;
                const folderChats = activeUnblockedChats.filter(c => chatMatchesFolder(c, folder));
                const folderUnread = folderChats.reduce(
                  (sum, c) => sum + (unreadCountByChat[c.chatId] || 0),
                  0
                );
                return (
                  <div
                    key={folder.folderId}
                    onContextMenu={e => {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingFolder(folder);
                      setInitialFolderChatId(null);
                      setFolderModalOpen(true);
                    }}
                    className="relative min-h-[38px] inline-flex items-center shrink-0 whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setActiveFolderId(prev =>
                          prev === folder.folderId ? null : folder.folderId
                        )
                      }
                      className={`h-full pb-2 pt-1 text-[13px] sm:text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                        isFolderActive
                          ? 'text-[#0077FF] dark:text-[#4DA3FF]'
                          : 'text-[#717B8C] dark:text-[#8E96A4] hover:text-[#18191C] dark:hover:text-[#F2F4F8]'
                      }`}
                    >
                      <span className="leading-none text-[13px]">{folder.icon || '📁'}</span>
                      <span>{folder.name}</span>
                      {folderUnread > 0 && (
                        <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-[#0077FF] text-white text-[10px] font-bold leading-[17px] text-center tabular-nums">
                          {folderUnread > 99 ? '99+' : folderUnread}
                        </span>
                      )}
                    </button>
                    {isFolderActive && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          setEditingFolder(folder);
                          setInitialFolderChatId(null);
                          setFolderModalOpen(true);
                        }}
                        className="pl-1 pb-2 pt-1 text-[#0077FF] dark:text-[#4DA3FF] hover:opacity-80 cursor-pointer"
                        title="Настроить папку"
                        aria-label={`Настроить папку ${folder.name}`}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                    {isFolderActive && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[#0077FF] dark:bg-[#4DA3FF]" />
                    )}
                  </div>
                );
              })}

              {chatFolders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAllChatFoldersModalOpen(true)}
                  className="min-h-[38px] pb-2 pt-1 text-[12.5px] font-semibold text-[#717B8C] dark:text-[#8E96A4] hover:text-[#0077FF] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  title="Все папки и поиск"
                >
                  <Search className="w-3.5 h-3.5 shrink-0" />
                  <span>Все ({chatFolders.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setEditingFolder(null);
                  setInitialFolderChatId(null);
                  setFolderModalOpen(true);
                }}
                className="min-h-[38px] pb-2 pt-1 text-[12.5px] font-semibold text-[#0077FF] dark:text-[#4DA3FF] hover:opacity-80 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-opacity"
                title="Создать новую папку с чатами"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                <span>Папка</span>
              </button>
            </div>

            {canScrollFoldersRight && (
              <button
                type="button"
                onClick={() => scrollFoldersBy(160)}
                aria-label="Прокрутить вкладки вправо"
                title="Прокрутить вправо"
                className="w-7 h-7 mb-1 rounded-lg bg-[#F3F5F8] hover:bg-[#E5E9F0] dark:bg-[#22252A] dark:hover:bg-[#2D323C] text-[#2C3138] dark:text-[#E2E8F0] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="pb-2.5" />
        )}
      </div>

      {/* Main Scrollable Chat Feed */}
      <div {...pullHandlers} className="flex-1 overflow-y-auto py-1.5">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
          className="px-2"
        />
        {/* Archive Folder Banner */}
        {!showArchiveView && archivedUnblockedChats.length > 0 && !normalizedQuery && (
          <button
            type="button"
            onClick={() => setShowArchiveView(true)}
            className="w-[calc(100%-12px)] sm:w-[calc(100%-16px)] mx-1.5 sm:mx-2 mb-1.5 rounded-2xl px-3 py-2.5 bg-[#F7F9FC] dark:bg-[#1E222A] hover:bg-[#F3F5F8] dark:hover:bg-[#262B34] border border-[#ECEFF4] dark:border-[#262930] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9.5 h-9.5 rounded-full bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                <Archive className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[#18191C] flex items-center gap-1.5">
                  <span>Архив</span>
                  <span className="text-xs text-[#0077FF] tabular-nums">
                    · {archivedUnblockedChats.length}
                  </span>
                </div>
                <p className="text-xs text-[#717B8C] truncate">
                  {archivedUnblockedChats.map(c => c.name).slice(0, 3).join(', ')}
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#717B8C] shrink-0" />
          </button>
        )}

        {filteredChats.length === 0 && visibleClientDialogs.length === 0 && matchedUsers.length === 0 ? (
          <div className="p-5 text-center space-y-3">
            <p className="text-xs text-[#818C99] leading-relaxed">
              {showArchiveView
                ? 'В архиве пока нет чатов.'
                : filter === 'clients'
                ? 'Пока нет диалогов с клиентами или сообществами.'
                : normalizedQuery
                ? `По запросу «${localQuery.trim()}» локальных чатов не найдено.`
                : 'В этой категории пока нет диалогов.'}
            </p>
            <div className="flex flex-col gap-2">
              {showArchiveView ? (
                <button
                  type="button"
                  onClick={() => setShowArchiveView(false)}
                  className="v7-btn text-xs justify-center"
                >
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                  <span>Вернуться к чатам</span>
                </button>
              ) : normalizedQuery ? (
                <button
                  type="button"
                  onClick={() => setShowSearchModal(true)}
                  className="v7-btn text-xs justify-center"
                >
                  <Search className="w-4 h-4 shrink-0" />
                  <span>Искать во всём Mender</span>
                </button>
              ) : filter === 'clients' ? null : (
                <button
                  type="button"
                  onClick={() =>
                    setCreateModalType(filter === 'group' ? 'group' : filter === 'channel' ? 'channel' : 'direct')
                  }
                  className="v7-btn text-xs justify-center"
                >
                  <MessageSquarePlus className="w-4 h-4 shrink-0" />
                  <span>Начать новый диалог</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {pinnedChats.length > 0 && (
              <div className="mb-1">
                <div className="px-3.5 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#818C99]/90">
                  Закреплённые
                </div>
                {pinnedChats.map(renderChatRow)}
              </div>
            )}

            {mergedRegularFeed.length > 0 && (
              <div>
                {pinnedChats.length > 0 && (
                  <div className="px-3.5 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#818C99]/90">
                    Все сообщения
                  </div>
                )}
                {mergedRegularFeed.map((item) =>
                  item.kind === 'chat'
                    ? renderChatRow(item.chat)
                    : renderClientDialogRow(item.dialog)
                )}
              </div>
            )}

            {/* Matched people during inline search */}
            {matchedUsers.length > 0 && (
              <div className="mt-2 pt-2 border-t border-[#E1E3E6]">
                <div className="px-4 pb-1 text-[11px] font-semibold text-[#818C99]">
                  Контакты ({matchedUsers.length})
                </div>
                {matchedUsers.map(person => (
                  <button
                    key={person.uid}
                    type="button"
                    onClick={() => {
                      closeClientDialog();
                      startDirectChatWithUser(person);
                      setLocalQuery('');
                    }}
                    className="w-[calc(100%-16px)] mx-2 my-0.5 rounded-xl px-2.5 py-2 flex items-center justify-between gap-3 hover:bg-[#F5F6F8] text-left cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        src={person.avatarUrl}
                        name={person.displayName}
                        className="w-10 h-10 rounded-full border border-[#E1E3E6]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#19191A] truncate flex items-center gap-1">
                          <span className="truncate">{person.displayName}</span>
                          <MenderPlusBadge user={person} size="xs" />
                        </div>
                        <div className="text-[11px] text-[#818C99] truncate">@{person.username}</div>
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-[#0077FF] shrink-0">
                      Написать
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Chat Action Menu (Three-Dots + Right-Click Popover on Desktop / Bottom Sheet on Mobile, portaled above Header & MobileNav) */}
      {menuState &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const { chat, x, y } = menuState;
            const isSystemChat =
              chat.peerUserId === 'mender_security_bot' ||
              chat.chatId.startsWith('chat_system_security_') ||
              chat.peerUserId === 'mender_channels_bot' ||
              chat.chatId.startsWith('chat_system_channels_');
            const canDeleteForBoth =
              !isSystemChat &&
              (chat.type === 'direct' ||
                (Boolean(profile?.uid) && chat.ownerId === profile?.uid));

            const isDesktopMenu = viewportSize.width >= 640;
            const menuWidth = 280;
            const estimatedHeight = canDeleteForBoth ? 380 : 310;
            const left = Math.max(12, Math.min(x - menuWidth + 24, viewportSize.width - menuWidth - 12));
            const top = Math.max(
              12,
              Math.min(y, viewportSize.height - estimatedHeight - 12)
            );

            const closeMenu = () => {
              if (!busyAction) setMenuState(null);
            };

            return (
              <div
                className={`fixed inset-0 z-[120] ${
                  isDesktopMenu ? 'bg-black/15' : 'bg-black/50 flex items-end justify-center'
                }`}
                onClick={closeMenu}
                onContextMenu={e => {
                  e.preventDefault();
                  closeMenu();
                }}
              >
                <div
                  onClick={e => e.stopPropagation()}
                  style={
                    isDesktopMenu
                      ? {
                          position: 'fixed',
                          left,
                          top,
                          width: menuWidth,
                          maxHeight: 'calc(100dvh - 24px)',
                        }
                      : undefined
                  }
                  className={
                    isDesktopMenu
                      ? 'bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-y-auto text-[#19191A]'
                      : 'w-full max-w-lg bg-white border-t border-x border-[#E1E3E6] rounded-t-3xl shadow-2xl max-h-[82dvh] overflow-y-auto text-[#19191A] pb-[max(1.25rem,env(safe-area-inset-bottom))]'
                  }
                >
              {/* Header */}
              <div className="px-4 py-3 border-b border-[#E1E3E6] flex items-center justify-between gap-2 bg-[#F7F8FA]">
                <span className="text-xs font-bold text-[#19191A] truncate">{chat.name}</span>
                <button
                  type="button"
                  onClick={closeMenu}
                  className="p-1 rounded-lg text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-1.5 space-y-0.5">
                {/* 1. Выключить / Включить звук */}
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={async () => {
                    await toggleMuteChat(chat.chatId);
                    setMenuState(null);
                  }}
                  className="w-full min-h-[44px] sm:min-h-[38px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-3 text-left text-[14px] sm:text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                >
                  {chat.isMuted ? (
                    <Volume2 className="w-4 h-4 text-[#0077FF] shrink-0" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-[#626D7A] shrink-0" />
                  )}
                  <span>{chat.isMuted ? 'Включить звук' : 'Выключить звук'}</span>
                </button>

                {/* 2. В архив / Вернуть из архива */}
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={async () => {
                    const willBeEmptyArchive =
                      showArchiveView && archivedUnblockedChats.length <= 1;
                    await toggleArchiveChat(chat.chatId);
                    setMenuState(null);
                    if (willBeEmptyArchive) setShowArchiveView(false);
                  }}
                  className="w-full min-h-[44px] sm:min-h-[38px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-3 text-left text-[14px] sm:text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                >
                  {chat.isArchived ? (
                    <ArchiveRestore className="w-4 h-4 text-[#0077FF] shrink-0" />
                  ) : (
                    <Archive className="w-4 h-4 text-[#626D7A] shrink-0" />
                  )}
                  <span>{chat.isArchived ? 'Вернуть из архива' : 'В архив'}</span>
                </button>

                {/* 3. Закрепить / Открепить */}
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={async () => {
                    await togglePinChat(chat.chatId);
                    setMenuState(null);
                  }}
                  className="w-full min-h-[44px] sm:min-h-[38px] px-3 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-3 text-left text-[14px] sm:text-xs font-medium text-[#19191A] cursor-pointer transition-colors"
                >
                  {chat.isPinned ? (
                    <PinOff className="w-4 h-4 text-[#626D7A] shrink-0" />
                  ) : (
                    <Pin className="w-4 h-4 text-[#0077FF] shrink-0" />
                  )}
                  <span>{chat.isPinned ? 'Открепить' : 'Закрепить'}</span>
                </button>

                {/* 3.5. Добавить / убрать в папку с чатами */}
                <div className="my-1.5 border-t border-[#E1E3E6]" />
                <div className="px-2 pt-0.5 pb-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#626D7A]">
                  <span className="flex items-center gap-1.5">
                    <Folder className="w-3.5 h-3.5 text-[#0077FF]" />
                    <span>Папки с чатами</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const cid = chat.chatId;
                      setMenuState(null);
                      setEditingFolder(null);
                      setInitialFolderChatId(cid);
                      setFolderModalOpen(true);
                    }}
                    className="text-[11px] font-bold text-[#0077FF] hover:underline cursor-pointer"
                  >
                    + Новая
                  </button>
                </div>
                {chatFolders.length > 0 && (
                  <div className="space-y-0.5 max-h-36 overflow-y-auto px-0.5">
                    {chatFolders.map(folder => {
                      const inFolder = Array.isArray(folder.chatIds) && folder.chatIds.includes(chat.chatId);
                      return (
                        <button
                          key={folder.folderId}
                          type="button"
                          disabled={busyAction}
                          onClick={async () => {
                            await toggleChatInFolder(folder.folderId, chat.chatId);
                          }}
                          className={`w-full min-h-[36px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left text-xs font-medium cursor-pointer transition-colors ${
                            inFolder
                              ? 'bg-[#EBF3FF]/75 text-[#0077FF] font-semibold'
                              : 'hover:bg-[#F5F6F8] text-[#19191A]'
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span>{folder.icon || '📁'}</span>
                            <span className="truncate">{folder.name}</span>
                          </span>
                          {inFolder && <Check className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="my-1.5 border-t border-[#E1E3E6]" />

                {!isSystemChat && chat.type !== 'direct' && (
                  <>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => {
                        setMenuState(null);
                        setLeaveModalChat(chat);
                      }}
                      className="w-full min-h-[44px] sm:min-h-[38px] px-3 py-2 rounded-xl hover:bg-amber-50 flex items-center gap-3 text-left text-[14px] sm:text-xs font-semibold text-amber-700 cursor-pointer transition-colors"
                    >
                      <LogOut className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Покинуть {chat.type === 'channel' ? 'канал' : 'группу'}</span>
                    </button>
                    <div className="my-1.5 border-t border-[#E1E3E6]" />
                  </>
                )}

                {/* 4. Удалить чат: сразу видны «Удалить у себя» и «Удалить у двоих» */}
                <div className="px-2 pt-0.5 pb-1 flex items-center gap-1.5 text-[11px] font-semibold text-rose-500">
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Удалить чат</span>
                </div>

                {menuError && (
                  <div className="mx-1.5 px-2.5 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-500">
                    {menuError}
                  </div>
                )}

                <div className="px-1 pb-1 space-y-1.5">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={async () => {
                      setBusyAction(true);
                      setMenuError('');
                      try {
                        await deleteChatForMe(chat.chatId);
                        setMenuState(null);
                      } catch (err: any) {
                        setMenuError(err?.message || 'Не удалось удалить чат');
                      } finally {
                        setBusyAction(false);
                      }
                    }}
                    className="w-full min-h-[46px] px-3 py-2 rounded-xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] text-left cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <div className="text-[13.5px] sm:text-xs font-bold text-[#19191A]">
                      Удалить у себя
                    </div>
                    <div className="text-[11px] text-[#818C99]">
                      Чат исчезнет только из вашего списка
                    </div>
                  </button>

                  {canDeleteForBoth && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={async () => {
                        setBusyAction(true);
                        setMenuError('');
                        try {
                          await deleteChatForBoth(chat.chatId);
                          setMenuState(null);
                        } catch {
                          setMenuError('Не удалось удалить чат у всех участников');
                        } finally {
                          setBusyAction(false);
                        }
                      }}
                      className="w-full min-h-[46px] px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-left cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <div className="text-[13.5px] sm:text-xs font-bold text-rose-500">
                        {chat.type === 'direct' ? 'Удалить у двоих' : 'Удалить у всех'}
                      </div>
                      <div className="text-[11px] text-rose-500/80">
                        {chat.type === 'direct'
                          ? 'Удалит переписку у вас и у собеседника'
                          : 'Удалит чат и сообщения для всех участников'}
                      </div>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
            );
          })(),
          document.body
        )}

      {/* Modals */}
      {createModalType && (
        <CreateGroupModal
          defaultType={createModalType}
          onClose={() => setCreateModalType(null)}
        />
      )}
      {showSearchModal && <SearchModal onClose={() => setShowSearchModal(false)} />}
      {showWallpaperModal && <WallpaperStudioModal onClose={() => setShowWallpaperModal(false)} />}
      {showQrScannerModal && (
        <QrLinkScannerModal
          mode="invite"
          onClose={() => setShowQrScannerModal(false)}
        />
      )}
      {leaveModalChat && leaveModalChat.type !== 'direct' && (
        <LeaveChatModal
          chatId={leaveModalChat.chatId}
          chatName={leaveModalChat.name}
          chatType={leaveModalChat.type === 'channel' ? 'channel' : 'group'}
          isOwner={Boolean(profile?.uid && leaveModalChat.ownerId === profile.uid)}
          onClose={() => setLeaveModalChat(null)}
        />
      )}
      <ChatFolderModal
        isOpen={folderModalOpen}
        onClose={() => {
          setFolderModalOpen(false);
          setEditingFolder(null);
          setInitialFolderChatId(null);
        }}
        editingFolder={editingFolder}
        initialChatId={initialFolderChatId}
        chats={activeUnblockedChats}
        onSave={async data => {
          if (editingFolder) {
            await updateChatFolder(editingFolder.folderId, data);
          } else {
            const newId = await createChatFolder(data);
            setActiveFolderId(newId);
          }
        }}
        onDelete={async folderId => {
          await deleteChatFolder(folderId);
          if (activeFolderId === folderId) {
            setActiveFolderId(null);
          }
        }}
      />

      <FolderPickerModal
        open={allChatFoldersModalOpen}
        title="Папки чатов"
        folders={chatFolders.map(folder => ({
          id: folder.folderId,
          name: folder.name,
          icon: folder.icon || '📁',
          count: activeUnblockedChats.filter(c => chatMatchesFolder(c, folder)).length,
        }))}
        activeId={activeFolderId || 'all'}
        allOption={{ id: 'all', label: 'Все чаты', count: activeUnblockedChats.length }}
        onSelect={id => {
          if (id === 'all') {
            setActiveFolderId(null);
            setFilter('all');
          } else {
            setActiveFolderId(id);
          }
        }}
        onClose={() => setAllChatFoldersModalOpen(false)}
        onCreateNew={() => {
          setEditingFolder(null);
          setInitialFolderChatId(null);
          setFolderModalOpen(true);
        }}
        createLabel="Новая папка"
      />
    </div>
  );
};

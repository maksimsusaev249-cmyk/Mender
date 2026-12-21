import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Globe,
  Lock,
  Pin,
  PinOff,
  Megaphone,
  MessageSquare,
  Trash2,
  Flag,
  Share2,
  Settings,
  BarChart2,
  ImagePlus,
  Send,
  ShieldCheck,
  Check,
  X,
  Plus,
  Loader2,
  ScrollText,
  Folder,
  FolderPlus,
  UserPlus,
  AlertCircle,
  Link2,
  ExternalLink,
  Mail,
  Inbox,
  Search,
  ChevronRight,
} from 'lucide-react';
import { useCommunities } from '../../context/CommunityContext';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import {
  CommunityClientMessagingPolicy,
  CommunityInvitePolicy,
  CommunityPoll,
  CommunityPost,
  CommunityRole,
} from '../../types';
import { Avatar } from '../common/Avatar';
import { Toggle } from '../common/Toggle';
import { OfflineMediaImage, OfflineMediaVideo } from '../common/OfflineMedia';
import { MediaLightbox } from '../common/MediaLightbox';
import { ClientMediaMessage } from '../chats/ClientMediaMessage';
import { ClientDialogComposer, ClientDialogSendPayload } from '../chats/ClientDialogComposer';
import { StoriesStrip, HighlightsStrip } from '../stories/StoriesAndHighlights';
import { FolderPickerModal } from '../common/FolderPickerModal';

interface CommunityPageProps {
  onBack: () => void;
}

type PageTab = 'feed' | 'announcements' | 'rules' | 'members' | 'client_messages';
type ManageSection = 'team' | 'requests' | 'settings' | 'logs' | 'mod_chat';

const REACTION_EMOJIS = ['👍', '❤️', '🔥', '👏'];

function formatMembersRu(count: number): string {
  const n = Math.abs(count);
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${n} участников`;
  if (mod10 === 1) return `${n} участник`;
  if (mod10 >= 2 && mod10 <= 4) return `${n} участника`;
  return `${n} участников`;
}

const FOLDER_PRESETS = [
  { name: 'Общение с клиентами', description: 'Вопросы клиентов, консультации и обратная связь' },
  { name: 'Поддержка', description: 'Помощь участникам и разбор обращений' },
  { name: 'Вопросы и ответы', description: 'Частые вопросы и инструкции' },
  { name: 'Отзывы', description: 'Впечатления и кейсы участников' },
];

const ROLE_LABELS: Record<CommunityRole, string> = {
  owner: 'Владелец',
  admin: 'Администратор',
  moderator: 'Модератор',
  member: 'Участник',
};

export const CommunityPage: React.FC<CommunityPageProps> = ({ onBack }) => {
  const { firebaseUser, profile, menderPlus } = useAuth();
  const {
    categories,
    selectedCommunity,
    selectedPosts,
    selectedFolders,
    selectedMembers,
    selectedJoinRequests,
    selectedAuditLogs,
    commentsByPostId,
    myRolesByCommunity,
    myPendingRequestsByCommunity,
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
    deleteCommunity,
    reportCommunityContent,
    canManageClientInbox,
    clientThreads,
    myClientThread,
    activeClientThreadId,
    setActiveClientThreadId,
    activeClientMessages,
    openClientDialogInChats,
    sendCommunityClientMessage,
    markCommunityClientThreadRead,
    setCommunityClientThreadStatus,
    updateCommunityModeratorClientAccess,
  } = useCommunities();
  const { chats, setActiveChatId, setActiveTab } = useChat();

  const [tab, setTab] = useState<PageTab>('feed');
  const [showManageModal, setShowManageModal] = useState(false);
  const [manageSection, setManageSection] = useState<ManageSection>('team');
  const [activeFolderId, setActiveFolderId] = useState<'all' | 'unassigned' | string>('all');
  const [postFolderId, setPostFolderId] = useState<string>('');
  const [staffChatMessages, setStaffChatMessages] = useState<Array<{ msgId: string; authorId: string; authorName: string; authorAvatar: string; content: string; createdAt: number }>>([]);
  const [staffChatInput, setStaffChatInput] = useState('');
  const [selectedLinkChatId, setSelectedLinkChatId] = useState<string>('');
  const [linkChatBusy, setLinkChatBusy] = useState(false);

  const [showFolderCreator, setShowFolderCreator] = useState(false);
  const [communityFoldersModalOpen, setCommunityFoldersModalOpen] = useState(false);
  const folderBarRef = React.useRef<HTMLDivElement | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);

  const [postContent, setPostContent] = useState('');
  const [postFile, setPostFile] = useState<File | null>(null);
  const [postLightboxUrl, setPostLightboxUrl] = useState<string | null>(null);
  const [postAsAnnouncement, setPostAsAnnouncement] = useState(false);
  const [showPollBuilder, setShowPollBuilder] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollMultiple, setPollMultiple] = useState(false);
  const [postingBusy, setPostingBusy] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [copiedLink, setCopiedLink] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);

  const [reportTarget, setReportTarget] = useState<{
    type: 'community' | 'community_post';
    id: string;
  } | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportNotice, setReportNotice] = useState<string | null>(null);

  // Moderator / Admin direct assignment state
  const [modUsernameInput, setModUsernameInput] = useState('');
  const [modRoleSelect, setModRoleSelect] = useState<'moderator' | 'admin'>('moderator');
  const [modBusy, setModBusy] = useState(false);
  const [modFeedback, setModFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Settings draft for Manage tab
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editRules, setEditRules] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editVisibility, setEditVisibility] = useState<'public' | 'private'>('public');
  const [editPosting, setEditPosting] = useState<'owner_admins' | 'members' | 'all'>('owner_admins');
  const [editInvitePolicy, setEditInvitePolicy] = useState<CommunityInvitePolicy>('members');
  const [editClientMessagingPolicy, setEditClientMessagingPolicy] =
    useState<CommunityClientMessagingPolicy>('all');
  const [editPreMod, setEditPreMod] = useState(false);
  const [editComments, setEditComments] = useState(true);
  const [editReactions, setEditReactions] = useState(true);
  const [editAvatarFile, setEditAvatarFile] = useState<File | null>(null);
  const [editCoverFile, setEditCoverFile] = useState<File | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [deleteCommunityConfirm, setDeleteCommunityConfirm] = useState(false);

  const [showClientChatModal, setShowClientChatModal] = useState(false);
  const [clientDraft, setClientDraft] = useState('');
  const [staffInboxReply, setStaffInboxReply] = useState('');
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread' | 'closed'>('all');
  const [clientChatBusy, setClientChatBusy] = useState(false);
  const [clientSearchQuery, setClientSearchQuery] = useState('');
  const [clientLightboxState, setClientLightboxState] = useState<{
    urls: string[];
    index: number;
  } | null>(null);
  const [composerExpanded, setComposerExpanded] = useState(false);
  const clientModalEndRef = useRef<HTMLDivElement | null>(null);
  const staffInboxEndRef = useRef<HTMLDivElement | null>(null);

  const uid = firebaseUser?.uid || '';

  useEffect(() => {
    if (showClientChatModal) {
      clientModalEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [showClientChatModal, activeClientMessages.length]);

  useEffect(() => {
    if (tab === 'client_messages' && activeClientThreadId) {
      staffInboxEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [tab, activeClientThreadId, activeClientMessages.length]);

  useEffect(() => {
    if (!selectedCommunity) return;
    setTab('feed');
    setShowManageModal(false);
    setManageSection('team');
    setActiveFolderId('all');
    setPostFolderId('');
    setCommunityFoldersModalOpen(false);
    setShowFolderCreator(false);
    setNewFolderName('');
    setNewFolderDesc('');
    setFolderError(null);
    setLeaveConfirm(false);
    setPostError(null);
    setActionError(null);
    setSettingsSavedMsg(null);
    setSettingsError(null);
    setModFeedback(null);
    setModUsernameInput('');
    setDeleteCommunityConfirm(false);
    setShowClientChatModal(false);
    setClientDraft('');
    setStaffInboxReply('');
    setInboxFilter('all');

    setEditName(selectedCommunity.name);
    setEditDesc(selectedCommunity.description);
    setEditRules(selectedCommunity.rulesText);
    setEditCategory(selectedCommunity.categoryId);
    setEditVisibility(selectedCommunity.visibility);
    setEditPosting(selectedCommunity.postingPolicy);
    setEditInvitePolicy(selectedCommunity.invitePolicy || 'members');
    setEditClientMessagingPolicy(selectedCommunity.clientMessagingPolicy || 'all');
    setEditPreMod(selectedCommunity.preModerationEnabled);
    setEditComments(selectedCommunity.commentsEnabled);
    setEditReactions(selectedCommunity.reactionsEnabled);
    setEditAvatarFile(null);
    setEditCoverFile(null);
  }, [selectedCommunity?.communityId]);

  const folderById = useMemo(() => {
    const map = new Map<string, (typeof selectedFolders)[number]>();
    selectedFolders.forEach((f) => map.set(f.folderId, f));
    return map;
  }, [selectedFolders]);

  useEffect(() => {
    if (activeFolderId !== 'all' && activeFolderId !== 'unassigned' && !folderById.has(activeFolderId)) {
      setActiveFolderId('all');
    }
    if (postFolderId && !folderById.has(postFolderId)) {
      setPostFolderId('');
    }
  }, [activeFolderId, postFolderId, folderById]);

  const myRole: CommunityRole | undefined = selectedCommunity
    ? myRolesByCommunity[selectedCommunity.communityId] ||
      (selectedCommunity.ownerId === uid ? 'owner' : undefined)
    : undefined;
  const isMember = Boolean(myRole);
  const isOwner = Boolean(selectedCommunity && (myRole === 'owner' || selectedCommunity.ownerId === uid));
  const isAdmin = isOwner || myRole === 'admin';
  const isStaff = isAdmin || myRole === 'moderator';
  const isPendingReq = Boolean(
    selectedCommunity && myPendingRequestsByCommunity[selectedCommunity.communityId]
  );

  const canPublish = selectedCommunity
    ? selectedCommunity.postingPolicy === 'all'
      ? isMember || selectedCommunity.visibility === 'public'
      : selectedCommunity.postingPolicy === 'members'
      ? isMember
      : isAdmin
    : false;

  const pendingModerationPosts = useMemo(
    () => selectedPosts.filter((p) => p.moderationStatus === 'pending'),
    [selectedPosts]
  );

  const tabBasePosts = useMemo(() => {
    return selectedPosts.filter((p) => {
      if (tab === 'announcements' && !p.isAnnouncement) return false;
      if (p.moderationStatus === 'approved') return true;
      if (p.moderationStatus === 'pending' && (isStaff || p.authorId === uid)) return true;
      return false;
    });
  }, [selectedPosts, tab, isStaff, uid]);

  const folderPostCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    let unassigned = 0;
    tabBasePosts.forEach((p) => {
      if (p.folderId && folderById.has(p.folderId)) {
        counts[p.folderId] = (counts[p.folderId] || 0) + 1;
      } else {
        unassigned += 1;
      }
    });
    return { counts, unassigned };
  }, [tabBasePosts, folderById]);

  const visibleFeedPosts = useMemo(() => {
    const filtered = tabBasePosts.filter((p) => {
      if (activeFolderId === 'all') return true;
      const hasValidFolder = Boolean(p.folderId && folderById.has(p.folderId));
      if (activeFolderId === 'unassigned') return !hasValidFolder;
      return p.folderId === activeFolderId;
    });
    return [...filtered].sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
  }, [tabBasePosts, activeFolderId, folderById]);

  const pendingJoinRequests = useMemo(
    () => selectedJoinRequests.filter((r) => r.status === 'pending'),
    [selectedJoinRequests]
  );

  const staffMembers = useMemo(
    () =>
      selectedMembers.filter(
        (m) => m.role === 'owner' || m.role === 'admin' || m.role === 'moderator'
      ),
    [selectedMembers]
  );

  const staffInboxUnreadTotal = useMemo(
    () => clientThreads.reduce((sum, t) => sum + (t.unreadByStaffCount || 0), 0),
    [clientThreads]
  );

  const filteredClientThreads = useMemo(() => {
    return clientThreads.filter((t) => {
      if (inboxFilter === 'unread') return (t.unreadByStaffCount || 0) > 0;
      if (inboxFilter === 'closed') return t.status === 'closed';
      return true;
    });
  }, [clientThreads, inboxFilter]);

  const searchedClientThreads = useMemo(() => {
    return filteredClientThreads.filter((t) => {
      if (!clientSearchQuery.trim()) return true;
      const q = clientSearchQuery.trim().toLowerCase();
      return (
        t.clientName.toLowerCase().includes(q) ||
        t.clientUsername.toLowerCase().includes(q) ||
        (t.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [filteredClientThreads, clientSearchQuery]);

  const selectedClientThread = useMemo(
    () => clientThreads.find((t) => t.clientId === activeClientThreadId) || null,
    [clientThreads, activeClientThreadId]
  );

  useEffect(() => {
    if (!selectedCommunity) return;
    if (showClientChatModal && uid && (myClientThread?.unreadByClientCount || 0) > 0) {
      void markCommunityClientThreadRead(selectedCommunity.communityId, uid, 'client');
    }
  }, [showClientChatModal, selectedCommunity?.communityId, uid, myClientThread?.unreadByClientCount]);

  useEffect(() => {
    if (!selectedCommunity || tab !== 'client_messages' || !canManageClientInbox) return;
    if (selectedClientThread && (selectedClientThread.unreadByStaffCount || 0) > 0) {
      void markCommunityClientThreadRead(
        selectedCommunity.communityId,
        selectedClientThread.clientId,
        'staff'
      );
    }
  }, [tab, canManageClientInbox, selectedCommunity?.communityId, selectedClientThread?.clientId, selectedClientThread?.unreadByStaffCount]);

  useEffect(() => {
    if (!showManageModal && !showClientChatModal && tab !== 'client_messages') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showClientChatModal) {
          setShowClientChatModal(false);
        } else if (showManageModal) {
          setShowManageModal(false);
        } else if (tab === 'client_messages') {
          if (activeClientThreadId) {
            setActiveClientThreadId(null);
          } else {
            setTab('feed');
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showManageModal, showClientChatModal, tab, activeClientThreadId, setActiveClientThreadId]);

  if (!selectedCommunity) {
    return (
      <div className="bg-white border border-[#ECEFF4] rounded-2xl p-6 text-center space-y-3">
        <p className="text-sm font-semibold text-[#18191C]">Сообщество не найдено или недоступно</p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 rounded-xl bg-[#0077FF] text-white text-xs font-semibold cursor-pointer"
        >
          Вернуться в каталог
        </button>
      </div>
    );
  }

  const runAction = async (fn: () => Promise<void>, fallbackMessage: string) => {
    setActionError(null);
    try {
      await fn();
    } catch (err: any) {
      setActionError(err?.message || fallbackMessage);
    }
  };

  const handleSelectFolderFilter = (fid: string) => {
    setActiveFolderId(fid);
    if (fid !== 'all' && fid !== 'unassigned') {
      setPostFolderId(fid);
    } else {
      setPostFolderId('');
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (folderBusy) return;
    setFolderError(null);
    if (!newFolderName.trim()) {
      setFolderError('Введите название папки.');
      return;
    }
    setFolderBusy(true);
    try {
      const created = await createCommunityFolder(
        selectedCommunity.communityId,
        newFolderName,
        newFolderDesc
      );
      setNewFolderName('');
      setNewFolderDesc('');
      setShowFolderCreator(false);
      setActiveFolderId(created.folderId);
      setPostFolderId(created.folderId);
    } catch (err: any) {
      setFolderError(err?.message || 'Не удалось создать папку.');
    } finally {
      setFolderBusy(false);
    }
  };

  const handleDeleteFolder = async (folderId: string) => {
    await runAction(async () => {
      await deleteCommunityFolder(selectedCommunity.communityId, folderId);
      if (activeFolderId === folderId) setActiveFolderId('all');
      if (postFolderId === folderId) setPostFolderId('');
    }, 'Не удалось удалить папку.');
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (postingBusy) return;
    setPostError(null);

    let pollPayload: CommunityPoll | undefined;
    if (showPollBuilder) {
      const cleanQ = pollQuestion.trim();
      const validOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
      if (!cleanQ || validOpts.length < 2) {
        setPostError('Для опроса укажите вопрос и минимум 2 варианта ответа.');
        return;
      }
      pollPayload = {
        question: cleanQ,
        allowsMultiple: pollMultiple,
        options: validOpts.map((text, idx) => ({
          id: `opt_${idx}_${Date.now()}`,
          text,
          voterIds: [],
        })),
      };
    }

    setPostingBusy(true);
    try {
      await createCommunityPost(selectedCommunity.communityId, {
        content: postContent,
        mediaFile: postFile,
        isAnnouncement: postAsAnnouncement && isStaff,
        poll: pollPayload,
        folderId: postFolderId || undefined,
      });
      setPostContent('');
      setPostFile(null);
      setPostAsAnnouncement(false);
      setShowPollBuilder(false);
      setPollQuestion('');
      setPollOptions(['', '']);
    } catch (err: any) {
      setPostError(err?.message || 'Не удалось опубликовать запись');
    } finally {
      setPostingBusy(false);
    }
  };

  const handleToggleComments = async (post: CommunityPost) => {
    const next = !expandedComments[post.postId];
    setExpandedComments((prev) => ({ ...prev, [post.postId]: next }));
    if (next && !commentsByPostId[post.postId]) {
      await runAction(
        () => loadPostComments(selectedCommunity.communityId, post.postId),
        'Не удалось загрузить комментарии.'
      );
    }
  };

  const handleAddComment = async (postId: string, e: React.FormEvent) => {
    e.preventDefault();
    const text = (commentDrafts[postId] || '').trim();
    if (!text) return;
    await runAction(async () => {
      await addCommunityComment(selectedCommunity.communityId, postId, text);
      setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
    }, 'Не удалось отправить комментарий.');
  };

  const handleShareInvite = () => {
    const link = `${window.location.origin}/?community=@${selectedCommunity.handle}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(link)
        .then(() => {
          setCopiedLink(true);
          window.setTimeout(() => setCopiedLink(false), 2000);
        })
        .catch(() => {
          setActionError(`Ссылка на сообщество: ${link}`);
        });
    } else {
      setActionError(`Ссылка на сообщество: ${link}`);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    try {
      await reportCommunityContent(reportTarget.type, reportTarget.id, reportReason);
      setReportTarget(null);
      setReportReason('');
      setReportNotice('Жалоба отправлена на проверку.');
      window.setTimeout(() => setReportNotice(null), 3000);
    } catch (err: any) {
      setReportNotice(err?.message || 'Не удалось отправить жалобу');
    }
  };

  const handleAddModerator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modBusy) return;
    setModFeedback(null);
    setModBusy(true);
    try {
      await addCommunityMemberByUsername(
        selectedCommunity.communityId,
        modUsernameInput,
        modRoleSelect
      );
      setModFeedback({
        type: 'ok',
        text: `Пользователь @${modUsernameInput.trim().replace(/^@+/, '')} назначен (${ROLE_LABELS[modRoleSelect]}).`,
      });
      setModUsernameInput('');
    } catch (err: any) {
      setModFeedback({
        type: 'err',
        text: err?.message || 'Не удалось назначить роль пользователю.',
      });
    } finally {
      setModBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (settingsBusy) return;
    setSettingsSavedMsg(null);
    setSettingsError(null);
    if (editName.trim().length < 3) {
      setSettingsError('Название сообщества должно содержать минимум 3 символа.');
      return;
    }
    setSettingsBusy(true);
    try {
      await updateCommunitySettings(selectedCommunity.communityId, {
        name: editName,
        description: editDesc,
        rulesText: editRules,
        categoryId: editCategory,
        visibility: editVisibility,
        postingPolicy: editPosting,
        invitePolicy: editInvitePolicy,
        clientMessagingPolicy: editClientMessagingPolicy,
        preModerationEnabled: editPreMod,
        commentsEnabled: editComments,
        reactionsEnabled: editReactions,
        avatarFile: editAvatarFile,
        coverFile: editCoverFile,
      });
      setEditAvatarFile(null);
      setEditCoverFile(null);
      setSettingsSavedMsg('Настройки сообщества сохранены.');
    } catch (err: any) {
      setSettingsError(err?.message || 'Не удалось сохранить настройки.');
    } finally {
      setSettingsBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Top Bar */}
      <div className="bg-white border border-[#ECEFF4] rounded-2xl px-4 py-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-2 text-xs font-semibold text-[#18191C] hover:text-[#0077FF] cursor-pointer min-h-[36px]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Все сообщества</span>
        </button>

        <div className="flex items-center gap-1.5">
          {(selectedCommunity.invitePolicy === 'members' || isAdmin) && (
            <button
              type="button"
              onClick={handleShareInvite}
              className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-xs font-semibold text-[#18191C] flex items-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-[#0077FF]" />
              <span>{copiedLink ? 'Ссылка скопирована' : 'Поделиться'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              setReportTarget({ type: 'community', id: selectedCommunity.communityId })
            }
            className="w-9 h-9 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#717B8C] hover:text-red-600 flex items-center justify-center cursor-pointer"
            title="Пожаловаться на сообщество"
          >
            <Flag className="w-4 h-4" />
          </button>
        </div>
      </div>

      {reportNotice && (
        <div className="p-3 rounded-xl bg-[#EBF3FF] text-xs font-semibold text-[#0077FF]">
          {reportNotice}
        </div>
      )}

      {actionError && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-600 hover:text-red-800 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Community Cover & Summary */}
      <div className="bg-white border border-[#ECEFF4] rounded-2xl overflow-hidden shadow-xs">
        <div className="h-24 sm:h-32 relative overflow-hidden bg-[#EBF3FF]">
          {selectedCommunity.coverUrl ? (
            <>
              <img
                src={selectedCommunity.coverUrl}
                alt={selectedCommunity.name}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-black/10 to-transparent" />
            </>
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#0077FF]/30 via-[#0077FF]/12 to-transparent" />
          )}
        </div>

        <div className="px-4 sm:px-5 pb-0 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
            <div className="flex items-end gap-3.5 min-w-0">
              <div className="w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-2xl bg-[#0077FF] text-white font-extrabold text-2xl flex items-center justify-center ring-4 ring-[var(--panel)] shadow-md -mt-9 sm:-mt-10 relative z-10 overflow-hidden shrink-0">
                {selectedCommunity.avatarUrl ? (
                  <img
                    src={selectedCommunity.avatarUrl}
                    alt={selectedCommunity.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  selectedCommunity.name.slice(0, 1).toUpperCase()
                )}
              </div>

              <div className="min-w-0 pb-0.5 space-y-0.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h1 className="text-lg sm:text-xl font-extrabold text-[#18191C] truncate tracking-tight">
                    {selectedCommunity.name}
                  </h1>
                  {selectedCommunity.isVerified && (
                    <CheckCircle2
                      className="w-4.5 h-4.5 text-[#0077FF] shrink-0"
                      aria-label="Подтверждённое сообщество Mender"
                    />
                  )}
                </div>
                <div className="text-xs text-[#717B8C] flex items-center gap-1.5 flex-wrap">
                  <span className="font-medium text-[#0077FF]">@{selectedCommunity.handle}</span>
                  <span>·</span>
                  <span>{selectedCommunity.categoryName}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    {selectedCommunity.visibility === 'public' ? (
                      <Globe className="w-3.5 h-3.5" />
                    ) : (
                      <Lock className="w-3.5 h-3.5" />
                    )}
                    {formatMembersRu(selectedCommunity.membersCount)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {uid && !canManageClientInbox && (() => {
                const msgPolicy = selectedCommunity.clientMessagingPolicy || 'all';
                const lockedNoThread = msgPolicy === 'nobody' && !myClientThread;
                return (
                  <button
                    type="button"
                    disabled={lockedNoThread}
                    onClick={() => {
                      if (lockedNoThread) return;
                      setActiveChatId(null);
                      openClientDialogInChats(selectedCommunity.communityId, uid);
                      setActiveTab('chats');
                    }}
                    title={
                      lockedNoThread
                        ? 'Администрация отключила сообщения от пользователей'
                        : msgPolicy === 'subscribers' && !isMember
                        ? 'Писать в это сообщество могут только подписчики'
                        : 'Написать личное сообщение сообществу'
                    }
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                      lockedNoThread
                        ? 'bg-[#F3F5F8] text-[#717B8C] cursor-not-allowed opacity-75'
                        : 'bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] cursor-pointer'
                    }`}
                  >
                    {lockedNoThread ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Mail className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {lockedNoThread
                        ? 'Сообщения отключены'
                        : msgPolicy === 'subscribers' && !isMember
                        ? 'Написать (подписчикам)'
                        : 'Написать сообщение'}
                    </span>
                    {(myClientThread?.unreadByClientCount || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] leading-none font-bold">
                        {myClientThread?.unreadByClientCount}
                      </span>
                    )}
                  </button>
                );
              })()}

              {!isMember ? (
                isPendingReq ? (
                  <span className="px-3.5 py-2 rounded-xl bg-[#F3F5F8] text-xs font-semibold text-[#717B8C]">
                    Заявка на рассмотрении
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () =>
                          selectedCommunity.visibility === 'private'
                            ? requestJoinCommunity(selectedCommunity.communityId)
                            : joinCommunity(selectedCommunity.communityId),
                        'Не удалось вступить в сообщество.'
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
                  >
                    {selectedCommunity.visibility === 'private' ? 'Подать заявку' : 'Вступить'}
                  </button>
                )
              ) : !isOwner ? (
                !leaveConfirm ? (
                  <button
                    type="button"
                    onClick={() => setLeaveConfirm(true)}
                    className="px-3.5 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-xs font-semibold text-[#18191C] cursor-pointer"
                  >
                    Вы: {ROLE_LABELS[myRole || 'member']}
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(async () => {
                          await leaveCommunity(selectedCommunity.communityId);
                          setLeaveConfirm(false);
                        }, 'Не удалось выйти из сообщества.')
                      }
                      className="px-3 py-1.5 rounded-xl bg-red-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Выйти
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeaveConfirm(false)}
                      className="px-2.5 py-1.5 rounded-xl bg-[#F3F5F8] text-xs font-semibold text-[#18191C] cursor-pointer"
                    >
                      Отмена
                    </button>
                  </div>
                )
              ) : (
                <span className="px-3 py-1.5 rounded-xl bg-[#EBF3FF] text-[#0077FF] text-xs font-bold">
                  Вы владелец
                </span>
              )}

              {isStaff && (
                <button
                  type="button"
                  onClick={() => {
                    setManageSection(isAdmin ? 'team' : 'logs');
                    setShowManageModal(true);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors inline-flex items-center gap-1.5 border ${
                    showManageModal
                      ? 'bg-[#0077FF] text-white border-[#0077FF]'
                      : 'bg-[#F7F8FA] text-[#18191C] border-[#ECEFF4] hover:border-[#0077FF]'
                  }`}
                >
                  <Settings className="w-3.5 h-3.5 text-[#0077FF]" />
                  <span>Управление</span>
                  {isAdmin && pendingJoinRequests.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] leading-none font-bold">
                      {pendingJoinRequests.length}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>

          {selectedCommunity.description && (
            <p className="text-xs sm:text-sm text-[#18191C] leading-relaxed">
              {selectedCommunity.description}
            </p>
          )}

          {/* Linked Chat or Channel */}
          {selectedCommunity.linkedChatId ? (
            <div className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-[#EBF3FF] border border-[#0077FF]/25 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#0077FF] text-white flex items-center justify-center shrink-0">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#18191C] truncate">
                    {selectedCommunity.linkedChatType === 'channel' ? 'Официальный канал' : 'Чат сообщества'}: {selectedCommunity.linkedChatTitle || 'Беседа участников'}
                  </div>
                  <div className="text-[11px] text-[#717B8C]">
                    Общайтесь с участниками и авторами в реальном времени
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveChatId(selectedCommunity.linkedChatId!);
                  setActiveTab(selectedCommunity.linkedChatType === 'channel' ? 'channels' : 'chats');
                }}
                className="px-3 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                <span>Открыть {selectedCommunity.linkedChatType === 'channel' ? 'канал' : 'чат'}</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          ) : isAdmin ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#ECEFF4] text-xs">
              <div className="flex items-center gap-2 min-w-0 text-[#717B8C]">
                <Link2 className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                <span className="truncate">Чат или канал ещё не подключён</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setManageSection('settings');
                  setShowManageModal(true);
                }}
                className="px-2.5 py-1 rounded-lg bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-[11px] font-bold cursor-pointer shrink-0 transition-colors"
              >
                Подключить
              </button>
            </div>
          ) : null}

          {/* Integrated Underline Navigation Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar border-t border-[#ECEFF4] pt-1 -mx-4 px-4 sm:-mx-5 sm:px-5">
            {[
              { id: 'feed', label: 'Лента' },
              { id: 'announcements', label: 'Объявления' },
              { id: 'rules', label: 'Правила' },
              { id: 'members', label: `Участники (${selectedCommunity.membersCount})` },
            ].map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id as PageTab)}
                  className={`relative px-3.5 py-2.5 text-xs font-semibold shrink-0 cursor-pointer transition-colors whitespace-nowrap ${
                    active
                      ? 'text-[#0077FF]'
                      : 'text-[#717B8C] hover:text-[#18191C]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-3 right-3 bottom-0 h-0.5 rounded-full bg-[#0077FF]" />
                  )}
                </button>
              );
            })}

            {canManageClientInbox && (
              <button
                type="button"
                onClick={() => setTab('client_messages')}
                className={`relative px-3.5 py-2.5 text-xs font-semibold shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                  tab === 'client_messages'
                    ? 'text-[#0077FF]'
                    : 'text-[#717B8C] hover:text-[#18191C]'
                }`}
              >
                <Inbox className="w-3.5 h-3.5" />
                <span>Сообщения клиентов</span>
                {staffInboxUnreadTotal > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] leading-none font-bold">
                    {staffInboxUnreadTotal}
                  </span>
                )}
                {tab === 'client_messages' && (
                  <span className="absolute left-3 right-3 bottom-0 h-0.5 rounded-full bg-[#0077FF]" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* TAB: FEED or ANNOUNCEMENTS */}
      {(tab === 'feed' || tab === 'announcements') && (
        <div className="space-y-3">
          {/* Единая карточка: Истории и Актуальное сообщества */}
          {tab === 'feed' && (
            <div className="bg-white border border-[#ECEFF4] rounded-2xl p-4 shadow-xs space-y-4">
              <StoriesStrip
                ownerType="community"
                ownerId={selectedCommunity.communityId}
                ownerName={selectedCommunity.name}
                canPublish={Boolean(isOwner)}
                title="Истории сообщества"
                embedded
              />
              <div className="border-t border-[#ECEFF4] pt-3.5">
                <HighlightsStrip
                  ownerType="community"
                  ownerId={selectedCommunity.communityId}
                  ownerName={selectedCommunity.name}
                  canEdit={Boolean(isOwner)}
                />
              </div>
            </div>
          )}

          {/* Community Folders Bar */}
          {(selectedFolders.length > 0 || isStaff) && (
            <div ref={folderBarRef} className="bg-white border border-[#ECEFF4] rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-bold text-[#18191C]">
                  <Folder className="w-4 h-4 text-[#0077FF]" />
                  <span>Папки сообщества ({selectedFolders.length})</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCommunityFoldersModalOpen(true)}
                    className="px-2.5 py-1 rounded-lg bg-[#F0F2F5] hover:bg-[#EDEFEF] text-[#18191C] text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <span>Подробнее</span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#0077FF]" />
                  </button>
                  {isStaff && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowFolderCreator((v) => !v);
                        setFolderError(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>{showFolderCreator ? 'Скрыть' : 'Новая'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => handleSelectFolderFilter('all')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
                    activeFolderId === 'all'
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-[#F3F5F8] text-[#18191C] hover:bg-[#EDEFEF]'
                  }`}
                >
                  Все записи ({tabBasePosts.length})
                </button>

                {selectedFolders.map((folder) => {
                  const active = activeFolderId === folder.folderId;
                  const count = folderPostCounts.counts[folder.folderId] || 0;
                  return (
                    <div
                      key={folder.folderId}
                      className={`inline-flex items-center rounded-xl shrink-0 transition-colors ${
                        active
                          ? 'bg-[#0077FF] text-white'
                          : 'bg-[#F3F5F8] text-[#18191C] hover:bg-[#EDEFEF]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectFolderFilter(folder.folderId)}
                        title={folder.description || folder.name}
                        className="px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Folder className="w-3.5 h-3.5" />
                        <span>{folder.name}</span>
                        <span className={`text-[10px] ${active ? 'text-white/80' : 'text-[#717B8C]'}`}>
                          ({count})
                        </span>
                      </button>
                      {isStaff && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteFolder(folder.folderId)}
                          title={`Удалить папку «${folder.name}»`}
                          className={`pr-2 py-1.5 cursor-pointer ${
                            active ? 'text-white/80 hover:text-white' : 'text-[#717B8C] hover:text-red-600'
                          }`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}

                {folderPostCounts.unassigned > 0 && selectedFolders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleSelectFolderFilter('unassigned')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
                      activeFolderId === 'unassigned'
                        ? 'bg-[#0077FF] text-white'
                        : 'bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
                    }`}
                  >
                    Без папки ({folderPostCounts.unassigned})
                  </button>
                )}
              </div>

              {activeFolderId !== 'all' &&
                activeFolderId !== 'unassigned' &&
                folderById.get(activeFolderId)?.description && (
                  <div className="text-[11px] text-[#717B8C] px-1">
                    {folderById.get(activeFolderId)?.description}
                  </div>
                )}

              {showFolderCreator && isStaff && (
                <form
                  onSubmit={handleCreateFolder}
                  className="p-3 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4] space-y-2.5"
                >
                  <div className="text-[11px] font-semibold text-[#717B8C]">
                    Быстрые шаблоны для клиентов и разделов:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {FOLDER_PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setNewFolderName(preset.name);
                          setNewFolderDesc(preset.description);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white border border-[#ECEFF4] hover:border-[#0077FF] text-[11px] font-semibold text-[#18191C] cursor-pointer"
                      >
                        + {preset.name}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      maxLength={60}
                      placeholder="Название папки (например: Общение с клиентами)"
                      className="v7-input text-xs"
                    />
                    <input
                      type="text"
                      value={newFolderDesc}
                      onChange={(e) => setNewFolderDesc(e.target.value)}
                      maxLength={200}
                      placeholder="Краткое описание (необязательно)"
                      className="v7-input text-xs"
                    />
                  </div>
                  {folderError && (
                    <div className="text-[11px] font-medium text-red-600">{folderError}</div>
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowFolderCreator(false)}
                      className="px-3 py-1.5 rounded-xl bg-white border border-[#ECEFF4] text-xs font-semibold text-[#717B8C] cursor-pointer"
                    >
                      Отмена
                    </button>
                    <button
                      type="submit"
                      disabled={folderBusy || !newFolderName.trim()}
                      className="px-3.5 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer flex items-center gap-1.5"
                    >
                      {folderBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Создать папку</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {tab === 'feed' && canPublish && (() => {
            const isOpen =
              composerExpanded ||
              Boolean(postContent.trim()) ||
              Boolean(postFile) ||
              showPollBuilder ||
              postAsAnnouncement;

            return (
              <form
                onSubmit={handlePublish}
                className="bg-white border border-[#ECEFF4] rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-3"
              >
                {!isOpen ? (
                  <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
                    <button
                      type="button"
                      onClick={() => setComposerExpanded(true)}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer group"
                    >
                      <Avatar
                        src={profile?.avatarUrl}
                        name={profile?.displayName || selectedCommunity.name}
                        className="w-9 h-9 rounded-full shrink-0"
                      />
                      <span className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#F7F8FA] group-hover:bg-[#EDEFEF] border border-[#ECEFF4] text-xs text-[#717B8C] truncate transition-colors">
                        {selectedCommunity.preModerationEnabled && !isStaff
                          ? 'Предложить запись…'
                          : 'Что нового в сообществе?'}
                      </span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <label
                        className="w-9 h-9 rounded-xl bg-[#F7F8FA] hover:bg-[#EBF3FF] border border-[#ECEFF4] text-[#0077FF] flex items-center justify-center cursor-pointer transition-colors"
                        title="Прикрепить фото или видео"
                      >
                        <ImagePlus className="w-4 h-4" />
                        <input
                          type="file"
                          accept="image/*,video/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0] || null;
                            if (f) {
                              setPostFile(f);
                              setComposerExpanded(true);
                            }
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setShowPollBuilder(true);
                          setComposerExpanded(true);
                        }}
                        className="w-9 h-9 rounded-xl bg-[#F7F8FA] hover:bg-[#EBF3FF] border border-[#ECEFF4] text-[#0077FF] flex items-center justify-center cursor-pointer transition-colors"
                        title="Создать опрос"
                      >
                        <BarChart2 className="w-4 h-4" />
                      </button>
                      {isStaff && (
                        <button
                          type="button"
                          onClick={() => {
                            setPostAsAnnouncement(true);
                            setComposerExpanded(true);
                          }}
                          className="w-9 h-9 rounded-xl bg-[#F7F8FA] hover:bg-[#EBF3FF] border border-[#ECEFF4] text-[#0077FF] flex items-center justify-center cursor-pointer transition-colors"
                          title="Опубликовать объявление"
                        >
                          <Megaphone className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start gap-2.5">
                      <Avatar
                        src={profile?.avatarUrl}
                        name={profile?.displayName || selectedCommunity.name}
                        className="w-9 h-9 rounded-full shrink-0"
                      />
                      <textarea
                        autoFocus
                        value={postContent}
                        onChange={(e) => setPostContent(e.target.value)}
                        rows={3}
                        maxLength={4000}
                        placeholder={
                          selectedCommunity.preModerationEnabled && !isStaff
                            ? 'Предложить запись (текст, фото/видео или опрос)…'
                            : 'Написать текст или прикрепить фото, видео, опрос…'
                        }
                        className="v7-input text-xs resize-none flex-1 min-w-0"
                      />
                    </div>

                    {selectedFolders.length > 0 && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-semibold text-[#717B8C] flex items-center gap-1">
                          <Folder className="w-3.5 h-3.5 text-[#0077FF]" />
                          Папка:
                        </span>
                        <select
                          value={postFolderId}
                          onChange={(e) => setPostFolderId(e.target.value)}
                          className="v7-input py-1 px-2.5 text-xs w-auto min-w-[180px]"
                        >
                          <option value="">Без папки (Общая лента)</option>
                          {selectedFolders.map((f) => (
                            <option key={f.folderId} value={f.folderId}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {showPollBuilder && (
                      <div className="p-3 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[#18191C]">Опрос к записи</span>
                          <button
                            type="button"
                            onClick={() => setShowPollBuilder(false)}
                            className="text-xs text-[#717B8C] hover:text-[#18191C] cursor-pointer"
                          >
                            Убрать
                          </button>
                        </div>
                        <input
                          type="text"
                          value={pollQuestion}
                          onChange={(e) => setPollQuestion(e.target.value)}
                          placeholder="Вопрос опроса"
                          className="v7-input text-xs"
                        />
                        {pollOptions.map((opt, idx) => (
                          <input
                            key={idx}
                            type="text"
                            value={opt}
                            onChange={(e) => {
                              const copy = [...pollOptions];
                              copy[idx] = e.target.value;
                              setPollOptions(copy);
                            }}
                            placeholder={`Вариант ${idx + 1}`}
                            className="v7-input text-xs"
                          />
                        ))}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          {pollOptions.length < 6 && (
                            <button
                              type="button"
                              onClick={() => setPollOptions((p) => [...p, ''])}
                              className="text-xs font-semibold text-[#0077FF] cursor-pointer flex items-center gap-1"
                            >
                              <Plus className="w-3.5 h-3.5" /> Добавить вариант
                            </button>
                          )}
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-[#717B8C]">Несколько ответов</span>
                            <Toggle
                              size="sm"
                              checked={pollMultiple}
                              ariaLabel="Несколько ответов в опросе"
                              onChange={setPollMultiple}
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {postFile && (
                      <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-[#F3F5F8] text-xs">
                        <span className="truncate">{postFile.name}</span>
                        <button
                          type="button"
                          onClick={() => setPostFile(null)}
                          className="text-red-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {postError && <div className="text-xs text-red-600 font-medium">{postError}</div>}

                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <label className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#EDEFEF] text-xs font-semibold text-[#18191C] flex items-center gap-1.5 cursor-pointer">
                          <ImagePlus className="w-3.5 h-3.5 text-[#0077FF]" />
                          <span>Медиа</span>
                          <input
                            type="file"
                            accept="image/*,video/*"
                            className="hidden"
                            onChange={(e) => setPostFile(e.target.files?.[0] || null)}
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => setShowPollBuilder((p) => !p)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                            showPollBuilder
                              ? 'bg-[#EBF3FF] text-[#0077FF]'
                              : 'bg-[#F3F5F8] hover:bg-[#EDEFEF] text-[#18191C]'
                          }`}
                        >
                          <BarChart2 className="w-3.5 h-3.5 text-[#0077FF]" />
                          <span>Опрос</span>
                        </button>

                        {isStaff && (
                          <button
                            type="button"
                            onClick={() => setPostAsAnnouncement((p) => !p)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                              postAsAnnouncement
                                ? 'bg-[#EBF3FF] text-[#0077FF]'
                                : 'bg-[#F3F5F8] hover:bg-[#EDEFEF] text-[#18191C]'
                            }`}
                          >
                            <Megaphone className="w-3.5 h-3.5 text-[#0077FF]" />
                            <span>Объявление</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {!postContent.trim() && !postFile && !showPollBuilder && !postAsAnnouncement && (
                          <button
                            type="button"
                            onClick={() => setComposerExpanded(false)}
                            className="px-3 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#EDEFEF] text-xs font-semibold text-[#717B8C] cursor-pointer"
                          >
                            Свернуть
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={postingBusy || (!postContent.trim() && !postFile && !showPollBuilder)}
                          className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          {postingBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>Опубликовать</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </form>
            );
          })()}

          {/* Pre-moderation Queue Banner */}
          {isStaff && pendingModerationPosts.length > 0 && (
            <div className="bg-[#EBF3FF] border border-[#0077FF]/25 rounded-2xl p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#18191C]">
                <ShieldCheck className="w-4 h-4 text-[#0077FF]" />
                <span>На предмодерации: {pendingModerationPosts.length}</span>
              </div>
              <span className="text-[11px] text-[#717B8C]">
                Одобрите или отклоните записи прямо ниже
              </span>
            </div>
          )}

          {visibleFeedPosts.length === 0 ? (
            <div className="bg-white border border-[#ECEFF4] rounded-2xl px-5 py-8 text-center shadow-xs space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                {activeFolderId !== 'all' ? (
                  <Folder className="w-5 h-5" />
                ) : tab === 'announcements' ? (
                  <Megaphone className="w-5 h-5" />
                ) : (
                  <MessageSquare className="w-5 h-5" />
                )}
              </div>
              <div className="text-sm font-bold text-[#18191C]">
                {activeFolderId !== 'all'
                  ? 'В этой папке пока нет записей'
                  : tab === 'announcements'
                  ? 'Важных объявлений пока нет'
                  : 'Записей пока нет'}
              </div>
              <p className="text-xs text-[#717B8C] max-w-xs mx-auto">
                {activeFolderId !== 'all'
                  ? 'Выберите другую папку или опубликуйте новую запись сюда.'
                  : tab === 'announcements'
                  ? 'Здесь будут закрепляться важные новости сообщества.'
                  : 'Поделитесь первой новостью, фото или опросом с участниками.'}
              </p>
              {tab === 'feed' && canPublish && activeFolderId === 'all' && (
                <button
                  type="button"
                  onClick={() => setComposerExpanded(true)}
                  className="mt-1 px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Написать запись</span>
                </button>
              )}
            </div>
          ) : (
            visibleFeedPosts.map((post) => {
              const postComments = commentsByPostId[post.postId] || [];
              const commentsOpen = Boolean(expandedComments[post.postId]);
              const postFolder = post.folderId ? folderById.get(post.folderId) : undefined;
              const totalPollVotes = post.poll
                ? post.poll.options.reduce((sum, o) => sum + (o.voterIds?.length || 0), 0)
                : 0;

              return (
                <div
                  key={post.postId}
                  className={`bg-white border rounded-2xl p-4 space-y-3 ${
                    post.isPinned ? 'border-[#0077FF]/45' : 'border-[#ECEFF4]'
                  }`}
                >
                  {/* Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        src={post.authorAvatar}
                        name={post.authorName}
                        className="w-9 h-9 rounded-full shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-[#18191C] truncate">
                            {post.authorName}
                          </span>
                          {post.isPinned && (
                            <span className="px-2 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-semibold flex items-center gap-1">
                              <Pin className="w-3 h-3" /> Закреплено
                            </span>
                          )}
                          {post.isAnnouncement && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-semibold">
                              Объявление
                            </span>
                          )}
                          {postFolder && (
                            <button
                              type="button"
                              onClick={() => handleSelectFolderFilter(postFolder.folderId)}
                              className="px-2 py-0.5 rounded-md bg-[#F3F5F8] hover:bg-[#EBF3FF] text-[#0077FF] text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Folder className="w-3 h-3" />
                              <span>{postFolder.name}</span>
                            </button>
                          )}
                          {post.moderationStatus === 'pending' && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-semibold">
                              Ожидает модерации
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#717B8C]">@{post.authorUsername}</div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                      {(isStaff || post.authorId === uid) && selectedFolders.length > 0 && (
                        <select
                          aria-label="Переместить в папку"
                          value={postFolder ? postFolder.folderId : ''}
                          onChange={(e) =>
                            void runAction(
                              () =>
                                assignPostFolder(
                                  selectedCommunity.communityId,
                                  post.postId,
                                  e.target.value
                                ),
                              'Не удалось переместить запись в папку.'
                            )
                          }
                          className="v7-input py-1 px-2 text-[11px] w-auto max-w-[140px]"
                        >
                          <option value="">Без папки</option>
                          {selectedFolders.map((f) => (
                            <option key={f.folderId} value={f.folderId}>
                              📁 {f.name}
                            </option>
                          ))}
                        </select>
                      )}

                      {isStaff && post.moderationStatus === 'pending' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(
                                () =>
                                  moderateCommunityPost(
                                    selectedCommunity.communityId,
                                    post.postId,
                                    'approved'
                                  ),
                                'Не удалось одобрить запись.'
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Одобрить
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(
                                () =>
                                  moderateCommunityPost(
                                    selectedCommunity.communityId,
                                    post.postId,
                                    'rejected'
                                  ),
                                'Не удалось отклонить запись.'
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Отклонить
                          </button>
                        </>
                      )}

                      {isStaff && post.moderationStatus === 'approved' && (
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(
                              () =>
                                togglePinCommunityPost(
                                  selectedCommunity.communityId,
                                  post.postId,
                                  !post.isPinned
                                ),
                              'Не удалось изменить закрепление.'
                            )
                          }
                          className="w-8 h-8 rounded-lg hover:bg-[#F3F5F8] text-[#717B8C] flex items-center justify-center cursor-pointer"
                          title={post.isPinned ? 'Открепить' : 'Закрепить'}
                        >
                          {post.isPinned ? (
                            <PinOff className="w-3.5 h-3.5 text-[#0077FF]" />
                          ) : (
                            <Pin className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}

                      {(isStaff || post.authorId === uid) && (
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(
                              () => deleteCommunityPost(selectedCommunity.communityId, post.postId),
                              'Не удалось удалить запись.'
                            )
                          }
                          className="w-8 h-8 rounded-lg hover:bg-[#F3F5F8] text-[#717B8C] hover:text-red-600 flex items-center justify-center cursor-pointer"
                          title="Удалить запись"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setReportTarget({ type: 'community_post', id: post.postId })
                        }
                        className="w-8 h-8 rounded-lg hover:bg-[#F3F5F8] text-[#717B8C] hover:text-red-600 flex items-center justify-center cursor-pointer"
                        title="Пожаловаться на запись"
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Content */}
                  {post.content && (
                    <p className="text-xs sm:text-sm text-[#18191C] whitespace-pre-wrap leading-relaxed">
                      {post.content}
                    </p>
                  )}

                  {post.mediaUrl && post.mediaType === 'image' && (
                    <button
                      type="button"
                      onClick={() => setPostLightboxUrl(post.mediaUrl || null)}
                      className="w-full rounded-xl overflow-hidden bg-[#F5F6F8] border border-[#ECEFF4] cursor-zoom-in block"
                      title="Открыть фото полностью"
                    >
                      <OfflineMediaImage
                        src={post.mediaUrl}
                        alt="Фото"
                        loading="lazy"
                        className="w-full max-h-[480px] object-contain mx-auto"
                      />
                    </button>
                  )}
                  {post.mediaUrl && post.mediaType === 'video' && (
                    <OfflineMediaVideo
                      src={post.mediaUrl}
                      className="w-full max-h-96 rounded-xl border border-[#ECEFF4] bg-black"
                    />
                  )}

                  {/* Poll */}
                  {post.poll && (
                    <div className="p-3 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4] space-y-2">
                      <div className="text-xs font-bold text-[#18191C]">{post.poll.question}</div>
                      <div className="space-y-1.5">
                        {post.poll.options.map((opt) => {
                          const count = opt.voterIds?.length || 0;
                          const pct =
                            totalPollVotes > 0 ? Math.round((count / totalPollVotes) * 100) : 0;
                          const voted = opt.voterIds?.includes(uid);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                void runAction(
                                  () =>
                                    voteCommunityPoll(
                                      selectedCommunity.communityId,
                                      post.postId,
                                      opt.id
                                    ),
                                  'Не удалось проголосовать в опросе.'
                                )
                              }
                              className={`w-full relative overflow-hidden rounded-xl border px-3 py-2 text-left text-xs cursor-pointer transition-colors ${
                                voted
                                  ? 'border-[#0077FF] bg-[#EBF3FF]/60 font-semibold'
                                  : 'border-[#ECEFF4] bg-white hover:bg-[#F3F5F8]'
                              }`}
                            >
                              <div
                                className="absolute inset-y-0 left-0 bg-[#0077FF]/12 pointer-events-none"
                                style={{ width: `${pct}%` }}
                              />
                              <div className="relative flex items-center justify-between gap-2">
                                <span className="truncate">{opt.text}</span>
                                <span className="tabular-nums text-[11px] text-[#717B8C] shrink-0">
                                  {pct}% ({count})
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-[11px] text-[#717B8C]">
                        Всего голосов: {totalPollVotes}
                      </div>
                    </div>
                  )}

                  {/* Reactions & Comments Bar */}
                  {post.moderationStatus === 'approved' && (
                    <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                      {selectedCommunity.reactionsEnabled ? (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {REACTION_EMOJIS.map((emoji) => {
                            const users = post.reactions?.[emoji] || [];
                            const active = users.includes(uid);
                            return (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() =>
                                  void runAction(
                                    () =>
                                      reactToCommunityPost(
                                        selectedCommunity.communityId,
                                        post.postId,
                                        emoji
                                      ),
                                    'Не удалось поставить реакцию.'
                                  )
                                }
                                className={`px-2.5 py-1 rounded-xl text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-[#EBF3FF] text-[#0077FF] border border-[#0077FF]/35'
                                    : 'bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#18191C]'
                                }`}
                              >
                                <span>{emoji}</span>
                                {users.length > 0 && (
                                  <span className="tabular-nums text-[11px]">{users.length}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div />
                      )}

                      {selectedCommunity.commentsEnabled && (
                        <button
                          type="button"
                          onClick={() => void handleToggleComments(post)}
                          className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-xs font-semibold text-[#18191C] flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-[#0077FF]" />
                          <span>Комментарии ({post.commentsCount || 0})</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Comments Drawer */}
                  {commentsOpen && selectedCommunity.commentsEnabled && (
                    <div className="pt-2.5 border-t border-[#ECEFF4] space-y-2.5">
                      {postComments.length === 0 ? (
                        <p className="text-[11px] text-[#717B8C]">Пока нет комментариев.</p>
                      ) : (
                        <div className="space-y-2">
                          {postComments.map((c) => (
                            <div
                              key={c.commentId}
                              className="p-2.5 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4] text-xs flex items-start justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-[#18191C]">
                                  {c.authorName}{' '}
                                  <span className="font-normal text-[#717B8C]">
                                    @{c.authorUsername}
                                  </span>
                                </div>
                                <p className="text-[#18191C] mt-0.5 break-words">{c.content}</p>
                              </div>
                              {(c.authorId === uid || isStaff) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void runAction(
                                      () =>
                                        deleteCommunityComment(
                                          selectedCommunity.communityId,
                                          post.postId,
                                          c.commentId
                                        ),
                                      'Не удалось удалить комментарий.'
                                    )
                                  }
                                  className="text-[#717B8C] hover:text-red-600 cursor-pointer shrink-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      <form
                        onSubmit={(e) => void handleAddComment(post.postId, e)}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={commentDrafts[post.postId] || ''}
                          onChange={(e) =>
                            setCommentDrafts((prev) => ({ ...prev, [post.postId]: e.target.value }))
                          }
                          placeholder="Написать комментарий…"
                          className="v7-input text-xs"
                        />
                        <button
                          type="submit"
                          className="w-9 h-9 rounded-xl bg-[#0077FF] text-white flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB: RULES */}
      {tab === 'rules' && (
        <div className="bg-white border border-[#ECEFF4] rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
          <h2 className="text-sm font-bold text-[#18191C]">Правила сообщества</h2>
          <p className="whitespace-pre-wrap leading-relaxed text-[#18191C]">
            {selectedCommunity.rulesText || 'Правила не заданы владельцем сообщества.'}
          </p>
          <div className="pt-3 border-t border-[#ECEFF4] grid grid-cols-1 sm:grid-cols-2 gap-2 text-[#717B8C]">
            <div>
              Публикация записей:{' '}
              <b className="text-[#18191C]">
                {selectedCommunity.postingPolicy === 'owner_admins'
                  ? 'Только администраторы'
                  : selectedCommunity.postingPolicy === 'members'
                  ? 'Участники'
                  : 'Все пользователи'}
              </b>
            </div>
            <div>
              Предмодерация:{' '}
              <b className="text-[#18191C]">
                {selectedCommunity.preModerationEnabled ? 'Включена' : 'Выключена'}
              </b>
            </div>
          </div>
        </div>
      )}

      {/* TAB: MEMBERS */}
      {tab === 'members' && (
        <div className="bg-white border border-[#ECEFF4] rounded-2xl p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-[#18191C]">
            Участники ({selectedMembers.length})
          </h2>
          <div className="divide-y divide-[#ECEFF4]">
            {selectedMembers.map((member) => (
              <div
                key={member.userId}
                className="py-2.5 flex items-center justify-between gap-2 flex-wrap"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar
                    src={member.avatarUrl}
                    name={member.displayName}
                    className="w-9 h-9 rounded-full shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#18191C] truncate">
                      {member.displayName}
                    </div>
                    <div className="text-[11px] text-[#717B8C]">
                      @{member.username} · {ROLE_LABELS[member.role] || member.role}
                    </div>
                  </div>
                </div>

                {isAdmin && member.role !== 'owner' && member.userId !== uid && (
                  <div className="flex items-center gap-1.5">
                    <select
                      value={member.role}
                      onChange={(e) =>
                        void runAction(
                          () =>
                            updateCommunityMemberRole(
                              selectedCommunity.communityId,
                              member.userId,
                              e.target.value as 'admin' | 'moderator' | 'member'
                            ),
                          'Не удалось изменить роль участника.'
                        )
                      }
                      className="v7-input py-1 px-2 text-[11px] w-32"
                    >
                      <option value="member">Участник</option>
                      <option value="moderator">Модератор</option>
                      <option value="admin">Админ</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          () => removeCommunityMember(selectedCommunity.communityId, member.userId),
                          'Не удалось исключить участника.'
                        )
                      }
                      className="px-2.5 py-1.5 rounded-xl bg-red-50 text-red-600 text-[11px] font-semibold cursor-pointer"
                    >
                      Исключить
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Client messages now open directly in full-screen Chats section */}

      {/* MODAL WINDOW: MANAGE (Owner / Admin / Moderator) */}
      {showManageModal && isStaff && typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowManageModal(false);
            }}
          >
          <div className="w-full max-w-2xl bg-[#F7F9FC] border border-[#ECEFF4] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88vh]">
            {/* Window Header */}
            <div className="bg-white border-b border-[#ECEFF4] px-4 py-3 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-[#18191C] truncate">
                    Управление сообществом
                  </h2>
                  <p className="text-[11px] text-[#717B8C] truncate">
                    @{selectedCommunity.handle} · {selectedCommunity.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowManageModal(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C] flex items-center justify-center cursor-pointer transition-colors shrink-0"
                aria-label="Закрыть окно управления"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Internal Window Section Tabs */}
            <div className="bg-white border-b border-[#ECEFF4] px-4 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => setManageSection('team')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
                      manageSection === 'team'
                        ? 'bg-[#0077FF] text-white'
                        : 'bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
                    }`}
                  >
                    Команда ({staffMembers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setManageSection('requests')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                      manageSection === 'requests'
                        ? 'bg-[#0077FF] text-white'
                        : 'bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
                    }`}
                  >
                    <span>Заявки</span>
                    {pendingJoinRequests.length > 0 && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none font-bold ${
                          manageSection === 'requests'
                            ? 'bg-white text-[#0077FF]'
                            : 'bg-[#0077FF] text-white'
                        }`}
                      >
                        {pendingJoinRequests.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setManageSection('settings')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
                      manageSection === 'settings'
                        ? 'bg-[#0077FF] text-white'
                        : 'bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
                    }`}
                  >
                    Настройки
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setManageSection('logs')}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
                  manageSection === 'logs' || !isAdmin
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
                }`}
              >
                Журнал ({selectedAuditLogs.length})
              </button>
            </div>

            {/* Scrollable Window Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              {/* Team & Moderators Management (Admin / Owner only) */}
              {isAdmin && manageSection === 'team' && (
                <div className="bg-white border border-[#ECEFF4] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-[#0077FF]" />
                    <h3 className="text-sm font-bold text-[#18191C]">Команда и модераторы</h3>
                  </div>
                  <p className="text-[11px] text-[#717B8C]">
                    Назначьте модератора или администратора по @username (можно добавить даже если пользователь ещё не вступил в сообщество).
                  </p>

                  <form onSubmit={handleAddModerator} className="flex items-center gap-2 flex-wrap">
                    <input
                      type="text"
                      value={modUsernameInput}
                      onChange={(e) => setModUsernameInput(e.target.value)}
                      placeholder="@username пользователя"
                      className="v7-input text-xs flex-1 min-w-[160px]"
                    />
                    <select
                      value={modRoleSelect}
                      onChange={(e) => setModRoleSelect(e.target.value as 'moderator' | 'admin')}
                      className="v7-input text-xs w-40"
                    >
                      <option value="moderator">Модератор</option>
                      <option value="admin">Администратор</option>
                    </select>
                    <button
                      type="submit"
                      disabled={modBusy || !modUsernameInput.trim()}
                      className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {modBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Назначить</span>
                    </button>
                  </form>

                  {modFeedback && (
                    <div
                      className={`text-xs font-semibold ${
                        modFeedback.type === 'ok' ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {modFeedback.text}
                    </div>
                  )}

                  <div className="divide-y divide-[#ECEFF4] pt-1">
                    {staffMembers.map((m) => (
                      <div
                        key={m.userId}
                        className="py-2 flex items-center justify-between gap-2 flex-wrap"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar
                            src={m.avatarUrl}
                            name={m.displayName}
                            className="w-8 h-8 rounded-full shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[#18191C] truncate">
                              {m.displayName}
                            </div>
                            <div className="text-[11px] text-[#717B8C]">
                              @{m.username} · {ROLE_LABELS[m.role]}
                            </div>
                          </div>
                        </div>

                        {m.role !== 'owner' && m.userId !== uid && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {m.role === 'moderator' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(
                                    () =>
                                      updateCommunityModeratorClientAccess(
                                        selectedCommunity.communityId,
                                        m.userId,
                                        !m.canReplyClients
                                      ),
                                    'Не удалось обновить доступ модератора к сообщениям клиентов.'
                                  )
                                }
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                                  m.canReplyClients
                                    ? 'bg-[#EBF3FF] text-[#0077FF] border border-[#0077FF]/30'
                                    : 'bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
                                }`}
                                title="Разрешить модератору читать и отвечать в «Сообщениях клиентов»"
                              >
                                {m.canReplyClients ? 'Клиенты: доступ ✓' : 'Клиенты: нет доступа'}
                              </button>
                            )}
                            <select
                              value={m.role}
                              onChange={(e) =>
                                void runAction(
                                  () =>
                                    updateCommunityMemberRole(
                                      selectedCommunity.communityId,
                                      m.userId,
                                      e.target.value as 'admin' | 'moderator' | 'member'
                                    ),
                                  'Не удалось обновить роль.'
                                )
                              }
                              className="v7-input py-1 px-2 text-[11px] w-32"
                            >
                              <option value="moderator">Модератор</option>
                              <option value="admin">Администратор</option>
                              <option value="member">Снять (Участник)</option>
                            </select>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Pending Join Requests (Admin / Owner only, per firestore.rules) */}
              {isAdmin && manageSection === 'requests' && (
                <div className="bg-white border border-[#ECEFF4] rounded-2xl p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-[#18191C]">Заявки на вступление</h3>
                  {pendingJoinRequests.length === 0 ? (
                    <p className="text-xs text-[#717B8C]">Новых заявок нет.</p>
                  ) : (
                    <div className="space-y-2">
                      {pendingJoinRequests.map((req) => (
                        <div
                          key={req.userId}
                          className="p-3 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4] flex items-center justify-between gap-2 flex-wrap"
                        >
                          <div>
                            <div className="text-xs font-bold text-[#18191C]">
                              {req.displayName} (@{req.username})
                            </div>
                            {req.message && (
                              <div className="text-[11px] text-[#717B8C] mt-0.5">{req.message}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(
                                  () =>
                                    reviewJoinRequest(
                                      selectedCommunity.communityId,
                                      req.userId,
                                      'approved'
                                    ),
                                  'Не удалось принять заявку.'
                                )
                              }
                              className="px-3 py-1.5 rounded-xl bg-[#0077FF] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" /> Принять
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(
                                  () =>
                                    reviewJoinRequest(
                                      selectedCommunity.communityId,
                                      req.userId,
                                      'rejected'
                                    ),
                                  'Не удалось отклонить заявку.'
                                )
                              }
                              className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] text-[#18191C] text-xs font-semibold cursor-pointer"
                            >
                              Отклонить
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Community Settings (Admin/Owner only) */}
              {isAdmin && manageSection === 'settings' && (
                <form
                  onSubmit={handleSaveSettings}
                  className="bg-white border border-[#ECEFF4] rounded-2xl p-4 space-y-3"
                >
                  <div className="flex items-center gap-2">
                    <Settings className="w-4 h-4 text-[#0077FF]" />
                    <h3 className="text-sm font-bold text-[#18191C]">Настройки сообщества</h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#717B8C] mb-1">
                        Название
                      </label>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        minLength={3}
                        maxLength={80}
                        className="v7-input text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#717B8C] mb-1">
                        Категория
                      </label>
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        className="v7-input text-xs"
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="px-3 py-2 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4] hover:border-[#0077FF] text-xs font-semibold text-[#18191C] flex items-center justify-between gap-2 cursor-pointer">
                      <span className="truncate">
                        {editAvatarFile ? `Аватар: ${editAvatarFile.name}` : 'Обновить аватар'}
                      </span>
                      <ImagePlus className="w-4 h-4 text-[#0077FF] shrink-0" />
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => setEditAvatarFile(e.target.files?.[0] || null)}
                      />
                    </label>
                    <label className="px-3 py-2 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4] hover:border-[#0077FF] text-xs font-semibold text-[#18191C] flex items-center justify-between gap-2 cursor-pointer">
                      <span className="truncate">
                        {editCoverFile ? `Обложка: ${editCoverFile.name}` : 'Обновить обложку'}
                      </span>
                      <ImagePlus className="w-4 h-4 text-[#0077FF] shrink-0" />
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => setEditCoverFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#717B8C] mb-1">
                      Описание
                    </label>
                    <textarea
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      rows={2}
                      maxLength={600}
                      className="v7-input text-xs resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#717B8C] mb-1">
                      Правила
                    </label>
                    <textarea
                      value={editRules}
                      onChange={(e) => setEditRules(e.target.value)}
                      rows={3}
                      maxLength={4000}
                      className="v7-input text-xs resize-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#717B8C] mb-1">
                        Видимость
                      </label>
                      <select
                        value={editVisibility}
                        onChange={(e) => setEditVisibility(e.target.value as 'public' | 'private')}
                        className="v7-input text-xs"
                      >
                        <option value="public">Публичное</option>
                        <option value="private">Закрытое</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#717B8C] mb-1">
                        Кто может публиковать
                      </label>
                      <select
                        value={editPosting}
                        onChange={(e) =>
                          setEditPosting(e.target.value as 'owner_admins' | 'members' | 'all')
                        }
                        className="v7-input text-xs"
                      >
                        <option value="owner_admins">Только владелец/админы</option>
                        <option value="members">Участники</option>
                        <option value="all">Все пользователи</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#717B8C] mb-1">
                        Приглашения и ссылка
                      </label>
                      <select
                        value={editInvitePolicy}
                        onChange={(e) => setEditInvitePolicy(e.target.value as CommunityInvitePolicy)}
                        className="v7-input text-xs"
                      >
                        <option value="members">Все участники</option>
                        <option value="owner_admins">Только владелец/админы</option>
                      </select>
                    </div>
                  </div>

                  {/* Кто может писать в сообщество (Все / Подписчики / Никто) */}
                  <div className="space-y-1.5 p-3 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#18191C]">
                        Кто может писать в сообщество
                      </span>
                      <span className="text-[11px] text-[#717B8C]">
                        Личные обращения в диалог сообщества
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'all', label: 'Все' },
                          { id: 'subscribers', label: 'Подписчики' },
                          { id: 'nobody', label: 'Никто' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setEditClientMessagingPolicy(opt.id)}
                          className={`py-2 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                            editClientMessagingPolicy === opt.id
                              ? 'bg-[#0077FF] border-[#0077FF] text-white shadow-2xs'
                              : 'bg-white border-[#ECEFF4] text-[#18191C] hover:bg-[#F3F5F8]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Linked Group Chat or Channel */}
                  <div className="space-y-3 p-3.5 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Link2 className="w-4 h-4 text-[#0077FF]" />
                        <span className="text-xs font-bold text-[#18191C]">
                          Подключение группы или канала
                        </span>
                      </div>
                      {selectedCommunity.linkedChatId && (
                        <span className="px-2 py-0.5 rounded-md bg-[#E8F5E9] text-[#2E7D32] text-[10px] font-bold">
                          Подключён
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#717B8C] leading-relaxed">
                      Вы можете привязать к сообществу любой ваш групповой чат или канал. Участники смогут сразу переходить в беседу из сообщества.
                    </p>

                    {selectedCommunity.linkedChatId ? (
                      <div className="p-2.5 rounded-xl bg-white border border-[#ECEFF4] flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0">
                          <MessageSquare className="w-4 h-4 text-[#0077FF] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[#18191C] truncate">
                              {selectedCommunity.linkedChatType === 'channel' ? 'Канал' : 'Групповой чат'}: {selectedCommunity.linkedChatTitle || selectedCommunity.linkedChatId}
                            </div>
                            <div className="text-[10px] text-[#717B8C]">
                              ID: {selectedCommunity.linkedChatId}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveChatId(selectedCommunity.linkedChatId!);
                              setActiveTab(selectedCommunity.linkedChatType === 'channel' ? 'channels' : 'chats');
                              setShowManageModal(false);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <span>Открыть</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={linkChatBusy}
                            onClick={async () => {
                              setLinkChatBusy(true);
                              try {
                                await unlinkChatFromCommunity(selectedCommunity.communityId);
                              } finally {
                                setLinkChatBusy(false);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 text-[11px] font-semibold cursor-pointer"
                          >
                            Отвязать
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Выбор из существующих групп/каналов */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-[#717B8C]">
                        {selectedCommunity.linkedChatId ? 'Сменить подключённую группу или канал:' : 'Выберите группу или канал для подключения:'}
                      </label>
                      <div className="flex items-center gap-2 flex-wrap">
                        <select
                          value={selectedLinkChatId}
                          onChange={(e) => setSelectedLinkChatId(e.target.value)}
                          className="v7-input text-xs flex-1 min-w-[200px]"
                        >
                          <option value="">-- Выберите из ваших групп или каналов --</option>
                          {chats
                            .filter((c) => c.type === 'group' || c.type === 'channel')
                            .map((c) => (
                              <option key={c.chatId} value={c.chatId}>
                                {c.type === 'channel' ? '📢 Канал' : '👥 Группа'}: {c.name}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!selectedLinkChatId || linkChatBusy}
                          onClick={async () => {
                            const chatToLink = chats.find((c) => c.chatId === selectedLinkChatId);
                            if (!chatToLink) return;
                            setLinkChatBusy(true);
                            try {
                              await linkChatToCommunity(
                                selectedCommunity.communityId,
                                chatToLink.chatId,
                                chatToLink.type === 'channel' ? 'channel' : 'group',
                                chatToLink.name
                              );
                              setSelectedLinkChatId('');
                            } finally {
                              setLinkChatBusy(false);
                            }
                          }}
                          className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          {linkChatBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Link2 className="w-3.5 h-3.5" />
                          )}
                          <span>Привязать к сообществу</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 p-3 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">Предмодерация постов</span>
                      <Toggle
                        size="sm"
                        checked={editPreMod}
                        ariaLabel="Предмодерация постов"
                        onChange={setEditPreMod}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">Комментарии включены</span>
                      <Toggle
                        size="sm"
                        checked={editComments}
                        ariaLabel="Комментарии включены"
                        onChange={setEditComments}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">Реакции включены</span>
                      <Toggle
                        size="sm"
                        checked={editReactions}
                        ariaLabel="Реакции включены"
                        onChange={setEditReactions}
                      />
                    </div>
                  </div>

                  {settingsError && (
                    <div className="text-xs font-semibold text-red-600">{settingsError}</div>
                  )}
                  {settingsSavedMsg && (
                    <div className="text-xs font-semibold text-emerald-600">{settingsSavedMsg}</div>
                  )}

                  <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                    <button
                      type="submit"
                      disabled={settingsBusy}
                      className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer flex items-center gap-1.5"
                    >
                      {settingsBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Сохранить изменения</span>
                    </button>

                    {isOwner && (
                      !deleteCommunityConfirm ? (
                        <button
                          type="button"
                          onClick={() => setDeleteCommunityConfirm(true)}
                          className="px-3 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-semibold cursor-pointer"
                        >
                          Удалить сообщество
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(async () => {
                                await deleteCommunity(selectedCommunity.communityId);
                                setShowManageModal(false);
                                onBack();
                              }, 'Не удалось удалить сообщество.')
                            }
                            className="px-3 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold cursor-pointer"
                          >
                            Подтвердить удаление
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteCommunityConfirm(false)}
                            className="px-3 py-2 rounded-xl bg-[#F3F5F8] text-[#18191C] text-xs font-semibold cursor-pointer"
                          >
                            Отмена
                          </button>
                        </div>
                      )
                    )}
                  </div>
                </form>
              )}

              {/* Audit Logs */}
              {(manageSection === 'logs' || !isAdmin) && (
                <div className="bg-white border border-[#ECEFF4] rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <ScrollText className="w-4 h-4 text-[#0077FF]" />
                    <h3 className="text-sm font-bold text-[#18191C]">Журнал модерации</h3>
                  </div>
                  {selectedAuditLogs.length === 0 ? (
                    <p className="text-xs text-[#717B8C]">Записей в журнале пока нет.</p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      {selectedAuditLogs.map((log) => (
                        <div
                          key={log.logId}
                          className="p-2.5 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-[#18191C]">{log.actorName}:</span>{' '}
                            <span className="text-[#717B8C]">{log.details}</span>
                          </div>
                          <span className="text-[10px] font-mono text-[#717B8C] shrink-0">
                            {log.action}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Client Messaging Drawer / Modal */}
      {showClientChatModal && uid && typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowClientChatModal(false);
            }}
          >
          <div className="w-full max-w-lg bg-white border border-[#ECEFF4] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-4 py-3 border-b border-[#ECEFF4] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar
                  src={selectedCommunity.avatarUrl}
                  name={selectedCommunity.name}
                  className="w-9 h-9 rounded-xl shrink-0"
                />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#18191C] truncate">
                    Сообщения: {selectedCommunity.name}
                  </h3>
                  <p className="text-[11px] text-[#717B8C] truncate">
                    Личное обращение к администрации и модераторам сообщества
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowClientChatModal(false)}
                className="w-8 h-8 rounded-xl hover:bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C] flex items-center justify-center cursor-pointer"
                aria-label="Закрыть диалог"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2 bg-[#F7F9FC] min-h-[240px] max-h-[420px]">
              {activeClientMessages.length === 0 ? (
                <div className="text-center text-xs text-[#717B8C] py-10">
                  Напишите вопрос или прикрепите фото/видео (до 10 шт.), файлы, стикеры или GIF — всё попадёт в очередь сообщества.
                </div>
              ) : (
                activeClientMessages.map((msg) => {
                  const isMine = msg.senderRole === 'client';
                  const isStickerOnly = msg.type === 'sticker';
                  return (
                    <div
                      key={msg.messageId}
                      className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[82%] rounded-2xl text-xs ${
                          isStickerOnly
                            ? 'px-1.5 py-1 bg-transparent'
                            : isMine
                            ? 'px-3 py-2 shadow-xs bg-[#0077FF] text-white'
                            : 'px-3 py-2 shadow-xs bg-white border border-[#ECEFF4] text-[#18191C]'
                        }`}
                      >
                        {!isMine && !isStickerOnly && (
                          <div className="text-[10px] font-semibold text-[#0077FF] mb-0.5">
                            {msg.senderName} · {selectedCommunity.name}
                          </div>
                        )}
                        <ClientMediaMessage
                          message={msg}
                          isMine={isMine}
                          onOpenLightbox={(urls, index) => setClientLightboxState({ urls, index })}
                        />
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={clientModalEndRef} />
            </div>

            {(() => {
              const modalPolicy = selectedCommunity.clientMessagingPolicy || 'all';
              const blockedInModal =
                modalPolicy === 'nobody' || (modalPolicy === 'subscribers' && !isMember);
              return (
                <ClientDialogComposer
                  draft={clientDraft}
                  onChangeDraft={setClientDraft}
                  placeholder="Написать сообщение сообществу…"
                  sending={clientChatBusy}
                  disabled={blockedInModal}
                  disabledBanner={
                    blockedInModal ? (
                      <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-[#626D7A]">
                        <div className="flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-[#717B8C] shrink-0" />
                          <span>
                            {modalPolicy === 'nobody'
                              ? 'Сообщения отключены администрацией.'
                              : 'Писать могут только подписчики сообщества.'}
                          </span>
                        </div>
                        {modalPolicy === 'subscribers' && (
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(
                                () =>
                                  selectedCommunity.visibility === 'private'
                                    ? requestJoinCommunity(selectedCommunity.communityId)
                                    : joinCommunity(selectedCommunity.communityId),
                                'Не удалось вступить в сообщество.'
                              )
                            }
                            className="px-3 py-1.5 rounded-xl bg-[#0077FF] text-white text-xs font-semibold cursor-pointer"
                          >
                            Подписаться
                          </button>
                        )}
                      </div>
                    ) : undefined
                  }
                  onSend={async (payload: ClientDialogSendPayload) => {
                    if (clientChatBusy) return;
                    setClientChatBusy(true);
                    try {
                      await runAction(async () => {
                        await sendCommunityClientMessage(
                          selectedCommunity.communityId,
                          uid,
                          payload,
                          false
                        );
                      }, 'Не удалось отправить сообщение сообществу.');
                    } finally {
                      setClientChatBusy(false);
                    }
                  }}
                  onError={(msg) => setActionError(msg)}
                />
              );
            })()}
          </div>
        </div>,
        document.body
      )}

      {/* TAB / MODAL: MOBILE & TABLET OPTIMIZED CLIENT MESSAGES INBOX */}
      {tab === 'client_messages' && canManageClientInbox && typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-black/75 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4 select-none"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setActiveClientThreadId(null);
                setTab('feed');
              }
            }}
          >
            <div className="w-full h-full sm:h-[92dvh] sm:max-w-5xl bg-white sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col border border-[#ECEFF4]">
              {/* Modal Header */}
              <div className="bg-white border-b border-[#ECEFF4] px-3.5 sm:px-5 py-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] flex items-center justify-between gap-2.5 shrink-0 z-20 shadow-2xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  {activeClientThreadId ? (
                    <button
                      type="button"
                      onClick={() => setActiveClientThreadId(null)}
                      className="sm:hidden min-h-[40px] px-3 rounded-xl bg-[#F3F5F8] active:bg-[#E2E8F0] text-[#0077FF] font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors shadow-xs border border-[#ECEFF4]"
                      title="Назад к очереди обращений"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Очередь</span>
                    </button>
                  ) : null}
                  <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                    <Inbox className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-base font-bold text-[#18191C] truncate">
                      {activeClientThreadId && selectedClientThread
                        ? `Диалог с ${selectedClientThread.clientName}`
                        : `Сообщения клиентов — ${selectedCommunity.name}`}
                    </h2>
                    <p className="text-[11px] text-[#717B8C] truncate">
                      {activeClientThreadId && selectedClientThread
                        ? `@${selectedClientThread.clientUsername}`
                        : 'Все обращения клиентов и диалоги от имени сообщества'}
                    </p>
                  </div>
                </div>

                {/* Big, Clear Close Cross Button (X) */}
                <button
                  type="button"
                  onClick={() => {
                    setActiveClientThreadId(null);
                    setTab('feed');
                  }}
                  className="min-h-[40px] min-w-[40px] px-2.5 rounded-2xl bg-[#F3F5F8] hover:bg-[#E9EDF3] active:bg-[#E1E6ED] text-[#18191C] hover:text-red-600 flex items-center justify-center gap-1.5 cursor-pointer transition-all shrink-0 border border-[#ECEFF4] shadow-xs"
                  title="Закрыть окно сообщений (Esc)"
                  aria-label="Закрыть окно сообщений"
                >
                  <X className="w-5 h-5" />
                  <span className="hidden sm:inline text-xs font-semibold">Закрыть</span>
                </button>
              </div>

              {/* Content Grid (Mobile responsive: full screen list or full screen chat) */}
              <div className="flex-1 min-h-0 overflow-hidden flex flex-col sm:flex-row bg-[#F7F9FC]">
                {/* Queue List (hidden on mobile if chat open) */}
                <div
                  className={`w-full sm:w-[320px] md:w-[380px] bg-white border-r border-[#ECEFF4] flex-col shrink-0 ${
                    activeClientThreadId ? 'hidden sm:flex' : 'flex flex-1 sm:flex-initial'
                  }`}
                >
                  <div className="p-3 border-b border-[#ECEFF4] space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-bold text-[#18191C]">
                      <span>Очередь обращений ({clientThreads.length})</span>
                      {staffInboxUnreadTotal > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px]">
                          {staffInboxUnreadTotal} новых
                        </span>
                      )}
                    </div>

                    {/* Search Bar */}
                    <div className="relative flex items-center">
                      <Search className="w-3.5 h-3.5 text-[#717B8C] absolute left-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={clientSearchQuery}
                        onChange={(e) => setClientSearchQuery(e.target.value)}
                        placeholder="Поиск по имени, @username или тексту…"
                        className="w-full bg-[#F3F5F8] focus:bg-white border border-transparent focus:border-[#0077FF]/40 rounded-xl py-1.5 pl-8 pr-7 text-xs text-[#18191C] placeholder-[#818C99] focus:outline-none"
                      />
                      {clientSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setClientSearchQuery('')}
                          className="absolute right-2 text-[#717B8C] hover:text-[#18191C] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {[
                        { id: 'all', label: 'Все' },
                        { id: 'unread', label: 'Непрочитанные' },
                        { id: 'closed', label: 'Закрытые' },
                      ].map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setInboxFilter(f.id as any)}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold cursor-pointer transition-colors ${
                            inboxFilter === f.id
                              ? 'bg-[#0077FF] text-white'
                              : 'bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto divide-y divide-[#ECEFF4]">
                    {searchedClientThreads.length === 0 ? (
                      <div className="p-8 text-center text-xs text-[#717B8C]">
                        {clientSearchQuery
                          ? `По запросу «${clientSearchQuery}» обращений не найдено.`
                          : inboxFilter === 'unread'
                          ? 'Нет непрочитанных обращений.'
                          : inboxFilter === 'closed'
                          ? 'Закрытых обращений пока нет.'
                          : 'Сообщений от клиентов пока нет.'}
                      </div>
                    ) : (
                      searchedClientThreads.map((t) => {
                        const isSelected = activeClientThreadId === t.clientId;
                        return (
                          <button
                            key={t.clientId}
                            type="button"
                            onClick={() => setActiveClientThreadId(t.clientId)}
                            className={`w-full text-left p-3.5 flex items-start gap-3 cursor-pointer transition-colors ${
                              isSelected ? 'bg-[#EBF3FF]' : 'hover:bg-[#F7F9FC]'
                            }`}
                          >
                            <Avatar
                              src={t.clientAvatar}
                              name={t.clientName}
                              className="w-10 h-10 rounded-full shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-xs font-bold text-[#18191C] truncate">
                                  {t.clientName}
                                </span>
                                {(t.unreadByStaffCount || 0) > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] font-bold">
                                    {t.unreadByStaffCount}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#717B8C] truncate mt-0.5">
                                @{t.clientUsername}
                                {t.status === 'closed' && ' · Закрыто'}
                              </div>
                              <div className="text-xs text-[#18191C]/80 truncate mt-1">
                                {t.lastMessageSenderId !== t.clientId && t.lastStaffResponderName
                                  ? `${t.lastStaffResponderName}: `
                                  : ''}
                                {t.lastMessageText || 'Диалог открыт'}
                              </div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Chat Conversation View (hidden on mobile if no thread selected) */}
                <div
                  className={`flex-1 flex flex-col bg-[#F7F9FC] min-w-0 ${
                    !activeClientThreadId ? 'hidden sm:flex' : 'flex flex-1'
                  }`}
                >
                  {activeClientThreadId && selectedClientThread ? (
                    <>
                      <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-2.5 min-w-0">
                        {activeClientMessages.length === 0 ? (
                          <div className="h-full flex items-center justify-center text-xs text-[#717B8C]">
                            Нет сообщений в этом диалоге.
                          </div>
                        ) : (
                          activeClientMessages.map((msg) => {
                            const isStaffMsg = msg.senderRole === 'staff';
                            const isStickerOnly = msg.type === 'sticker';
                            return (
                              <div
                                key={msg.messageId}
                                className={`flex ${isStaffMsg ? 'justify-end' : 'justify-start'}`}
                              >
                                <div
                                  className={`max-w-[85%] sm:max-w-[70%] rounded-2xl text-xs ${
                                    isStickerOnly
                                      ? 'px-1.5 py-1 bg-transparent'
                                      : isStaffMsg
                                      ? 'px-3.5 py-2 shadow-2xs bg-[#0077FF] text-white'
                                      : 'px-3.5 py-2 shadow-2xs bg-white border border-[#ECEFF4] text-[#18191C]'
                                  }`}
                                >
                                  {!isStickerOnly && (
                                    <div
                                      className={`text-[10px] font-semibold mb-0.5 ${
                                        isStaffMsg ? 'text-white/80' : 'text-[#0077FF]'
                                      }`}
                                    >
                                      {msg.senderName} ({isStaffMsg ? 'Представитель' : 'Клиент'})
                                    </div>
                                  )}
                                  <ClientMediaMessage
                                    message={msg}
                                    isMine={isStaffMsg}
                                    onOpenLightbox={(urls, index) =>
                                      setClientLightboxState({ urls, index })
                                    }
                                  />
                                </div>
                              </div>
                            );
                          })
                        )}
                        <div ref={staffInboxEndRef} />
                      </div>

                      <ClientDialogComposer
                        draft={staffInboxReply}
                        onChangeDraft={setStaffInboxReply}
                        placeholder={`Ответить от имени «${selectedCommunity.name}»…`}
                        sending={clientChatBusy}
                        onSend={async (payload: ClientDialogSendPayload) => {
                          if (clientChatBusy) return;
                          setClientChatBusy(true);
                          try {
                            await sendCommunityClientMessage(
                              selectedCommunity.communityId,
                              selectedClientThread.clientId,
                              payload,
                              true
                            );
                          } catch (err: any) {
                            const m = err?.message || 'Не удалось отправить сообщение.';
                            setActionError(m);
                            throw new Error(m);
                          } finally {
                            setClientChatBusy(false);
                          }
                        }}
                        onError={(msg) => setActionError(msg)}
                      />
                    </>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
                      <div className="w-12 h-12 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center">
                        <Mail className="w-6 h-6" />
                      </div>
                      <h3 className="text-sm font-bold text-[#18191C]">
                        Выберите обращение
                      </h3>
                      <p className="text-xs text-[#717B8C] max-w-xs leading-relaxed">
                        Нажмите на обращение в списке слева, чтобы прочитать переписку и ответить клиенту прямо здесь.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Report Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReport}
            className="bg-white border border-[#ECEFF4] rounded-2xl p-5 w-full max-w-md space-y-3 text-[#18191C] shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Пожаловаться</h3>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="text-[#717B8C] hover:text-[#18191C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              rows={3}
              required
              minLength={3}
              placeholder="Опишите причину жалобы (спам, фейк-сообщество, нарушение правил)…"
              className="v7-input text-xs resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-[#F3F5F8] text-xs font-semibold cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold cursor-pointer"
              >
                Отправить жалобу
              </button>
            </div>
          </form>
        </div>
      )}

      {postLightboxUrl && (
        <MediaLightbox
          items={[{ url: postLightboxUrl, alt: 'Фото публикации' }]}
          currentIndex={0}
          onClose={() => setPostLightboxUrl(null)}
        />
      )}

      {clientLightboxState && (
        <MediaLightbox
          items={clientLightboxState.urls.map((url) => ({ url }))}
          currentIndex={clientLightboxState.index}
          onChangeIndex={(nextIdx) =>
            setClientLightboxState((prev) => (prev ? { ...prev, index: nextIdx } : null))
          }
          onClose={() => setClientLightboxState(null)}
        />
      )}

      <FolderPickerModal
        open={communityFoldersModalOpen}
        title="Папки сообщества"
        folders={selectedFolders.map(folder => ({
          id: folder.folderId,
          name: folder.name,
          description: folder.description,
          count: folderPostCounts.counts[folder.folderId] || 0,
        }))}
        activeId={activeFolderId}
        allOption={{ id: 'all', label: 'Все записи', count: tabBasePosts.length }}
        extraOption={
          folderPostCounts.unassigned > 0
            ? { id: 'unassigned', label: 'Без папки', count: folderPostCounts.unassigned }
            : undefined
        }
        onSelect={id => handleSelectFolderFilter(id)}
        onClose={() => setCommunityFoldersModalOpen(false)}
        onCreateNew={
          isStaff
            ? () => {
                setTab('feed');
                setShowFolderCreator(true);
                window.setTimeout(() => {
                  folderBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 60);
              }
            : undefined
        }
        createLabel="Новая папка"
        onDelete={isStaff ? id => void handleDeleteFolder(id) : undefined}
      />
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import {
  X,
  MessageSquare,
  Phone,
  UserPlus,
  UserCheck,
  Clock,
  Check,
  Ban,
  Heart,
  Send,
  Folder,
  Pencil,
  Trash2,
  Lock,
  ArrowLeft,
  Users,
  Search,
  ChevronRight,
  Shield,
} from 'lucide-react';
import { Post, PostComment, Chat, UserConnection, FriendsPrivacyLevel } from '../../types';
import { PostMediaViewer } from '../feed/PostMediaViewer';
import { Avatar } from '../common/Avatar';
import { MenderPlusBadge } from '../common/MenderPlusBadge';
import { HighlightsStrip } from '../stories/StoriesAndHighlights';
import { ProfileFoldersModal } from '../common/ProfileFoldersModal';
import { canViewContentByPrivacy } from '../../utils/contentPrivacy';

export const UserProfileModal: React.FC = () => {
  const {
    viewedUserProfile,
    viewedUserFolders,
    closeUserProfile,
    posts,
    postLikesByMe,
    postComments,
    commentLikesByMe,
    commentLikesCount,
    toggleLikePost,
    loadCommentsForPost,
    addCommentToPost,
    editComment,
    deleteComment,
    toggleLikeComment,
    startDirectChatWithUser,
    setActiveChatId,
    setActiveTab,
    startCall,
    chats,
    usersDirectory,
    openUserProfile,
  } = useChat();

  const {
    profile,
    isSubscribed,
    isUserBlocked,
    blockUser,
    unblockUser,
    getFriendStatus,
    subscribeBackAndBefriend,
    cancelFriendRequest,
    removeFriend,
    fetchUserConnections,
    menderPlus,
  } = useAuth();

  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [foldersPickerOpen, setFoldersPickerOpen] = useState(false);
  const [openCommentsPostIds, setOpenCommentsPostIds] = useState<Record<string, boolean>>({});
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');
  const [photoLightbox, setPhotoLightbox] = useState<{ url: string; title: string } | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const [connectionsModalTab, setConnectionsModalTab] = useState<'friends' | 'followers' | null>(null);
  const [connectionsReloadTick, setConnectionsReloadTick] = useState(0);
  const [connectionsState, setConnectionsState] = useState<{
    friends: UserConnection[];
    followers: UserConnection[];
    hiddenByPrivacy: boolean;
    privacy: FriendsPrivacyLevel;
    loading: boolean;
  }>({
    friends: [],
    followers: [],
    hiddenByPrivacy: false,
    privacy: 'everyone',
    loading: false,
  });

  const viewedUid = viewedUserProfile?.uid;
  const viewedPrivacyFriends = viewedUserProfile?.privacyFriends;
  const currentFriendStatusForEffect = viewedUid ? getFriendStatus(viewedUid) : 'none';
  const currentSubscribedForEffect = viewedUid ? isSubscribed(viewedUid) : false;

  useEffect(() => {
    setSelectedFolderId('all');
    setFoldersPickerOpen(false);
    setConnectionsModalTab(null);
    setEditingCommentId(null);
    setEditingCommentText('');
    setCallError(null);
  }, [viewedUid]);

  useEffect(() => {
    if (!viewedUserProfile) return;
    let cancelled = false;
    setConnectionsState(prev => ({ ...prev, loading: true }));
    void fetchUserConnections(viewedUserProfile).then(res => {
      if (cancelled) return;
      setConnectionsState({
        friends: res.friends,
        followers: res.followers,
        hiddenByPrivacy: res.hiddenByPrivacy,
        privacy: res.privacy,
        loading: false,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [
    viewedUid,
    viewedPrivacyFriends,
    currentFriendStatusForEffect,
    currentSubscribedForEffect,
    connectionsReloadTick,
    fetchUserConnections,
    viewedUserProfile,
  ]);

  useEffect(() => {
    if (!viewedUserProfile) return;
    if (
      selectedFolderId !== 'all' &&
      !viewedUserFolders.some(f => f.folderId === selectedFolderId)
    ) {
      setSelectedFolderId('all');
    }
  }, [viewedUserProfile, selectedFolderId, viewedUserFolders]);

  if (!viewedUserProfile) return null;

  const isMe = profile?.uid === viewedUserProfile.uid;
  const subscribed = isSubscribed(viewedUserProfile.uid);
  const blocked = isUserBlocked(viewedUserProfile.uid);
  const friendStatus = getFriendStatus(viewedUserProfile.uid);
  const isPrivateRestricted =
    Boolean(viewedUserProfile.isPrivateAccount) && !isMe && friendStatus !== 'friends';

  const viewerIsFriend = friendStatus === 'friends';
  const viewerIsFollower =
    viewerIsFriend ||
    subscribed ||
    friendStatus === 'outgoing_pending' ||
    friendStatus === 'declined';

  const canViewHighlights = canViewContentByPrivacy(viewedUserProfile.privacyHighlights, {
    isOwner: isMe,
    isFriend: viewerIsFriend,
    isFollower: viewerIsFollower,
  });

  const canViewFolders = canViewContentByPrivacy(viewedUserProfile.privacyFolders, {
    isOwner: isMe,
    isFriend: viewerIsFriend,
    isFollower: viewerIsFollower,
  });

  const userPosts = isPrivateRestricted
    ? []
    : posts.filter(p => p.authorId === viewedUserProfile.uid);

  const activeFolder = canViewFolders
    ? viewedUserFolders.find(f => f.folderId === selectedFolderId)
    : undefined;
  const displayedPosts =
    !canViewFolders || selectedFolderId === 'all' || !activeFolder
      ? userPosts
      : userPosts.filter(p => activeFolder.postIds?.includes(p.postId));

  const toggleCommentsSection = (post: Post) => {
    const next = !openCommentsPostIds[post.postId];
    setOpenCommentsPostIds(prev => ({ ...prev, [post.postId]: next }));
    if (next && !postComments[post.postId]) {
      loadCommentsForPost(post.postId, post.visibility);
    }
  };

  const handleMessageUser = async () => {
    const chatId = await startDirectChatWithUser(viewedUserProfile);
    setActiveChatId(chatId);
    setActiveTab('chats');
    closeUserProfile();
  };

  const handleCallUser = async (type: 'audio' | 'video') => {
    setCallError(null);
    try {
      const chatId = await startDirectChatWithUser(viewedUserProfile);
      const foundChat = chats.find(c => c.chatId === chatId);
      const targetChat: Chat = foundChat || {
        chatId,
        type: 'direct',
        visibility: 'private',
        name: viewedUserProfile.displayName,
        description: '',
        avatarUrl: viewedUserProfile.avatarUrl,
        ownerId: profile?.uid || '',
        peerUserId: viewedUserProfile.uid,
        membersCount: 2,
        lastMessageText: '',
        lastMessageType: 'text',
        lastMessageSenderId: profile?.uid || '',
      };
      await startCall(type, targetChat);
      setActiveChatId(chatId);
      setActiveTab('chats');
      closeUserProfile();
    } catch (err: any) {
      setCallError(err?.message || 'Не удалось начать звонок.');
    }
  };

  const handleAddComment = async (post: Post, e: React.FormEvent) => {
    e.preventDefault();
    const text = commentInputs[post.postId];
    if (!text || !text.trim()) return;
    setCommentInputs(prev => ({ ...prev, [post.postId]: '' }));
    await addCommentToPost(post, text);
  };

  const handleSaveCommentEdit = async (post: Post, comment: PostComment) => {
    if (!editingCommentText.trim()) return;
    await editComment(post, comment, editingCommentText.trim());
    setEditingCommentId(null);
    setEditingCommentText('');
  };

  const formatTime = (ts?: any) => {
    if (!ts) return '';
    try {
      const date = ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
      return date.toLocaleString('ru-RU', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  return (
    <div className="fixed inset-0 bg-[#EDEEF0] z-50 flex flex-col select-none overflow-hidden text-[#19191A]">
      {/* Top Header Bar with centered container */}
      <div className="bg-white border-b border-[#E1E3E6] px-4 py-3 shrink-0">
        <div className="max-w-[680px] mx-auto flex items-center justify-between">
          <button
            type="button"
            onClick={closeUserProfile}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] text-xs font-semibold text-[#19191A] cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4 text-[#0077FF]" />
            <span>Назад</span>
          </button>

          <span className="text-sm font-bold text-[#19191A] truncate px-2">
            Страница @{viewedUserProfile.username}
          </span>

          <button
            type="button"
            onClick={closeUserProfile}
            className="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-[#F0F2F5] text-[#818C99] hover:text-[#19191A] cursor-pointer transition-colors"
            title="Закрыть"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Profile Body — Centered max-w-[680px] like in user's Settings page */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-5">
        <div className="max-w-[680px] mx-auto space-y-4 pb-8">
          {callError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2">
              <span>{callError}</span>
              <button
                type="button"
                onClick={() => setCallError(null)}
                className="text-red-500 hover:text-red-700 cursor-pointer shrink-0"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {/* User Card */}
          <div className="bg-white border border-[#E1E3E6] rounded-2xl overflow-hidden shadow-xs">
            {viewedUserProfile.bannerUrl ? (
              <div
                onClick={() =>
                  setPhotoLightbox({
                    url: viewedUserProfile.bannerUrl!,
                    title: `Баннер профиля · ${viewedUserProfile.displayName}`,
                  })
                }
                className="relative h-32 sm:h-40 w-full bg-[#DCE5F2] cursor-zoom-in group overflow-hidden"
                title="Нажмите, чтобы открыть баннер полностью"
              >
                <img
                  src={viewedUserProfile.bannerUrl}
                  alt={`Баннер ${viewedUserProfile.displayName}`}
                  className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
            ) : null}

            <div className="p-5 space-y-4">
              <div className="flex flex-col sm:flex-row items-center sm:items-start justify-between gap-5">
                {/* Left: Avatar + Details */}
                <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 min-w-0 flex-1">
                  <div
                    className={`relative shrink-0 ${
                      viewedUserProfile.bannerUrl ? '-mt-12 sm:-mt-12' : ''
                    } ${viewedUserProfile.avatarUrl ? 'cursor-zoom-in' : ''}`}
                    onClick={() => {
                      if (viewedUserProfile.avatarUrl) {
                        setPhotoLightbox({
                          url: viewedUserProfile.avatarUrl,
                          title: `${viewedUserProfile.displayName} (@${viewedUserProfile.username})`,
                        });
                      }
                    }}
                    title={
                      viewedUserProfile.avatarUrl ? 'Нажмите, чтобы открыть фото полностью' : undefined
                    }
                  >
                    <Avatar
                      src={viewedUserProfile.avatarUrl}
                      name={viewedUserProfile.displayName}
                      className={`w-20 h-20 rounded-full text-xl ${
                        viewedUserProfile.bannerUrl
                          ? 'ring-4 ring-white border border-[#E1E3E6]'
                          : 'border border-[#E1E3E6]'
                      }`}
                    />
                    {viewedUserProfile.privacyLastSeen !== 'nobody' &&
                      viewedUserProfile.status === 'online' && (
                        <span className="absolute bottom-1 right-1 w-3.5 h-3.5 rounded-full bg-[#4BB34B] ring-2 ring-white" />
                      )}
                  </div>

                <div className="text-center sm:text-left min-w-0 flex-1">
                  <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
                    <h1 className="text-lg font-bold text-[#19191A] truncate inline-flex items-center gap-1.5">
                      <span className="truncate">{viewedUserProfile.displayName}</span>
                      <MenderPlusBadge user={viewedUserProfile} size="sm" />
                    </h1>
                    {viewedUserProfile.isPrivateAccount && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-semibold shrink-0">
                        <Lock className="w-3 h-3" />
                        <span>Личный аккаунт</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#818C99] mt-0.5">
                    @{viewedUserProfile.username} ·{' '}
                    {viewedUserProfile.privacyLastSeen === 'nobody'
                      ? 'статус скрыт'
                      : viewedUserProfile.status === 'online'
                      ? 'в сети'
                      : 'был(а) недавно'}
                  </p>
                  {viewedUserProfile.bio && (
                    <p className="text-xs text-[#19191A] mt-1.5 leading-relaxed break-words">
                      {viewedUserProfile.bio}
                    </p>
                  )}

                  {/* Counters */}
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 mt-3 pt-2.5 border-t border-[#F2F3F5] text-xs text-[#818C99]">
                    {connectionsState.hiddenByPrivacy && !isMe ? (
                      <button
                        type="button"
                        onClick={() => setConnectionsModalTab('friends')}
                        className="inline-flex items-center gap-1 text-[#717B8C] hover:text-[#0077FF] cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5 text-[#0077FF]" />
                        <span>Друзья и подписчики скрыты</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setConnectionsModalTab('friends')}
                          className="hover:text-[#0077FF] cursor-pointer transition-colors"
                        >
                          <strong className="text-[#19191A] font-bold">
                            {connectionsState.friends.length}
                          </strong>{' '}
                          друзей
                        </button>
                        <button
                          type="button"
                          onClick={() => setConnectionsModalTab('followers')}
                          className="hover:text-[#0077FF] cursor-pointer transition-colors"
                        >
                          <strong className="text-[#19191A] font-bold">
                            {connectionsState.followers.length}
                          </strong>{' '}
                          подписчиков
                        </button>
                      </>
                    )}
                    {isPrivateRestricted ? (
                      <span className="inline-flex items-center gap-1 text-[#717B8C]">
                        <Lock className="w-3.5 h-3.5 text-[#0077FF]" />
                        Записи и папки доступны только друзьям
                      </span>
                    ) : (
                      <>
                        <span>
                          <strong className="text-[#19191A] font-bold">{userPosts.length}</strong> записей
                        </span>
                        <span>
                          <strong className="text-[#19191A] font-bold">{viewedUserFolders.length}</strong> папок
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Actions Column (neat vertical stack like in SettingsView) */}
              {!isMe && (
                <div className="flex flex-col gap-1.5 shrink-0 w-full sm:w-44 justify-center">
                  <button
                    type="button"
                    onClick={handleMessageUser}
                    className="w-full py-2 px-3 rounded-[8px] bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span>Написать</span>
                  </button>

                  {/* Unified Relationship Action (single button based on mode) */}
                  <button
                    type="button"
                    onClick={async () => {
                      if (friendStatus === 'friends') {
                        await removeFriend(viewedUserProfile.uid);
                      } else if (friendStatus === 'incoming_pending' || friendStatus === 'declined') {
                        await subscribeBackAndBefriend(viewedUserProfile);
                      } else if (friendStatus === 'outgoing_pending') {
                        await cancelFriendRequest(viewedUserProfile.uid);
                      } else {
                        await subscribeBackAndBefriend(viewedUserProfile);
                      }
                      setConnectionsReloadTick(t => t + 1);
                    }}
                    className={`w-full py-2 px-3 rounded-[8px] border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      friendStatus === 'friends'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-red-50 hover:border-red-200 hover:text-red-600'
                        : friendStatus === 'incoming_pending' || friendStatus === 'declined'
                        ? 'bg-[#E5EBF1] border-[#B8D9FF] text-[#0077FF] hover:bg-[#DCEBFF]'
                        : 'bg-[#EDEFEF] hover:bg-[#E2E5E8] border-[#E1E3E6] text-[#2C3138]'
                    }`}
                  >
                    {friendStatus === 'friends' ? (
                      <>
                        <UserCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>В друзьях</span>
                      </>
                    ) : friendStatus === 'incoming_pending' || friendStatus === 'declined' ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {friendStatus === 'declined' ? 'Стать другом' : 'Принять в друзья'}
                        </span>
                      </>
                    ) : friendStatus === 'outgoing_pending' ? (
                      <>
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {(viewedUserProfile.relationshipMode ||
                            localStorage.getItem('mender_relationship_mode')) === 'subscribers'
                            ? 'Вы подписаны'
                            : 'Заявка отправлена'}
                        </span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                        <span>
                          {(viewedUserProfile.relationshipMode ||
                            localStorage.getItem('mender_relationship_mode')) === 'subscribers'
                            ? 'Подписаться'
                            : 'Добавить в друзья'}
                        </span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCallUser('audio')}
                    className="w-full py-2 px-3 rounded-[8px] bg-[#EDEFEF] hover:bg-[#E2E5E8] border border-[#E1E3E6] text-[#2C3138] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5 text-[#4BB34B] shrink-0" />
                    <span>Позвонить</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      blocked
                        ? unblockUser(viewedUserProfile.uid)
                        : blockUser(viewedUserProfile.uid)
                    }
                    className={`w-full py-1.5 px-3 rounded-[8px] text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      blocked
                        ? 'bg-[#E8F9E8] border border-[#C8E6C9] text-[#2E7D32]'
                        : 'bg-[#FFEAEA] hover:bg-[#FFD6D6] text-[#E64646]'
                    }`}
                  >
                    <Ban className="w-3 h-3 shrink-0" />
                    <span>{blocked ? 'Разблокировать' : 'Заблокировать'}</span>
                  </button>
                </div>
              )}
              </div>
            </div>
          </div>

          {isPrivateRestricted ? (
            <div className="bg-white border border-[#E1E3E6] rounded-2xl p-6 text-center space-y-3 shadow-xs">
              <div className="w-12 h-12 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-[#19191A]">Это личный аккаунт</h4>
                <p className="text-xs text-[#717B8C] max-w-sm mx-auto leading-relaxed">
                  Пользователь @{viewedUserProfile.username} скрыл свои публикации и папки от посторонних. Добавьтесь в друзья, чтобы видеть записи на стене.
                </p>
              </div>
              {friendStatus === 'incoming_pending' || friendStatus === 'declined' ? (
                <button
                  type="button"
                  onClick={() => void subscribeBackAndBefriend(viewedUserProfile)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {friendStatus === 'declined'
                      ? 'Подписаться в ответ · Стать другом'
                      : 'Принять заявку в друзья'}
                  </span>
                </button>
              ) : friendStatus === 'outgoing_pending' ? (
                <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F2F3F5] text-xs font-semibold text-[#717B8C]">
                  <Clock className="w-4 h-4" />
                  <span>Заявка в друзья отправлена</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void subscribeBackAndBefriend(viewedUserProfile)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Добавить в друзья</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Актуальное (Highlights) */}
              {canViewHighlights ? (
                <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 shadow-xs">
                  <HighlightsStrip
                    ownerType="user"
                    ownerId={viewedUserProfile.uid}
                    ownerName={viewedUserProfile.displayName}
                    canEdit={isMe}
                  />
                </div>
              ) : (
                <div className="bg-white border border-[#E1E3E6] rounded-2xl px-4 py-3 flex items-center gap-2.5 text-xs text-[#818C99] shadow-xs">
                  <Shield className="w-4 h-4 text-[#818C99] shrink-0" />
                  <span>«Актуальное» скрыто настройками приватности пользователя.</span>
                </div>
              )}

              {/* Folders Strip */}
              {canViewFolders ? (
                <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 space-y-3 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                        <Folder className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-xs font-bold text-[#19191A] truncate">
                        Папки публикаций ({viewedUserFolders.length})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFoldersPickerOpen(true)}
                      className="px-2.5 py-1 rounded-lg bg-[#F0F2F5] hover:bg-[#EDEFEF] text-[#19191A] text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                    >
                      <span>Подробнее</span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#0077FF]" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedFolderId('all')}
                      className={`px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${
                        selectedFolderId === 'all'
                          ? 'bg-[#0077FF] border-[#0077FF] text-white shadow-xs'
                          : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Folder className="w-3.5 h-3.5 shrink-0" />
                        <span className="text-xs font-semibold truncate">Все записи</span>
                      </div>
                      <span
                        className={`text-[11px] font-bold tabular-nums shrink-0 ${
                          selectedFolderId === 'all' ? 'text-white/85' : 'text-[#818C99]'
                        }`}
                      >
                        {userPosts.length}
                      </span>
                    </button>

                    {viewedUserFolders.slice(0, 5).map(folder => {
                      const count = userPosts.filter(p => folder.postIds?.includes(p.postId)).length;
                      const isActive = selectedFolderId === folder.folderId;
                      return (
                        <button
                          key={folder.folderId}
                          type="button"
                          onClick={() => setSelectedFolderId(folder.folderId)}
                          className={`px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${
                            isActive
                              ? 'bg-[#0077FF] border-[#0077FF] text-white shadow-xs'
                              : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Folder
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isActive ? 'text-white' : 'text-[#0077FF]'
                              }`}
                            />
                            <span className="text-xs font-semibold truncate">{folder.name}</span>
                          </div>
                          <span
                            className={`text-[11px] font-bold tabular-nums shrink-0 ${
                              isActive ? 'text-white/85' : 'text-[#818C99]'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}

                    {viewedUserFolders.length > 5 && (
                      <button
                        type="button"
                        onClick={() => setFoldersPickerOpen(true)}
                        className="px-3 py-2 rounded-xl border border-dashed border-[#0077FF]/45 bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>Ещё {viewedUserFolders.length - 5}</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-[#E1E3E6] rounded-2xl px-4 py-3 flex items-center gap-2.5 text-xs text-[#818C99] shadow-xs">
                  <Shield className="w-4 h-4 text-[#818C99] shrink-0" />
                  <span>Папки публикаций скрыты настройками приватности пользователя.</span>
                </div>
              )}

              {/* Posts on Wall */}
              <div className="space-y-3">
                {displayedPosts.length === 0 ? (
                  <div className="bg-white border border-[#E1E3E6] rounded-2xl p-8 text-center text-xs text-[#818C99] shadow-xs">
                    На стене пока нет ни одной записи пользователя.
                  </div>
                ) : (
                  displayedPosts.map(post => {
                    const isLiked = Boolean(postLikesByMe[post.postId]);
                    const comments = postComments[post.postId] || [];

                    return (
                      <div
                        key={post.postId}
                        className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs"
                      >
                        <div className="flex items-center justify-between text-xs text-[#818C99]">
                          <span className="font-semibold text-[#2A5885]">{post.authorName}</span>
                          <span>{formatTime(post.createdAt)}</span>
                        </div>

                        {post.content && (
                          <p className="text-[14px] text-[#19191A] whitespace-pre-wrap break-words leading-relaxed">
                            {post.content}
                          </p>
                        )}

                        <PostMediaViewer post={post} />

                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => toggleLikePost(post)}
                            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                              isLiked
                                ? 'bg-[#FFEAEA] text-[#E64646]'
                                : 'bg-[#F0F2F5] text-[#656565] hover:bg-[#E5E7EB]'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                            <span>{post.likesCount}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleCommentsSection(post)}
                            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                              openCommentsPostIds[post.postId]
                                ? 'bg-[#E5EBF1] text-[#0077FF]'
                                : 'bg-[#F0F2F5] text-[#656565] hover:bg-[#E5E7EB]'
                            }`}
                          >
                            <MessageSquare className="w-4 h-4" />
                            <span>{post.commentsCount}</span>
                          </button>
                        </div>

                        {Boolean(openCommentsPostIds[post.postId]) && (
                          <div className="space-y-2.5 pt-2 border-t border-[#F2F3F5]">
                            {comments.length > 0 && (
                              <div className="space-y-2">
                                {comments.map(comment => {
                                  const isMyComment = Boolean(
                                    profile?.uid && comment.authorId === profile.uid
                                  );
                                  const commentLiked = Boolean(commentLikesByMe[comment.commentId]);
                                  const commentLikes = commentLikesCount[comment.commentId] || 0;

                                  return (
                                    <div
                                      key={comment.commentId}
                                      className="flex items-start gap-2.5 text-xs"
                                    >
                                      <Avatar
                                        src={comment.authorAvatar}
                                        name={comment.authorName}
                                        className="w-7 h-7 rounded-full shrink-0 mt-0.5 border border-[#E1E3E6]"
                                      />
                                      <div className="flex-1 bg-[#F5F6F8] rounded-xl p-2.5">
                                        <div className="flex items-center justify-between mb-0.5">
                                          <span className="font-semibold text-[#2A5885]">
                                            {comment.authorName}
                                          </span>
                                          <span className="text-[10px] text-[#818C99]">
                                            {formatTime(comment.createdAt)}
                                          </span>
                                        </div>

                                        {editingCommentId === comment.commentId ? (
                                          <div className="space-y-2 mt-1">
                                            <input
                                              type="text"
                                              value={editingCommentText}
                                              onChange={e => setEditingCommentText(e.target.value)}
                                              className="v7-input text-xs py-1"
                                            />
                                            <div className="flex justify-end gap-1.5">
                                              <button
                                                type="button"
                                                onClick={() => setEditingCommentId(null)}
                                                className="px-2 py-1 rounded bg-[#EDEFEF] text-[11px] text-[#656565] cursor-pointer"
                                              >
                                                Отмена
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleSaveCommentEdit(post, comment)}
                                                className="px-2 py-1 rounded bg-[#0077FF] text-[11px] text-white cursor-pointer"
                                              >
                                                Сохранить
                                              </button>
                                            </div>
                                          </div>
                                        ) : (
                                          <p className="text-[#19191A] break-words">
                                            {comment.content}
                                          </p>
                                        )}

                                        <div className="flex items-center gap-3 mt-1.5">
                                          <button
                                            type="button"
                                            onClick={() => toggleLikeComment(comment.commentId)}
                                            className={`flex items-center gap-1 text-[11px] cursor-pointer ${
                                              commentLiked ? 'text-[#E64646]' : 'text-[#818C99]'
                                            }`}
                                          >
                                            <Heart
                                              className={`w-3 h-3 ${
                                                commentLiked ? 'fill-current' : ''
                                              }`}
                                            />
                                            <span>{commentLikes > 0 ? commentLikes : 'Нравится'}</span>
                                          </button>

                                          {isMyComment && (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setEditingCommentId(comment.commentId);
                                                  setEditingCommentText(comment.content);
                                                }}
                                                className="flex items-center gap-1 text-[11px] text-[#818C99] hover:text-[#0077FF] cursor-pointer"
                                              >
                                                <Pencil className="w-2.5 h-2.5" />
                                                <span>Изм.</span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => deleteComment(post, comment)}
                                                className="flex items-center gap-1 text-[11px] text-[#818C99] hover:text-[#E64646] cursor-pointer"
                                              >
                                                <Trash2 className="w-2.5 h-2.5" />
                                                <span>Удалить</span>
                                              </button>
                                            </>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            <form
                              onSubmit={e => handleAddComment(post, e)}
                              className="flex items-center gap-2"
                            >
                              <input
                                type="text"
                                placeholder="Написать комментарий..."
                                value={commentInputs[post.postId] || ''}
                                onChange={e =>
                                  setCommentInputs({
                                    ...commentInputs,
                                    [post.postId]: e.target.value,
                                  })
                                }
                                className="v7-input text-xs py-2 rounded-full"
                              />
                              <button
                                type="submit"
                                className="p-2 rounded-full bg-[#0077FF] hover:bg-[#0066EA] text-white cursor-pointer shrink-0"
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
            </>
          )}
        </div>
      </div>
      {connectionsModalTab !== null && (
        <div
          className="fixed inset-0 z-[65] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setConnectionsModalTab(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
          >
            <div className="px-4 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between bg-[#F7F8FA]">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 text-[#0077FF] shrink-0" />
                <span className="text-sm font-bold text-[#19191A] truncate">
                  {viewedUserProfile.displayName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setConnectionsModalTab(null)}
                className="p-1.5 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!connectionsState.hiddenByPrivacy || isMe ? (
              <>
                <div className="px-4 pt-3 pb-2 border-b border-[#F2F3F5] flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConnectionsModalTab('friends')}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                      connectionsModalTab === 'friends'
                        ? 'bg-[#0077FF] text-white'
                        : 'bg-[#F0F2F5] text-[#656565] hover:bg-[#E5E7E8]'
                    }`}
                  >
                    Друзья ({connectionsState.friends.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setConnectionsModalTab('followers')}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                      connectionsModalTab === 'followers'
                        ? 'bg-[#0077FF] text-white'
                        : 'bg-[#F0F2F5] text-[#656565] hover:bg-[#E5E7E8]'
                    }`}
                  >
                    Подписчики ({connectionsState.followers.length})
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                  {(connectionsModalTab === 'friends'
                    ? connectionsState.friends
                    : connectionsState.followers
                  ).length === 0 ? (
                    <div className="py-8 text-center text-xs text-[#818C99]">
                      {connectionsModalTab === 'friends'
                        ? 'Список друзей пока пуст'
                        : 'Список подписчиков пока пуст'}
                    </div>
                  ) : (
                    (connectionsModalTab === 'friends'
                      ? connectionsState.friends
                      : connectionsState.followers
                    ).map(conn => {
                      const foundUser = usersDirectory.find(u => u.uid === conn.peerUid);
                      return (
                        <button
                          key={`${conn.relation}_${conn.peerUid}`}
                          type="button"
                          onClick={() => {
                            setConnectionsModalTab(null);
                            openUserProfile(foundUser || conn.peerUid);
                          }}
                          className="w-full p-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#EBF3FF] border border-[#E1E3E6] flex items-center gap-3 text-left cursor-pointer transition-colors"
                        >
                          <Avatar
                            src={foundUser?.avatarUrl || conn.avatarUrl}
                            name={foundUser?.displayName || conn.displayName}
                            className="w-10 h-10 rounded-full shrink-0 border border-[#E1E3E6]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-[#19191A] truncate">
                              {foundUser?.displayName || conn.displayName}
                            </div>
                            <div className="text-[11px] text-[#818C99] truncate">
                              @{foundUser?.username || conn.username}
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-[#0077FF] shrink-0">
                            {conn.relation === 'friend' ? 'Друг' : 'Подписчик'}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="p-6 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="text-sm font-bold text-[#19191A]">
                  Список друзей и подписчиков скрыт
                </div>
                <p className="text-xs text-[#717B8C] leading-relaxed">
                  {connectionsState.privacy === 'friends'
                    ? 'Пользователь разрешил просмотр друзей и подписчиков только своим друзьям.'
                    : connectionsState.privacy === 'friends_and_followers'
                    ? 'Пользователь разрешил просмотр списка только друзьям и подписчикам.'
                    : 'Пользователь скрыл список своих друзей и подписчиков от всех.'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {photoLightbox && (
        <div
          className="fixed inset-0 z-[70] bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4"
          onClick={() => setPhotoLightbox(null)}
        >
          <div className="w-full max-w-4xl flex items-center justify-between text-white pb-3">
            <span className="text-sm font-semibold truncate">{photoLightbox.title}</span>
            <button
              type="button"
              onClick={() => setPhotoLightbox(null)}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              title="Закрыть"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={photoLightbox.url}
            alt={photoLightbox.title}
            onClick={e => e.stopPropagation()}
            className="max-w-full max-h-[82vh] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}

      <ProfileFoldersModal
        open={foldersPickerOpen && canViewFolders}
        title="Папки публикаций"
        folders={viewedUserFolders}
        posts={userPosts}
        activeFolderId={selectedFolderId}
        canEdit={false}
        onSelectFolder={id => setSelectedFolderId(id)}
        onClose={() => setFoldersPickerOpen(false)}
      />
    </div>
  );
};

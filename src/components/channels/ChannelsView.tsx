import React, { useState, useEffect } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { useCommunities } from '../../context/CommunityContext';
import {
  Radio,
  Users,
  Plus,
  Check,
  Globe,
  MessageSquare,
  CheckCircle2,
  ArrowLeft,
  Heart,
  Share2,
  Bell,
  BellOff,
  Sparkles,
  Download,
  Send,
  Trash2,
  Eye,
  Compass,
  Crown,
  LogOut,
} from 'lucide-react';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { LeaveChatModal } from '../chats/LeaveChatModal';
import { CommunitiesCatalog } from '../communities/CommunitiesCatalog';
import { CommunityPage } from '../communities/CommunityPage';
import { CreateCommunityWizard } from '../communities/CreateCommunityWizard';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import { PullToRefreshBanner } from '../common/PullToRefreshBanner';
import { Chat } from '../../types';
import { auth } from '../../firebase';
import { resolveChatInvitePreview, submitInviteJoinOrRequest } from '../../utils/chatInvites';
import {
  OFFICIAL_MENDER_COMMUNITY_ID,
  OFFICIAL_MENDER_NEWS_POSTS,
  APP_VERSION_FULL,
  APP_BUILD_NUMBER,
  APK_FILE_NAME,
  APK_VERSIONED_NAME,
  APK_SIZE_LABEL,
} from '../../version';
import { MENDER_WALLPAPERS } from '../../data/menderWallpapers';

interface CommunityComment {
  id: string;
  authorId?: string;
  authorName: string;
  authorUsername: string;
  date: string;
  text: string;
}

const getLikesStorageKey = (uid?: string) =>
  `mender_official_news_likes_v1_${uid || 'guest'}`;
const getCommentsStorageKey = (uid?: string) =>
  `mender_official_news_comments_v1_${uid || 'guest'}`;
const getNotifyStorageKey = (uid?: string) =>
  `mender_official_notify_v1_${uid || 'guest'}`;

export const ChannelsView: React.FC = () => {
  const { publicChannelsAndGroups, chats, setActiveChatId, setActiveTab, joinPublicChat, leaveChat, refreshPageDataNow } = useChat();
  const { profile, isCloudSession, isEmailVerificationPending, toggleSubscription, isSubscribed } = useAuth();
  const hasCloudAuth = Boolean(isCloudSession && !isEmailVerificationPending && auth.currentUser);
  const {
    officialCommunity,
    selectedCommunityId,
    setSelectedCommunityId,
  } = useCommunities();

  const {
    pullDistance,
    isPullRefreshing,
    pullJustUpdated,
    bindPullToRefresh,
  } = usePullToRefresh(refreshPageDataNow);

  useEffect(() => {
    void refreshPageDataNow();
  }, [refreshPageDataNow]);

  const currentUid = profile?.uid || 'guest';

  const [hubSection, setHubSection] = useState<'communities' | 'chats'>('communities');
  const [showCreateCommunityWizard, setShowCreateCommunityWizard] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState<'group' | 'channel' | null>(null);
  const [leaveModalChannel, setLeaveModalChannel] = useState<Chat | null>(null);
  const [listFilter, setListFilter] = useState<'all' | 'groups' | 'channels'>(() => {
    try {
      const saved = sessionStorage.getItem('mender_channels_filter');
      if (saved === 'groups' || saved === 'channels' || saved === 'all') {
        sessionStorage.removeItem('mender_channels_filter');
        return saved;
      }
    } catch {
      // ignore
    }
    return 'all';
  });
  const [viewingOfficialCommunity, setViewingOfficialCommunity] = useState<boolean>(() => {
    try {
      const pending = sessionStorage.getItem('mender_open_official_community');
      if (pending === '1') {
        sessionStorage.removeItem('mender_open_official_community');
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  });
  const [communityTab, setCommunityTab] = useState<'all' | 'releases' | 'about'>('all');
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(getNotifyStorageKey(currentUid)) !== '0';
    } catch {
      return true;
    }
  });

  const [likedPosts, setLikedPosts] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(getLikesStorageKey(currentUid));
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [customComments, setCustomComments] = useState<Record<string, CommunityComment[]>>(() => {
    try {
      const raw = localStorage.getItem(getCommentsStorageKey(currentUid));
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [openCommentsMap, setOpenCommentsMap] = useState<Record<string, boolean>>({});
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  const [copiedPostId, setCopiedPostId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  useEffect(() => {
    try {
      setNotificationsEnabled(localStorage.getItem(getNotifyStorageKey(currentUid)) !== '0');
    } catch {
      setNotificationsEnabled(true);
    }
    try {
      const rawLikes = localStorage.getItem(getLikesStorageKey(currentUid));
      setLikedPosts(rawLikes ? JSON.parse(rawLikes) : {});
    } catch {
      setLikedPosts({});
    }
    try {
      const rawComments = localStorage.getItem(getCommentsStorageKey(currentUid));
      setCustomComments(rawComments ? JSON.parse(rawComments) : {});
    } catch {
      setCustomComments({});
    }
  }, [currentUid]);

  useEffect(() => {
    const handleOpenOfficial = () => {
      setSelectedCommunityId(null);
      setViewingOfficialCommunity(true);
    };
    const handleChannelsFilter = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail === 'groups' || custom.detail === 'channels' || custom.detail === 'all') {
        setViewingOfficialCommunity(false);
        setSelectedCommunityId(null);
        setHubSection('chats');
        setListFilter(custom.detail);
      }
    };
    const handleOpenCommunity = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail) {
        setViewingOfficialCommunity(false);
        setHubSection('communities');
        setSelectedCommunityId(custom.detail);
      }
    };
    window.addEventListener('mender:open-official-community', handleOpenOfficial);
    window.addEventListener('mender:channels-filter', handleChannelsFilter);
    window.addEventListener('mender:open-community', handleOpenCommunity);
    return () => {
      window.removeEventListener('mender:open-official-community', handleOpenOfficial);
      window.removeEventListener('mender:channels-filter', handleChannelsFilter);
      window.removeEventListener('mender:open-community', handleOpenCommunity);
    };
  }, [setSelectedCommunityId]);

  const isOfficialSubscribed = isSubscribed(OFFICIAL_MENDER_COMMUNITY_ID);
  const officialRealMembersCount = officialCommunity?.membersCount ?? (isOfficialSubscribed ? 1 : 0);
  const cosmicBanner = MENDER_WALLPAPERS[0]?.svgDataUrl || '';

  const handleToggleOfficialSubscription = async () => {
    setActionError(null);
    try {
      await toggleSubscription(OFFICIAL_MENDER_COMMUNITY_ID, 'channel');
    } catch (err: any) {
      setActionError(err?.message || 'Не удалось обновить подписку на новости.');
    }
  };

  const handleToggleNotify = () => {
    const next = !notificationsEnabled;
    setNotificationsEnabled(next);
    try {
      localStorage.setItem(getNotifyStorageKey(currentUid), next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const handleToggleLikeNews = (postId: string) => {
    setLikedPosts(prev => {
      const next = { ...prev, [postId]: !prev[postId] };
      try {
        localStorage.setItem(getLikesStorageKey(currentUid), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleAddOfficialComment = (postId: string, e: React.FormEvent) => {
    e.preventDefault();
    const text = (commentInputs[postId] || '').trim();
    if (!text) return;

    const newComment: CommunityComment = {
      id: `usr_c_${Date.now()}`,
      authorId: profile?.uid || 'guest',
      authorName: profile?.displayName || 'Пользователь Mender',
      authorUsername: profile?.username || 'user',
      date: 'Только что',
      text,
    };

    setCustomComments(prev => {
      const list = prev[postId] || [];
      const next = { ...prev, [postId]: [...list, newComment] };
      try {
        localStorage.setItem(getCommentsStorageKey(currentUid), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setCommentInputs(prev => ({ ...prev, [postId]: '' }));
    setOpenCommentsMap(prev => ({ ...prev, [postId]: true }));
  };

  const handleDeleteOfficialComment = (postId: string, commentId: string) => {
    setCustomComments(prev => {
      const list = (prev[postId] || []).filter(c => c.id !== commentId);
      const next = { ...prev, [postId]: list };
      try {
        localStorage.setItem(getCommentsStorageKey(currentUid), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleShareNews = (postId: string, title: string) => {
    const text = `${title} — Официальное сообщество Mender (${window.location.origin})`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => {
          setCopiedPostId(postId);
          setTimeout(() => setCopiedPostId(null), 2000);
        })
        .catch(() => {});
    }
  };

  const handleToggleMembership = async (channel: Chat, isMember: boolean) => {
    setActionError(null);
    setNoticeMessage(null);
    try {
      const alreadyInChat = chats.some(c => c.chatId === channel.chatId);
      const alreadySubscribed = isSubscribed(channel.chatId);
      if (isMember) {
        if (alreadyInChat) {
          await leaveChat(channel.chatId);
        }
        if (alreadySubscribed) {
          await toggleSubscription(channel.chatId, 'channel');
        }
      } else {
        if (!alreadyInChat && channel.joinByRequest) {
          const preview = await resolveChatInvitePreview({
            codeOrUrl: channel.inviteCode || channel.chatId,
            localChatHint: channel,
            currentUid: profile?.uid,
            isMemberHint: false,
            hasCloudAuth,
          });
          const res = await submitInviteJoinOrRequest({
            invite: preview.invite,
            profile,
            hasCloudAuth,
          });
          if (res.mode === 'requested') {
            setNoticeMessage('Заявка на вступление отправлена администратору');
            return;
          }
        }
        if (!alreadyInChat) {
          await joinPublicChat(channel);
        }
        if (!alreadySubscribed) {
          await toggleSubscription(channel.chatId, 'channel');
        }
      }
    } catch (err: any) {
      setActionError(err?.message || 'Не удалось обновить подписку.');
    }
  };

  const filteredOfficialPosts = OFFICIAL_MENDER_NEWS_POSTS.filter(post => {
    if (communityTab === 'releases') return post.category === 'release';
    return true;
  });

  if (viewingOfficialCommunity) {
    return (
      <div
        {...bindPullToRefresh}
        className="flex-1 bg-[#EDEEF0] p-3 pb-24 sm:p-6 sm:pb-8 overflow-y-auto select-none text-[#19191A] transition-colors duration-300"
      >
        <div className="max-w-[640px] mx-auto space-y-4">
          <PullToRefreshBanner
            pullDistance={pullDistance}
            isPullRefreshing={isPullRefreshing}
            pullJustUpdated={pullJustUpdated}
            label="Обновляем сообщество…"
          />
          {/* Top navigation bar */}
          <div className="flex items-center justify-between bg-white border border-[#E1E3E6] rounded-xl px-4 py-3 shadow-xs">
            <button
              type="button"
              onClick={() => {
                setViewingOfficialCommunity(false);
                setSelectedCommunityId(null);
              }}
              className="flex items-center gap-2 text-xs font-semibold text-[#2A5885] hover:text-[#0077FF] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Назад ко всем сообществам</span>
            </button>
            <span className="px-2.5 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[11px] font-bold">
              @mender_official
            </span>
          </div>

          {actionError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {actionError}
            </div>
          )}

          {/* Community Cover & Profile Header */}
          <div className="bg-white border border-[#E1E3E6] rounded-xl overflow-hidden shadow-xs">
            <div className="relative h-36 sm:h-44 w-full bg-[#0077FF] overflow-hidden">
              {cosmicBanner && (
                <img
                  src={cosmicBanner}
                  alt="Mender Official Cover"
                  className="w-full h-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent flex flex-col justify-end p-4">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-[#0077FF] text-white text-[10px] font-bold uppercase tracking-wider">
                    Официальный канал новостей
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white/20 backdrop-blur-xs text-white text-[10px] font-semibold">
                    {APP_VERSION_FULL} · Build #{APP_BUILD_NUMBER}
                  </span>
                </div>
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="w-14 h-14 rounded-2xl bg-[#0077FF] flex items-center justify-center text-white font-black text-2xl shadow-sm shrink-0 border-2 border-white -mt-8 sm:-mt-10 relative z-10">
                    M
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h1 className="text-lg font-bold text-[#19191A]">Mender</h1>
                      <CheckCircle2 className="w-4 h-4 text-[#0077FF] fill-[#0077FF]/20 shrink-0" />
                    </div>
                    <p className="text-xs text-[#818C99]">
                      Официальное сообщество · {officialRealMembersCount > 0 ? `${officialRealMembersCount.toLocaleString('ru-RU')} подписчиков` : 'Релиз-канал Mender'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleOfficialSubscription}
                    className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                      isOfficialSubscribed
                        ? 'bg-[#E5EBF1] text-[#2A5885] hover:bg-[#DCE3EA]'
                        : 'bg-[#0077FF] text-white hover:bg-[#0066EA]'
                    }`}
                  >
                    {isOfficialSubscribed ? (
                      <>
                        <Check className="w-4 h-4 text-[#0077FF]" />
                        <span>Вы подписаны</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" />
                        <span>Подписаться на новости</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleNotify}
                    className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                      notificationsEnabled
                        ? 'bg-[#EBF3FF] border-[#B8D7FF] text-[#0077FF]'
                        : 'bg-[#F5F6F8] border-[#E1E3E6] text-[#818C99]'
                    }`}
                    title={
                      notificationsEnabled
                        ? 'Уведомления о новых версиях включены'
                        : 'Включить уведомления о новых версиях'
                    }
                  >
                    {notificationsEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <p className="text-xs text-[#2C3138] leading-relaxed">
                Официальное сообщество мессенджера и видеоплатформы <b>Mender</b>. Здесь публикуются все новости проекта, список изменений новых версий ({APP_VERSION_FULL}), свежие сборки Android APK и важные объявления.
              </p>

              {/* Tabs inside Official Community */}
              <div className="flex items-center gap-4 border-t border-[#E1E3E6] pt-3">
                <button
                  type="button"
                  onClick={() => setCommunityTab('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    communityTab === 'all'
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-[#F0F2F5] text-[#5C6470] hover:bg-[#E5E7EB]'
                  }`}
                >
                  Все новости ({OFFICIAL_MENDER_NEWS_POSTS.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCommunityTab('releases')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                    communityTab === 'releases'
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-[#F0F2F5] text-[#5C6470] hover:bg-[#E5E7EB]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Новые версии</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCommunityTab('about')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    communityTab === 'about'
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-[#F0F2F5] text-[#5C6470] hover:bg-[#E5E7EB]'
                  }`}
                >
                  О сообществе
                </button>
              </div>
            </div>
          </div>

          {communityTab === 'about' ? (
            <div className="bg-white border border-[#E1E3E6] rounded-xl p-5 space-y-4 shadow-xs text-xs text-[#2C3138]">
              <h2 className="text-sm font-bold text-[#19191A]">Официальное сообщество Mender</h2>
              <p className="leading-relaxed">
                Сообщество создано для того, чтобы вы всегда были в курсе обновлений Mender, могли мгновенно скачивать облегчённую Android-версию и оставлять обратную связь напрямую разработчикам.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]">
                  <div className="text-[11px] text-[#818C99]">Текущая версия приложения</div>
                  <div className="text-sm font-bold text-[#0077FF] mt-0.5">
                    {APP_VERSION_FULL} (Build #{APP_BUILD_NUMBER})
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]">
                  <div className="text-[11px] text-[#818C99]">Размер Android APK</div>
                  <div className="text-sm font-bold text-[#19191A] mt-0.5">{APK_SIZE_LABEL}</div>
                </div>
              </div>
              <div className="pt-2">
                <a
                  href={`/${APK_FILE_NAME}`}
                  download={APK_VERSIONED_NAME}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white font-semibold text-xs transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Скачать актуальный {APK_VERSIONED_NAME}</span>
                </a>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOfficialPosts.map(post => {
                const isLiked = Boolean(likedPosts[post.id]);
                const likesCount = post.likesCount + (isLiked ? 1 : 0);
                const allComments = [
                  ...post.initialComments,
                  ...(customComments[post.id] || []),
                ];
                const isCommentsOpen = Boolean(openCommentsMap[post.id]);

                return (
                  <div
                    key={post.id}
                    className="bg-white border border-[#E1E3E6] rounded-xl p-4 sm:p-5 space-y-3 shadow-xs"
                  >
                    {/* Post Author Header */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-[#0077FF] flex items-center justify-center text-white font-bold text-sm shrink-0">
                          M
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-bold text-[#2A5885]">Mender</span>
                            <CheckCircle2 className="w-4 h-4 text-[#0077FF] fill-[#0077FF]/20" />
                            {post.versionTag && (
                              <span className="px-2 py-0.5 rounded bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold">
                                {post.versionTag}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#818C99]">{post.date}</p>
                        </div>
                      </div>

                      {post.viewsCount > 0 && (
                        <div className="flex items-center gap-1 text-[11px] text-[#818C99]">
                          <Eye className="w-3.5 h-3.5" />
                          <span>{post.viewsCount.toLocaleString('ru-RU')}</span>
                        </div>
                      )}
                    </div>

                    {/* Title & Body */}
                    <h3 className="text-sm sm:text-base font-bold text-[#19191A] leading-snug">
                      {post.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-[#2C3138] leading-relaxed">
                      {post.content}
                    </p>

                    {post.bullets && post.bullets.length > 0 && (
                      <ul className="space-y-1.5 bg-[#F7F8FA] border border-[#E1E3E6] rounded-xl p-3 text-xs text-[#19191A]">
                        {post.bullets.map((b, i) => (
                          <li key={i} className="flex items-start gap-2 leading-relaxed">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#0077FF] mt-1.5 shrink-0" />
                            <span>{b}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {post.id === 'mender_news_v780' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#EBF3FF]/60 border border-[#B8D7FF]">
                        <div>
                          <div className="text-xs font-bold text-[#19191A]">
                            Установочный пакет {APK_VERSIONED_NAME}
                          </div>
                          <div className="text-[11px] text-[#5C6470]">
                            Размер: {APK_SIZE_LABEL} · Поддержка работы без интернета
                          </div>
                        </div>
                        <a
                          href={`/${APK_FILE_NAME}`}
                          download={APK_VERSIONED_NAME}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Скачать APK</span>
                        </a>
                      </div>
                    )}

                    {/* Reaction Pills */}
                    <div className="flex items-center gap-2.5 pt-1 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => handleToggleLikeNews(post.id)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-colors cursor-pointer ${
                          isLiked
                            ? 'bg-[#FFEAEA] text-[#E64646]'
                            : 'bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#818C99]'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                        <span>{likesCount.toLocaleString('ru-RU')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setOpenCommentsMap(prev => ({ ...prev, [post.id]: !prev[post.id] }))
                        }
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-colors cursor-pointer ${
                          isCommentsOpen
                            ? 'bg-[#E5EBF1] text-[#0077FF]'
                            : 'bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#818C99]'
                        }`}
                      >
                        <MessageSquare className="w-4 h-4" />
                        <span>{allComments.length}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleShareNews(post.id, post.title)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#818C99] transition-colors cursor-pointer"
                      >
                        <Share2 className="w-4 h-4" />
                        <span>{copiedPostId === post.id ? 'Скопировано!' : 'Поделиться'}</span>
                      </button>
                    </div>

                    {/* Comments Section */}
                    {isCommentsOpen && (
                      <div className="space-y-2.5 pt-2 border-t border-[#E1E3E6]">
                        {allComments.length > 0 ? (
                          <div className="bg-[#F7F8FA] rounded-xl p-3 border border-[#E1E3E6] space-y-2">
                            {allComments.map(c => {
                              const isOwn = profile?.uid
                                ? (c as CommunityComment).authorId === profile.uid
                                : !(c as CommunityComment).authorId && c.id.startsWith('usr_c_');
                              return (
                                <div
                                  key={c.id}
                                  className="bg-white rounded-xl p-2.5 border border-[#E1E3E6] text-xs"
                                >
                                  <div className="flex items-center justify-between gap-2 mb-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-semibold text-[#2A5885]">
                                        {c.authorName}
                                      </span>
                                      {c.authorUsername === 'mender_official' && (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-[#0077FF]" />
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <span className="text-[10px] text-[#818C99]">{c.date}</span>
                                      {isOwn && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteOfficialComment(post.id, c.id)}
                                          className="text-[#818C99] hover:text-red-600 cursor-pointer"
                                          title="Удалить комментарий"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  <p className="text-[#19191A] break-words">{c.text}</p>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-xs text-[#818C99] px-1">
                            Комментариев пока нет. Оставьте первый отзыв об обновлении!
                          </div>
                        )}

                        <form
                          onSubmit={e => handleAddOfficialComment(post.id, e)}
                          className="flex items-center gap-2"
                        >
                          <input
                            type="text"
                            placeholder="Написать комментарий в официальном сообществе..."
                            value={commentInputs[post.id] || ''}
                            onChange={e =>
                              setCommentInputs(prev => ({ ...prev, [post.id]: e.target.value }))
                            }
                            className="v7-input text-xs py-2"
                          />
                          <button
                            type="submit"
                            className="p-2.5 rounded-full bg-[#0077FF] hover:bg-[#0066EA] text-white transition-all cursor-pointer shrink-0 shadow-xs"
                          >
                            <Send className="w-4 h-4" />
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  const filteredPublicList = publicChannelsAndGroups.filter(item => {
    if (listFilter === 'groups') return item.type === 'group';
    if (listFilter === 'channels') return item.type === 'channel';
    return true;
  });

  return (
    <div
      {...bindPullToRefresh}
      className="flex-1 min-w-0 min-h-0 h-full bg-[#F7F9FC] p-3 pb-24 sm:p-5 sm:pb-8 overflow-y-auto overflow-x-hidden select-none text-[#18191C] transition-colors duration-200"
    >
      <div className="max-w-[740px] w-full min-w-0 mx-auto space-y-3.5">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
          label="Обновляем сообщества…"
        />
        {actionError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
            {actionError}
          </div>
        )}
        {noticeMessage && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
            {noticeMessage}
          </div>
        )}
        {/* Top Switcher between Mender Communities (8.0) and Public Chats/Channels */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex-1 grid grid-cols-2 gap-1.5 p-1 bg-white border border-[#ECEFF4] rounded-2xl">
            <button
              type="button"
              onClick={() => setHubSection('communities')}
              className={`py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                hubSection === 'communities'
                  ? 'bg-[#0077FF] text-white'
                  : 'text-[#717B8C] hover:text-[#18191C]'
              }`}
            >
              <Compass className="w-3.5 h-3.5 shrink-0" />
              <span>Сообщества Mender</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedCommunityId(null);
                setHubSection('chats');
              }}
              className={`py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                hubSection === 'chats'
                  ? 'bg-[#0077FF] text-white'
                  : 'text-[#717B8C] hover:text-[#18191C]'
              }`}
            >
              <Radio className="w-3.5 h-3.5 shrink-0" />
              <span>Группы и каналы</span>
            </button>
          </div>
        </div>

        {hubSection === 'communities' ? (
          selectedCommunityId ? (
            <CommunityPage onBack={() => setSelectedCommunityId(null)} />
          ) : (
            <CommunitiesCatalog
              onOpenWizard={() => setShowCreateCommunityWizard(true)}
              onSelectCommunity={(cid) => setSelectedCommunityId(cid)}
              onOpenOfficial={() => setViewingOfficialCommunity(true)}
            />
          )
        ) : (
          <>
            {/* Header */}
            <div className="bg-white border border-[#E1E3E6] rounded-xl p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h1 className="text-lg font-bold text-[#19191A]">
                    {listFilter === 'channels'
                      ? 'Каналы'
                      : listFilter === 'groups'
                      ? 'Сообщества и группы'
                      : 'Группы и каналы'}
                  </h1>
                  <p className="text-xs text-[#818C99]">
                    Официальные новости Mender, открытые группы и публичные каналы
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {profile?.uid && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveChatId(`chat_system_channels_${profile.uid}`);
                        setActiveTab('chats');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                      title="Открыть бота передачи прав владельца"
                    >
                      <Crown className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Бот управления</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Filter Tabs */}
              <div className="flex items-center gap-1.5 p-1 bg-[#F0F2F5] rounded-xl">
                <button
                  type="button"
                  onClick={() => setListFilter('all')}
                  className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    listFilter === 'all'
                      ? 'bg-white text-[#0077FF] shadow-xs'
                      : 'text-[#5C6470] hover:text-[#19191A]'
                  }`}
                >
                  Все
                </button>
                <button
                  type="button"
                  onClick={() => setListFilter('groups')}
                  className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    listFilter === 'groups'
                      ? 'bg-white text-[#0077FF] shadow-xs'
                      : 'text-[#5C6470] hover:text-[#19191A]'
                  }`}
                >
                  Сообщества и группы
                </button>
                <button
                  type="button"
                  onClick={() => setListFilter('channels')}
                  className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    listFilter === 'channels'
                      ? 'bg-white text-[#0077FF] shadow-xs'
                      : 'text-[#5C6470] hover:text-[#19191A]'
                  }`}
                >
                  Каналы
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateModal('channel')}
                  className="v7-btn"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Создать канал</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateModal('group')}
                  className="v7-btn-secondary"
                >
                  <Users className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>Создать группу</span>
                </button>
              </div>
            </div>

            {/* Pinned Official Mender Community Card */}
            <div className="bg-white border-2 border-[#0077FF]/30 rounded-xl p-4 flex flex-col gap-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div
                  onClick={() => setViewingOfficialCommunity(true)}
                  className="flex items-center gap-3.5 cursor-pointer group"
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#0077FF] flex items-center justify-center text-white font-black text-xl shrink-0 shadow-xs">
                    M
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h3 className="text-base font-bold text-[#2A5885] group-hover:underline">
                        Mender — Официальное сообщество
                      </h3>
                      <CheckCircle2 className="w-4 h-4 text-[#0077FF] fill-[#0077FF]/20 shrink-0" />
                      <span className="px-2 py-0.5 rounded bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold">
                        Новости и обновления
                      </span>
                    </div>
                    <p className="text-xs text-[#818C99] mt-0.5 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#0077FF]" />
                      <span>
                        {officialRealMembersCount > 0 ? `${officialRealMembersCount.toLocaleString('ru-RU')} подписчиков · ` : ''}Актуальный релиз {APP_VERSION_FULL}
                      </span>
                    </p>
                  </div>
                </div>
              </div>

          <p className="text-xs text-[#19191A] leading-relaxed">
            Главное сообщество Mender: новости платформы, анонсы новых версий ({APP_VERSION_FULL} · Build #{APP_BUILD_NUMBER}), изменения офлайн-режима, плеера и свежие сборки Android APK.
          </p>

          <div className="v7-btn-list pt-1">
            <button
              type="button"
              onClick={() => setViewingOfficialCommunity(true)}
              className="v7-btn"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>Перейти в сообщество (Читать новости)</span>
            </button>

            <button
              type="button"
              onClick={handleToggleOfficialSubscription}
              className="v7-btn-secondary"
            >
              {isOfficialSubscribed ? (
                <Check className="w-4 h-4 text-[#0077FF] shrink-0" />
              ) : (
                <Plus className="w-4 h-4 text-[#0077FF] shrink-0" />
              )}
              <span>{isOfficialSubscribed ? 'Вы подписаны на новости' : 'Подписаться на новости'}</span>
            </button>
          </div>
        </div>

        {/* User-Created Public Channels List */}
        {filteredPublicList.length > 0 && (
          <div className="space-y-3">
            {filteredPublicList.map(channel => {
              const isJoined =
                chats.some(c => c.chatId === channel.chatId) || isSubscribed(channel.chatId);
              return (
                <div
                  key={channel.chatId}
                  className="bg-white border border-[#E1E3E6] rounded-xl p-4 flex flex-col gap-3 shadow-xs"
                >
                  <div className="flex items-center gap-3.5">
                    <img
                      src={channel.avatarUrl}
                      alt={channel.name}
                      className="w-12 h-12 rounded-full object-cover shrink-0"
                    />
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h3
                          onClick={() => {
                            setActiveChatId(channel.chatId);
                            setActiveTab('chats');
                          }}
                          className="text-base font-semibold text-[#2A5885] hover:underline cursor-pointer"
                        >
                          {channel.name}
                        </h3>
                        <Globe className="w-3.5 h-3.5 text-[#818C99]" />
                      </div>
                      <p className="text-xs text-[#818C99] mt-0.5 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#0077FF]" />
                        <span>
                          {channel.type === 'channel' ? 'Канал' : 'Группа'} · {channel.membersCount} подписчиков
                        </span>
                      </p>
                    </div>
                  </div>

                  <p className="text-xs text-[#19191A] leading-relaxed">
                    {channel.description || 'Публичное сообщество'}
                  </p>

                  {/* Кнопки канала */}
                  <div className="v7-btn-list pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveChatId(channel.chatId);
                        setActiveTab('chats');
                      }}
                      className="v7-btn"
                    >
                      <MessageSquare className="w-4 h-4 shrink-0" />
                      <span>Перейти в {channel.type === 'channel' ? 'канал' : 'сообщество'}</span>
                    </button>

                    {channel.ownerId !== profile?.uid ? (
                      <button
                        type="button"
                        onClick={() => handleToggleMembership(channel, isJoined)}
                        className="v7-btn-secondary"
                      >
                        {isJoined ? (
                          <Check className="w-4 h-4 text-[#0077FF] shrink-0" />
                        ) : (
                          <Plus className="w-4 h-4 text-[#0077FF] shrink-0" />
                        )}
                        <span>{isJoined ? 'Вы подписаны' : 'Подписаться'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setLeaveModalChannel(channel)}
                        className="v7-btn-secondary text-amber-700"
                      >
                        <LogOut className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Покинуть {channel.type === 'channel' ? 'канал' : 'группу'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
              </div>
            )}
          </>
        )}
      </div>

      {showCreateCommunityWizard && (
        <CreateCommunityWizard
          onClose={() => setShowCreateCommunityWizard(false)}
          onCreated={(cid) => {
            setHubSection('communities');
            setSelectedCommunityId(cid);
          }}
        />
      )}

      {showCreateModal && (
        <CreateGroupModal
          onClose={() => setShowCreateModal(null)}
          defaultType={showCreateModal}
        />
      )}

      {leaveModalChannel && leaveModalChannel.type !== 'direct' && (
        <LeaveChatModal
          chatId={leaveModalChannel.chatId}
          chatName={leaveModalChannel.name}
          chatType={leaveModalChannel.type === 'channel' ? 'channel' : 'group'}
          isOwner={Boolean(profile?.uid && leaveModalChannel.ownerId === profile.uid)}
          onClose={() => setLeaveModalChannel(null)}
        />
      )}
    </div>
  );
};



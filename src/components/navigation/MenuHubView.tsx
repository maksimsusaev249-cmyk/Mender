import React, { useState, useRef, useEffect } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { useVideo } from '../../context/VideoContext';
import { useMusic } from '../../context/MusicContext';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import { PullToRefreshBanner } from '../common/PullToRefreshBanner';
import {
  Search,
  Film,
  Music,
  Users,
  Radio,
  PhoneCall,
  UserCheck,
  Star,
  Settings,
  Sparkles,
  BarChart3,
  Smartphone,
  ChevronRight,
  ArrowLeft,
  MessageSquare,
  Heart,
  Folder,
  CheckCircle2,
  UserPlus,
  X,
  Newspaper,
  User,
  QrCode,
  FileText,
  HardDrive,
  Bot,
  LayoutGrid,
  RefreshCw,
  Globe,
  FolderLock,
} from 'lucide-react';
import {
  APP_VERSION_FULL,
  APK_SIZE_LABEL,
  OFFICIAL_MENDER_NEWS_POSTS,
} from '../../version';
import { PostMediaViewer } from '../feed/PostMediaViewer';
import { VideoCard } from '../video/VideoCard';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { QrLinkScannerModal } from '../auth/QrLinkScannerModal';
import { RecordingsFolderModal } from '../calls/RecordingsFolderModal';
import {
  formatRecordingBytes,
  formatRecordingDuration,
  getRecordingsCount,
  getRecordingsLockConfig,
  getRecordingsLockLabel,
  listRecordings,
  RecordingsLockMode,
  SavedRecording,
} from '../../utils/recordingsVault';

type MenuSubSection = 'hub' | 'contacts' | 'favorites';
type SearchCategory =
  | 'all'
  | 'people'
  | 'chats'
  | 'communities'
  | 'channels'
  | 'posts'
  | 'videos'
  | 'recordings';

interface HubCardItem {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  meta: string;
  badge?: string;
  onClick: () => void;
}

interface HubSectionGroup {
  id: string;
  title: string;
  subtitle: string;
  items: HubCardItem[];
}

export const MenuHubView: React.FC = () => {
  const {
    chats,
    publicChannelsAndGroups,
    messages,
    posts,
    postLikesByMe,
    usersDirectory,
    chatFolders,
    myProfileFolders,
    callHistory,
    setActiveTab,
    setActiveChatId,
    openUserProfile,
    startDirectChatWithUser,
    toggleLikePost,
    refreshPageDataNow,
    isOnline,
    autoSyncEnabled,
    isAutoSyncing,
    pendingOutboxCount,
  } = useChat();

  const {
    profile,
    themeMode,
    privateData,
    isUserBlocked,
    isSubscribed,
    toggleSubscription,
  } = useAuth();

  const {
    publicVideos,
    myVideos,
    allAccessibleVideos,
    myPlaylists,
    openVideoPlayer,
    setVideoSubView,
  } = useVideo();

  const { allTracks: musicTracks } = useMusic();

  const [subSection, setSubSection] = useState<MenuSubSection>('hub');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState<SearchCategory>('all');
  const [contactsFilter, setContactsFilter] = useState('');
  const [favoritesTab, setFavoritesTab] = useState<'posts' | 'videos' | 'folders'>('posts');
  const [createChatModalType, setCreateChatModalType] = useState<
    'direct' | 'group' | 'channel' | null
  >(null);
  const [showQrScannerModal, setShowQrScannerModal] = useState(false);
  const [showRecordingsModal, setShowRecordingsModal] = useState(false);
  const [recordingsInitialSearch, setRecordingsInitialSearch] = useState('');
  const [recordingsCount, setRecordingsCount] = useState(0);
  const [recordingsLockMode, setRecordingsLockMode] = useState<RecordingsLockMode>(() =>
    getRecordingsLockConfig(profile?.uid || '').mode
  );
  const [unlockedRecordings, setUnlockedRecordings] = useState<SavedRecording[]>([]);
  const [upcomingNotice, setUpcomingNotice] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const { pullDistance, isPullRefreshing, pullJustUpdated, pullHandlers } = usePullToRefresh(() =>
    refreshPageDataNow({ force: true })
  );

  useEffect(() => {
    void refreshPageDataNow();
  }, [refreshPageDataNow]);

  useEffect(() => {
    const syncRecs = async () => {
      const uid = profile?.uid || '';
      const cfg = getRecordingsLockConfig(uid);
      setRecordingsLockMode(cfg.mode);
      setRecordingsCount(await getRecordingsCount(uid));
      if (uid && cfg.mode === 'none') {
        try {
          setUnlockedRecordings(await listRecordings(uid));
        } catch {
          setUnlockedRecordings([]);
        }
      } else {
        setUnlockedRecordings([]);
      }
    };
    void syncRecs();
    const onChanged = () => void syncRecs();
    window.addEventListener('mender:recordings-changed', onChanged);
    window.addEventListener('mender:recordings-lock-changed', onChanged);
    return () => {
      window.removeEventListener('mender:recordings-changed', onChanged);
      window.removeEventListener('mender:recordings-lock-changed', onChanged);
    };
  }, [profile?.uid]);

  const isDark = themeMode === 'dark' || Boolean(privateData?.darkMode);

  // Search filtering logic across ALL Mender entities
  const q = searchQuery.trim().toLowerCase();

  const allCombinedChats = Array.from(
    new Map([...chats, ...publicChannelsAndGroups].map(c => [c.chatId, c])).values()
  );

  const matchedUsers = q
    ? usersDirectory.filter(
        u =>
          !isUserBlocked(u.uid) &&
          (u.displayName.toLowerCase().includes(q) ||
            u.username.toLowerCase().includes(q) ||
            (u.bio && u.bio.toLowerCase().includes(q)))
      )
    : [];

  const matchedDirectAndMessages = q
    ? allCombinedChats.filter(
        c =>
          c.type === 'direct' &&
          (c.name.toLowerCase().includes(q) ||
            (c.lastMessageText && c.lastMessageText.toLowerCase().includes(q)))
      )
    : [];

  const matchedMessagesInActiveChat = q
    ? messages.filter(m => m.content && m.content.toLowerCase().includes(q))
    : [];

  const matchedCommunities = q
    ? allCombinedChats.filter(
        c =>
          c.type === 'group' &&
          (c.name.toLowerCase().includes(q) ||
            (c.description && c.description.toLowerCase().includes(q)))
      )
    : [];

  const matchedOfficialCommunity =
    q &&
    ('mender'.includes(q) ||
      'официальное сообщество'.includes(q) ||
      'новости'.includes(q) ||
      'обновления'.includes(q));

  const matchedChannels = q
    ? allCombinedChats.filter(
        c =>
          c.type === 'channel' &&
          (c.name.toLowerCase().includes(q) ||
            (c.description && c.description.toLowerCase().includes(q)))
      )
    : [];

  const matchedPosts = q
    ? posts.filter(
        p =>
          !isUserBlocked(p.authorId) &&
          (p.content?.toLowerCase().includes(q) ||
            p.authorName?.toLowerCase().includes(q) ||
            p.authorUsername?.toLowerCase().includes(q))
      )
    : [];

  const matchedVideos = q
    ? allAccessibleVideos.filter(
        v =>
          !isUserBlocked(v.authorId) &&
          (v.title.toLowerCase().includes(q) ||
            v.description?.toLowerCase().includes(q) ||
            v.authorName.toLowerCase().includes(q) ||
            v.hashtags?.some(tag => tag.toLowerCase().includes(q)))
      )
    : [];

  const matchedRecordingsFolder =
    q !== '' &&
    [
      'запис',
      'папка записей',
      'диктофон',
      'звонк',
      'звонок',
      'аудиозап',
      'видеозап',
      'экран',
      'record',
    ].some(kw => kw.includes(q) || q.includes(kw));

  const matchedSavedRecordings =
    q !== '' && recordingsLockMode === 'none'
      ? unlockedRecordings.filter(
          r =>
            r.title.toLowerCase().includes(q) ||
            (r.peerName && r.peerName.toLowerCase().includes(q)) ||
            (r.source === 'call' && 'звонок'.includes(q)) ||
            (r.source === 'manual' && 'диктофон'.includes(q))
        )
      : [];

  const likedPostsList = posts.filter(p => Boolean(postLikesByMe[p.postId]));

  const openOfficialCommunity = () => {
    try {
      sessionStorage.setItem('mender_open_official_community', '1');
    } catch {
      // ignore
    }
    setActiveTab('channels');
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('mender:open-official-community'));
    }, 30);
  };

  const openChannelsWithFilter = (filter: 'all' | 'groups' | 'channels') => {
    try {
      sessionStorage.setItem('mender_channels_filter', filter);
    } catch {
      // ignore
    }
    setActiveTab('channels');
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('mender:channels-filter', { detail: filter }));
    }, 30);
  };

  const openSettingsSection = (
    target: 'profile' | 'settings' | 'appearance' | 'buttons' | 'chat_folders' | 'password_2fa'
  ) => {
    try {
      sessionStorage.setItem('mender_pending_settings_section', target);
    } catch {
      // ignore
    }
    setActiveTab('settings');
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('mender:profile-section', { detail: target }));
    }, 30);
  };

  const openProfileFolder = (folderId: string) => {
    try {
      sessionStorage.setItem('mender_pending_profile_folder', folderId);
    } catch {
      // ignore
    }
    setActiveTab('settings');
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('mender:open-profile-folder', { detail: folderId }));
    }, 30);
  };

  // Sub-view: CONTACTS (👤 Контакты)
  if (subSection === 'contacts') {
    const cq = contactsFilter.trim().toLowerCase();
    const contactsList = usersDirectory.filter(
      u =>
        u.uid !== profile?.uid &&
        !isUserBlocked(u.uid) &&
        (!cq ||
          u.displayName.toLowerCase().includes(cq) ||
          u.username.toLowerCase().includes(cq))
    );

    return (
      <div
        {...pullHandlers}
        className={`flex-1 p-3 sm:p-6 overflow-y-auto select-none transition-colors ${
          isDark ? 'bg-[#18191A] text-[#E1E3E6]' : 'bg-[#EDEEF0] text-[#19191A]'
        }`}
      >
        <div className="max-w-3xl mx-auto space-y-4">
          <PullToRefreshBanner
            pullDistance={pullDistance}
            isPullRefreshing={isPullRefreshing}
            pullJustUpdated={pullJustUpdated}
          />
          <div
            className={`rounded-2xl border p-4 flex items-center justify-between gap-3 shadow-xs ${
              isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
            }`}
          >
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSubSection('hub')}
                className={`p-2 rounded-xl cursor-pointer transition-colors ${
                  isDark
                    ? 'bg-[#2C2D30] hover:bg-[#3A3B3E] text-[#E1E3E6]'
                    : 'bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#19191A]'
                }`}
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h1 className="text-base sm:text-lg font-bold">Контакты и люди</h1>
                <p className="text-xs text-[#818C99]">
                  Пользователи Mender ({contactsList.length})
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCreateChatModalType('direct')}
              className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Найти по @username</span>
            </button>
          </div>

          <div
            className={`rounded-2xl border p-3.5 shadow-xs ${
              isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
            }`}
          >
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-[#818C99] absolute left-3.5" />
              <input
                type="text"
                value={contactsFilter}
                onChange={e => setContactsFilter(e.target.value)}
                placeholder="Поиск контактов по имени или @username..."
                className="v7-input pl-9 text-xs"
              />
            </div>
          </div>

          {contactsList.length === 0 ? (
            <div
              className={`rounded-2xl border p-8 text-center space-y-2 ${
                isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
              }`}
            >
              <UserCheck className="w-10 h-10 text-[#0077FF]/60 mx-auto" />
              <div className="text-sm font-bold">Контакты не найдены</div>
              <p className="text-xs text-[#818C99]">
                Нажмите «Найти по @username», чтобы начать диалог с любым пользователем Mender.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {contactsList.map(user => {
                const subscribed = isSubscribed(user.uid);
                return (
                  <div
                    key={user.uid}
                    className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 shadow-xs ${
                      isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
                    }`}
                  >
                    <div
                      onClick={() => openUserProfile(user)}
                      className="flex items-center gap-3 min-w-0 cursor-pointer group"
                    >
                      <img
                        src={user.avatarUrl}
                        alt={user.displayName}
                        className="w-11 h-11 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-[#2A5885] group-hover:underline truncate">
                          {user.displayName}
                        </div>
                        <div className="text-xs text-[#818C99] truncate">@{user.username}</div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleSubscription(user.uid, 'user')}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          isDark
                            ? 'bg-[#2C2D30] hover:bg-[#3A3B3E] text-[#E1E3E6]'
                            : 'bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#2C3138]'
                        }`}
                        title={subscribed ? 'Вы подписаны' : 'Подписаться'}
                      >
                        {subscribed ? 'Подписка ✓' : '+ Подписаться'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await startDirectChatWithUser(user);
                          setActiveTab('chats');
                        }}
                        className="p-2 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white cursor-pointer"
                        title="Написать сообщение"
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {createChatModalType && (
          <CreateGroupModal
            defaultType={createChatModalType}
            onClose={() => setCreateChatModalType(null)}
          />
        )}
      </div>
    );
  }

  // Sub-view: FAVORITES (⭐ Избранное)
  if (subSection === 'favorites') {
    return (
      <div
        {...pullHandlers}
        className={`flex-1 p-3 sm:p-6 overflow-y-auto select-none transition-colors ${
          isDark ? 'bg-[#18191A] text-[#E1E3E6]' : 'bg-[#EDEEF0] text-[#19191A]'
        }`}
      >
        <div className="max-w-3xl mx-auto space-y-4">
          <PullToRefreshBanner
            pullDistance={pullDistance}
            isPullRefreshing={isPullRefreshing}
            pullJustUpdated={pullJustUpdated}
          />
          <div
            className={`rounded-2xl border p-4 space-y-3 shadow-xs ${
              isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSubSection('hub')}
                  className={`p-2 rounded-xl cursor-pointer transition-colors ${
                    isDark
                      ? 'bg-[#2C2D30] hover:bg-[#3A3B3E] text-[#E1E3E6]'
                      : 'bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#19191A]'
                  }`}
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div>
                  <h1 className="text-base sm:text-lg font-bold">Избранное</h1>
                  <p className="text-xs text-[#818C99]">
                    Понравившиеся записи, плейлисты видео и папки профиля
                  </p>
                </div>
              </div>
            </div>

            <div
              className={`flex items-center gap-1.5 p-1 rounded-xl ${
                isDark ? 'bg-[#1C1D21]' : 'bg-[#F0F2F5]'
              }`}
            >
              <button
                type="button"
                onClick={() => setFavoritesTab('posts')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  favoritesTab === 'posts'
                    ? isDark
                      ? 'bg-[#2C2D30] text-[#4DA3FF] shadow-xs'
                      : 'bg-white text-[#0077FF] shadow-xs'
                    : 'text-[#818C99] hover:text-[#19191A]'
                }`}
              >
                Публикации ({likedPostsList.length})
              </button>
              <button
                type="button"
                onClick={() => setFavoritesTab('videos')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  favoritesTab === 'videos'
                    ? isDark
                      ? 'bg-[#2C2D30] text-[#4DA3FF] shadow-xs'
                      : 'bg-white text-[#0077FF] shadow-xs'
                    : 'text-[#818C99] hover:text-[#19191A]'
                }`}
              >
                Плейлисты ({myPlaylists.length})
              </button>
              <button
                type="button"
                onClick={() => setFavoritesTab('folders')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  favoritesTab === 'folders'
                    ? isDark
                      ? 'bg-[#2C2D30] text-[#4DA3FF] shadow-xs'
                      : 'bg-white text-[#0077FF] shadow-xs'
                    : 'text-[#818C99] hover:text-[#19191A]'
                }`}
              >
                Папки ({myProfileFolders.length})
              </button>
            </div>
          </div>

          {favoritesTab === 'posts' && (
            <div className="space-y-3">
              {likedPostsList.length === 0 ? (
                <div
                  className={`rounded-2xl border p-8 text-center space-y-2 ${
                    isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
                  }`}
                >
                  <Heart className="w-10 h-10 text-[#E64646]/60 mx-auto" />
                  <div className="text-sm font-bold">В избранном пока нет публикаций</div>
                  <p className="text-xs text-[#818C99]">
                    Отмечайте понравившиеся записи сердечком в ленте «Новости», и они появятся здесь.
                  </p>
                </div>
              ) : (
                likedPostsList.map(post => (
                  <div
                    key={post.postId}
                    className={`rounded-2xl border p-4 space-y-3 shadow-xs ${
                      isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div
                        onClick={() => openUserProfile(post.authorId)}
                        className="flex items-center gap-2.5 cursor-pointer"
                      >
                        <img
                          src={post.authorAvatar}
                          alt={post.authorName}
                          className="w-9 h-9 rounded-full object-cover"
                        />
                        <div>
                          <div className="text-sm font-bold text-[#2A5885]">{post.authorName}</div>
                          <div className="text-[11px] text-[#818C99]">@{post.authorUsername}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleLikePost(post)}
                        className="px-3 py-1.5 rounded-full bg-[#FFEAEA] text-[#E64646] text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Heart className="w-3.5 h-3.5 fill-current" />
                        <span>{post.likesCount}</span>
                      </button>
                    </div>
                    {post.content && (
                      <p className="text-sm whitespace-pre-wrap">{post.content}</p>
                    )}
                    <PostMediaViewer post={post} />
                  </div>
                ))
              )}
            </div>
          )}

          {favoritesTab === 'videos' && (
            <div className="space-y-3">
              {myPlaylists.length === 0 ? (
                <div
                  className={`rounded-2xl border p-8 text-center space-y-3 ${
                    isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
                  }`}
                >
                  <Film className="w-10 h-10 text-[#0077FF]/60 mx-auto" />
                  <div className="text-sm font-bold">У вас пока нет плейлистов</div>
                  <p className="text-xs text-[#818C99]">
                    Сохраняйте интересные видеоролики в плейлисты в разделе Mender Video.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('video')}
                    className="px-4 py-2 rounded-xl bg-[#0077FF] text-white text-xs font-bold cursor-pointer"
                  >
                    Перейти в Mender Video
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {myPlaylists.map(pl => (
                    <div
                      key={pl.playlistId}
                      onClick={() => {
                        setActiveTab('video');
                        setVideoSubView('playlists');
                      }}
                      className={`rounded-2xl border p-4 flex items-center justify-between gap-3 cursor-pointer hover:border-[#0077FF]/40 transition-colors ${
                        isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-bold">{pl.title}</div>
                        <div className="text-xs text-[#818C99] mt-0.5">
                          Видеороликов: {pl.videoIds.length}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#818C99]" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {favoritesTab === 'folders' && (
            <div className="space-y-3">
              {myProfileFolders.length === 0 ? (
                <div
                  className={`rounded-2xl border p-8 text-center space-y-3 ${
                    isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
                  }`}
                >
                  <Folder className="w-10 h-10 text-[#0077FF]/60 mx-auto" />
                  <div className="text-sm font-bold">Папок пока нет</div>
                  <p className="text-xs text-[#818C99]">
                    Создавайте тематические папки на своей странице профиля.
                  </p>
                  <button
                    type="button"
                    onClick={() => openSettingsSection('profile')}
                    className="px-4 py-2 rounded-xl bg-[#0077FF] text-white text-xs font-bold cursor-pointer"
                  >
                    Открыть профиль
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {myProfileFolders.map(folder => {
                    const liveCount = Array.isArray(folder.postIds)
                      ? folder.postIds.filter(id => posts.some(p => p.postId === id)).length
                      : 0;
                    return (
                      <div
                        key={folder.folderId}
                        onClick={() => openProfileFolder(folder.folderId)}
                        className={`rounded-2xl border p-4 flex items-center justify-between gap-3 cursor-pointer hover:border-[#0077FF]/40 ${
                          isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <Folder className="w-5 h-5 text-[#0077FF]" />
                          <div>
                            <div className="text-sm font-bold">{folder.name}</div>
                            <div className="text-xs text-[#818C99]">
                              Записей: {liveCount}
                            </div>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#818C99]" />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Grouped Mender 8.0 Ecosystem Hub Sections
  const hubGroups: HubSectionGroup[] = [
    {
      id: 'communication',
      title: 'Общение',
      subtitle: 'Личные диалоги, контакты, звонки и сохранённое',
      items: [
        {
          id: 'chats',
          title: 'Чаты',
          subtitle: 'Личные переписки, голосовые и стикеры',
          icon: MessageSquare,
          color: 'bg-[#0077FF]/12 text-[#0077FF]',
          meta: `${chats.filter(c => !c.isArchived).length} активных`,
          onClick: () => setActiveTab('chats'),
        },
        {
          id: 'contacts',
          title: 'Люди и контакты',
          subtitle: 'Пользователи Mender, подписки и быстрые чаты',
          icon: UserCheck,
          color: 'bg-[#06B6D4]/12 text-[#06B6D4]',
          meta: `${usersDirectory.length} чел.`,
          onClick: () => setSubSection('contacts'),
        },
        {
          id: 'calls',
          title: 'Звонки',
          subtitle: 'Аудио- и видеозвонки WebRTC, показ экрана',
          icon: PhoneCall,
          color: 'bg-[#2EA043]/12 text-[#2EA043]',
          meta: callHistory.length > 0 ? `${callHistory.length} в истории` : 'HD-связь',
          onClick: () => setActiveTab('calls'),
        },
        {
          id: 'favorites',
          title: 'Избранное',
          subtitle: 'Сохранённые записи, плейлисты и папки профиля',
          icon: Star,
          color: 'bg-[#F59E0B]/15 text-[#D97706]',
          meta: `${likedPostsList.length} записей`,
          onClick: () => setSubSection('favorites'),
        },
        {
          id: 'recordings_folder',
          title: 'Папка записей',
          subtitle: 'Сохранённые записи звонков и защита паролем',
          icon: FolderLock,
          color: 'bg-[#8B5CF6]/15 text-[#8B5CF6]',
          meta: `${recordingsCount} зап. · ${getRecordingsLockLabel(recordingsLockMode)}`,
          onClick: () => {
            setRecordingsInitialSearch('');
            setShowRecordingsModal(true);
          },
        },
      ],
    },
    {
      id: 'communities',
      title: 'Сообщества',
      subtitle: 'Группы, каналы и новостная лента',
      items: [
        {
          id: 'communities',
          title: 'Группы и сообщества',
          subtitle: 'Открытые и приватные чаты по интересам',
          icon: Users,
          color: 'bg-[#0077FF]/12 text-[#0077FF]',
          meta: 'Группы',
          onClick: () => openChannelsWithFilter('groups'),
        },
        {
          id: 'channels',
          title: 'Каналы',
          subtitle: 'Публичные и авторские ленты новостей',
          icon: Radio,
          color: 'bg-[#F59E0B]/12 text-[#F59E0B]',
          meta: 'Подписки',
          onClick: () => openChannelsWithFilter('channels'),
        },
        {
          id: 'feed',
          title: 'Новостная лента',
          subtitle: 'Посты друзей, фото и обсуждения',
          icon: Newspaper,
          color: 'bg-[#3B82F6]/12 text-[#3B82F6]',
          meta: `${posts.length} публикаций`,
          onClick: () => setActiveTab('feed'),
        },
        {
          id: 'official_mender',
          title: 'Сообщество Mender',
          subtitle: `Официальные новости и релизы (${APP_VERSION_FULL})`,
          icon: Sparkles,
          color: 'bg-[#0077FF]/15 text-[#0077FF]',
          meta: `${OFFICIAL_MENDER_NEWS_POSTS.length} новостей`,
          onClick: openOfficialCommunity,
        },
      ],
    },
    {
      id: 'multimedia',
      title: 'Мультимедиа',
      subtitle: 'Видеоплатформа и музыкальная библиотека',
      items: [
        {
          id: 'video',
          title: 'Mender Видео',
          subtitle: 'Плеер, ролики сообщества и рекомендации',
          icon: Film,
          color: 'bg-[#E64646]/12 text-[#E64646]',
          meta: `${publicVideos.length + myVideos.length} видео`,
          onClick: () => setActiveTab('video'),
        },
        {
          id: 'music',
          title: 'Mender Музыка',
          subtitle: 'Треки, альбомы, плейлисты и загрузка аудио',
          icon: Music,
          color: 'bg-[#8B5CF6]/12 text-[#8B5CF6]',
          meta: `${musicTracks.length} треков`,
          onClick: () => setActiveTab('music'),
        },
        {
          id: 'video_studio',
          title: 'Видеостудия',
          subtitle: 'Загрузка роликов и статистика просмотров',
          icon: BarChart3,
          color: 'bg-[#10B981]/12 text-[#10B981]',
          meta: 'Для авторов',
          onClick: () => {
            setActiveTab('video');
            setVideoSubView('analytics');
          },
        },
      ],
    },
    {
      id: 'tools',
      title: 'Инструменты',
      subtitle: 'Поиск, связка устройств и модули экосистемы 8.0',
      items: [
        {
          id: 'search',
          title: 'Глобальный поиск',
          subtitle: 'Люди, диалоги, группы, посты и видео',
          icon: Search,
          color: 'bg-[#0077FF]/12 text-[#0077FF]',
          meta: 'Быстрый переход',
          onClick: () => {
            searchInputRef.current?.focus();
          },
        },
        {
          id: 'qr_link',
          title: 'Подключить ПК (QR)',
          subtitle: 'Безопасный вход на компьютер по QR-коду',
          icon: QrCode,
          color: 'bg-[#0077FF]/12 text-[#0077FF]',
          meta: 'Сканер QR',
          onClick: () => setShowQrScannerModal(true),
        },
        {
          id: 'connector_sync',
          title: 'Подключалка и автосинхронизация',
          subtitle: 'Автоматическое сохранение чатов, папок, ленты и статуса сети',
          icon: RefreshCw,
          color: isOnline
            ? 'bg-[#4BB34B]/14 text-[#2E7D32]'
            : 'bg-[#F59E0B]/14 text-[#D97706]',
          meta: isAutoSyncing
            ? 'Синхронизация…'
            : !isOnline
            ? 'Офлайн'
            : autoSyncEnabled
            ? 'Авто · Онлайн'
            : 'Вручную',
          badge: pendingOutboxCount > 0 ? String(pendingOutboxCount) : undefined,
          onClick: () => window.dispatchEvent(new CustomEvent('mender:open-connector')),
        },
        {
          id: 'notes_8',
          title: 'Заметки',
          subtitle: 'Личные облачные заметки и быстрые списки',
          icon: FileText,
          color: 'bg-[#F59E0B]/12 text-[#D97706]',
          meta: 'Mender 8.0',
          badge: 'Скоро',
          onClick: () =>
            setUpcomingNotice('Раздел «Заметки» появится в ближайшем обновлении Mender 8.0.'),
        },
        {
          id: 'drive_8',
          title: 'Mender Диск',
          subtitle: 'Удобное хранилище файлов и документов из чатов',
          icon: HardDrive,
          color: 'bg-[#0EA5E9]/12 text-[#0EA5E9]',
          meta: 'Mender 8.0',
          badge: 'Скоро',
          onClick: () =>
            setUpcomingNotice('Раздел «Mender Диск» появится в ближайшем обновлении Mender 8.0.'),
        },
        {
          id: 'ai_8',
          title: 'AI-помощник',
          subtitle: 'Сводки обсуждений и умный поиск по переписке',
          icon: Bot,
          color: 'bg-[#8B5CF6]/12 text-[#8B5CF6]',
          meta: 'Mender 8.0',
          badge: 'Скоро',
          onClick: () =>
            setUpcomingNotice('Раздел «AI-помощник» появится в ближайшем обновлении Mender 8.0.'),
        },
      ],
    },
    {
      id: 'settings',
      title: 'Настройки',
      subtitle: 'Профиль, безопасность, темы и оформление',
      items: [
        {
          id: 'profile',
          title: 'Моя страница',
          subtitle: 'Профиль, папки записей и статус в сети',
          icon: User,
          color: 'bg-[#0077FF]/12 text-[#0077FF]',
          meta: `@${profile?.username || 'user'}`,
          onClick: () => openSettingsSection('profile'),
        },
        {
          id: 'settings',
          title: 'Настройки и 2FA',
          subtitle: 'Защитный 6-код, устройства, приватность и звук',
          icon: Settings,
          color: 'bg-[#64748B]/12 text-[#475569]',
          meta: APP_VERSION_FULL,
          onClick: () => openSettingsSection('settings'),
        },
        {
          id: 'wallpapers',
          title: 'Темы и оформление',
          subtitle: 'Светлая, тёмная тема, обои чатов и APK',
          icon: Smartphone,
          color: 'bg-[#EC4899]/12 text-[#EC4899]',
          meta: `APK ${APK_SIZE_LABEL}`,
          onClick: () => {
            window.dispatchEvent(new CustomEvent('mender:open-wallpapers'));
          },
        },
        {
          id: 'chat_folders_hub',
          title: 'Папки с чатами',
          subtitle: 'Создавайте папки и группируйте чаты по темам',
          icon: Folder,
          color: 'bg-[#0EA5E9]/12 text-[#0EA5E9]',
          meta: chatFolders.length > 0 ? `${chatFolders.length} папок` : 'Создать папку',
          onClick: () => openSettingsSection('chat_folders'),
        },
        {
          id: 'mobile_nav_editor',
          title: 'Редактор кнопок',
          subtitle: 'Порядок, видимость и стиль кнопок на ПК и телефоне',
          icon: LayoutGrid,
          color: 'bg-[#8B5CF6]/12 text-[#8B5CF6]',
          meta: 'Открыть редактор',
          onClick: () => openSettingsSection('buttons'),
        },
        {
          id: 'network_menu_hub',
          title: 'Сервер, прокси и DNS',
          subtitle: 'Меню выбора подключения (сервер, прокси или DNS)',
          icon: Globe,
          color: 'bg-[#0077FF]/12 text-[#0077FF]',
          meta: 'Открыть меню',
          onClick: () => {
            try {
              sessionStorage.setItem('mender_open_network_menu', '1');
            } catch {
              // ignore
            }
            setActiveTab('settings');
            window.dispatchEvent(new CustomEvent('mender:open-network-menu'));
          },
        },
      ],
    },
  ];

  const searchCategories: { id: SearchCategory; label: string }[] = [
    { id: 'all', label: 'Все' },
    { id: 'people', label: 'Люди' },
    { id: 'chats', label: 'Чаты и сообщения' },
    { id: 'communities', label: 'Группы и сообщества' },
    { id: 'channels', label: 'Каналы' },
    { id: 'posts', label: 'Публикации' },
    { id: 'videos', label: 'Видео' },
    { id: 'recordings', label: 'Записи' },
  ];

  return (
    <div
      {...pullHandlers}
      className={`flex-1 overflow-y-auto px-3 py-3.5 sm:p-5 select-none transition-colors duration-200 ${
        isDark ? 'bg-[#111215] text-[#F2F4F8]' : 'bg-[#F7F9FC] text-[#18191C]'
      }`}
    >
      <div className="max-w-5xl mx-auto space-y-4 pb-8">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
        />
        {/* Clean Profile Header */}
        <div
          className={`rounded-2xl border p-3.5 sm:p-4 flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap ${
            isDark ? 'bg-[#191B1F] border-[#262930]' : 'bg-white border-[#ECEFF4]'
          }`}
        >
          <div
            onClick={() => openSettingsSection('profile')}
            className="flex items-center gap-3 cursor-pointer group min-w-0 flex-1"
          >
            {profile?.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.displayName}
                className="w-12 h-12 rounded-full object-cover shrink-0 transition-transform group-hover:scale-[1.03]"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-[#0077FF] text-white font-bold text-lg flex items-center justify-center shrink-0">
                {profile?.displayName?.charAt(0) || 'M'}
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-[16px] sm:text-lg font-bold tracking-tight group-hover:text-[#0077FF] transition-colors truncate">
                {profile?.displayName || 'Меню Mender'}
              </h1>
              <p className="text-xs text-[#717B8C] dark:text-[#8E96A4] truncate">
                @{profile?.username} <span aria-hidden="true">·</span> {APP_VERSION_FULL}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setShowQrScannerModal(true)}
              className="flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
              title="Сканировать QR-код для входа на компьютере"
            >
              <QrCode className="w-3.5 h-3.5 shrink-0" />
              <span>QR-вход ПК</span>
            </button>
            <button
              type="button"
              onClick={() => openSettingsSection('profile')}
              className={`flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                isDark
                  ? 'bg-[#22252A] hover:bg-[#2C303A] text-[#F2F4F8]'
                  : 'bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#18191C]'
              }`}
            >
              <User className="w-3.5 h-3.5 shrink-0" />
              <span>Профиль</span>
            </button>
          </div>
        </div>

        {upcomingNotice && (
          <div
            className={`rounded-2xl border px-4 py-3 flex items-center justify-between gap-3 text-xs font-semibold ${
              isDark
                ? 'bg-[#1D283A] border-[#2A3F5F] text-[#93C5FD]'
                : 'bg-[#EBF3FF] border-[#C7DFFE] text-[#0057C2]'
            }`}
          >
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>{upcomingNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setUpcomingNotice(null)}
              className="p-1 rounded-lg hover:bg-black/10 cursor-pointer shrink-0"
              aria-label="Закрыть уведомление"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* УНИВЕРСАЛЬНАЯ СТРОКА ПОИСКА В МЕНЮ */}
        <div
          className={`rounded-2xl border p-3.5 sm:p-4 space-y-2.5 ${
            isDark ? 'bg-[#191B1F] border-[#262930]' : 'bg-white border-[#ECEFF4]'
          }`}
        >
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#0077FF] dark:text-[#4DA3FF] absolute left-3.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Поиск по Mender…"
              className="v7-input v7-input-search text-[14px] sm:text-xs py-2.5 rounded-xl"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 p-1 rounded-full text-[#818C99] hover:text-[#18191C] dark:hover:text-white cursor-pointer"
                aria-label="Очистить поиск"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Search Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {searchCategories.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSearchCategory(cat.id)}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  searchCategory === cat.id
                    ? 'bg-[#0077FF] text-white'
                    : isDark
                    ? 'bg-[#22252A] text-[#949CA8] hover:text-[#F2F4F8]'
                    : 'bg-[#F3F5F8] text-[#626D7A] hover:text-[#18191C]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Live Search Results */}
          {q !== '' && (
            <div className="pt-2 border-t border-[#E1E3E6] space-y-4">
              {/* Official Community Match */}
              {(searchCategory === 'all' || searchCategory === 'communities') &&
                matchedOfficialCommunity && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-[#818C99]">Официальное сообщество</div>
                    <div
                      onClick={openOfficialCommunity}
                      className="p-3 rounded-xl bg-[#EBF3FF]/60 border border-[#0077FF]/30 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-[#0077FF] text-white font-black flex items-center justify-center">
                          M
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-bold text-[#2A5885]">
                              Mender — Официальное сообщество
                            </span>
                            <CheckCircle2 className="w-4 h-4 text-[#0077FF]" />
                          </div>
                          <div className="text-xs text-[#5C6470]">
                            @mender_official · Новости и обновления {APP_VERSION_FULL}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#0077FF]" />
                    </div>
                  </div>
                )}

              {/* People */}
              {(searchCategory === 'all' || searchCategory === 'people') &&
                matchedUsers.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-[#818C99]">
                      Люди и контакты ({matchedUsers.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {matchedUsers.map(u => (
                        <div
                          key={u.uid}
                          className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2"
                        >
                          <div
                            onClick={() => openUserProfile(u)}
                            className="flex items-center gap-2.5 min-w-0 cursor-pointer"
                          >
                            <img
                              src={u.avatarUrl}
                              alt={u.displayName}
                              className="w-9 h-9 rounded-full object-cover shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#2A5885] truncate">
                                {u.displayName}
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                @{u.username}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await startDirectChatWithUser(u);
                              setActiveTab('chats');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0077FF] text-white text-xs font-semibold cursor-pointer shrink-0"
                          >
                            Чат
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Direct Chats & Messages */}
              {(searchCategory === 'all' || searchCategory === 'chats') &&
                (matchedDirectAndMessages.length > 0 ||
                  matchedMessagesInActiveChat.length > 0) && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-[#818C99]">
                      Диалоги и сообщения (
                      {matchedDirectAndMessages.length + matchedMessagesInActiveChat.length})
                    </div>
                    <div className="space-y-1.5">
                      {matchedDirectAndMessages.map(chat => (
                        <div
                          key={chat.chatId}
                          onClick={() => {
                            setActiveChatId(chat.chatId);
                            setActiveTab('chats');
                          }}
                          className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center gap-3 cursor-pointer hover:border-[#0077FF]/40"
                        >
                          <img
                            src={chat.avatarUrl}
                            alt={chat.name}
                            className="w-9 h-9 rounded-full object-cover shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold truncate">{chat.name}</div>
                            <div className="text-[11px] text-[#818C99] truncate">
                              {chat.lastMessageText || 'Личный диалог'}
                            </div>
                          </div>
                        </div>
                      ))}
                      {matchedMessagesInActiveChat.slice(0, 5).map(msg => (
                        <div
                          key={msg.messageId}
                          onClick={() => {
                            setActiveChatId(msg.chatId);
                            setActiveTab('chats');
                          }}
                          className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] cursor-pointer hover:border-[#0077FF]/40"
                        >
                          <div className="text-xs font-bold text-[#2A5885]">{msg.senderName}</div>
                          <div className="text-xs text-[#19191A] line-clamp-1">{msg.content}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Communities & Groups */}
              {(searchCategory === 'all' || searchCategory === 'communities') &&
                matchedCommunities.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-[#818C99]">
                      Группы и сообщества ({matchedCommunities.length})
                    </div>
                    <div className="space-y-1.5">
                      {matchedCommunities.map(group => (
                        <div
                          key={group.chatId}
                          onClick={() => {
                            setActiveChatId(group.chatId);
                            setActiveTab('chats');
                          }}
                          className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center gap-3 cursor-pointer"
                        >
                          <img
                            src={group.avatarUrl}
                            alt={group.name}
                            className="w-9 h-9 rounded-full object-cover shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold truncate">{group.name}</div>
                            <div className="text-[11px] text-[#818C99] truncate">
                              Группа · {group.membersCount} уч.
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Channels */}
              {(searchCategory === 'all' || searchCategory === 'channels') &&
                matchedChannels.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-[#818C99]">
                      Каналы ({matchedChannels.length})
                    </div>
                    <div className="space-y-1.5">
                      {matchedChannels.map(ch => (
                        <div
                          key={ch.chatId}
                          onClick={() => {
                            setActiveChatId(ch.chatId);
                            setActiveTab('chats');
                          }}
                          className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center gap-3 cursor-pointer"
                        >
                          <img
                            src={ch.avatarUrl}
                            alt={ch.name}
                            className="w-9 h-9 rounded-full object-cover shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold truncate">{ch.name}</div>
                            <div className="text-[11px] text-[#818C99] truncate">
                              Канал · {ch.membersCount} подписчиков
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Posts */}
              {(searchCategory === 'all' || searchCategory === 'posts') &&
                matchedPosts.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-[#818C99]">
                      Публикации ({matchedPosts.length})
                    </div>
                    <div className="space-y-1.5">
                      {matchedPosts.slice(0, 6).map(post => (
                        <div
                          key={post.postId}
                          onClick={() => setActiveTab('feed')}
                          className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] cursor-pointer hover:border-[#0077FF]/40"
                        >
                          <div className="text-xs font-bold text-[#2A5885] mb-1">
                            {post.authorName}
                          </div>
                          <div className="text-xs text-[#19191A] line-clamp-2">
                            {post.content || (post.mediaType === 'video' ? 'Видеозапись' : 'Фотопубликация')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Videos */}
              {(searchCategory === 'all' || searchCategory === 'videos') &&
                matchedVideos.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-[#818C99]">
                      Видеоролики ({matchedVideos.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {matchedVideos.slice(0, 4).map(video => (
                        <VideoCard
                          key={video.videoId}
                          video={video}
                          onSelectVideo={v => {
                            setActiveTab('video');
                            openVideoPlayer(v.videoId);
                          }}
                          onSelectAuthor={() => setActiveTab('video')}
                        />
                      ))}
                    </div>
                  </div>
                )}

              {/* Recordings */}
              {(searchCategory === 'all' || searchCategory === 'recordings') &&
                (matchedRecordingsFolder || matchedSavedRecordings.length > 0) && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-[#818C99]">
                        Папка записей ({recordingsCount})
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRecordingsInitialSearch(
                            matchedSavedRecordings.length > 0 ? searchQuery : ''
                          );
                          setShowRecordingsModal(true);
                        }}
                        className="text-xs font-semibold text-[#0077FF] hover:underline cursor-pointer"
                      >
                        Открыть папку
                      </button>
                    </div>
                    {recordingsLockMode !== 'none' ? (
                      <div
                        onClick={() => {
                          setRecordingsInitialSearch('');
                          setShowRecordingsModal(true);
                        }}
                        className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-3 cursor-pointer hover:border-[#0077FF]/40"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FolderLock className="w-4 h-4 text-[#0077FF] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">
                              Папка записей ({getRecordingsLockLabel(recordingsLockMode)})
                            </div>
                            <div className="text-[11px] text-[#818C99]">
                              Нажмите, чтобы ввести пароль и открыть {recordingsCount} зап.
                            </div>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                      </div>
                    ) : matchedSavedRecordings.length > 0 ? (
                      <div className="space-y-1.5">
                        {matchedSavedRecordings.map(rec => (
                          <div
                            key={rec.id}
                            onClick={() => {
                              setRecordingsInitialSearch(rec.title);
                              setShowRecordingsModal(true);
                            }}
                            className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-3 cursor-pointer hover:border-[#0077FF]/40"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold truncate">{rec.title}</div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                {rec.source === 'call' ? 'Звонок' : 'Диктофон'} ·{' '}
                                {formatRecordingDuration(rec.durationSeconds)} ·{' '}
                                {formatRecordingBytes(rec.sizeBytes)}
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div
                        onClick={() => {
                          setRecordingsInitialSearch('');
                          setShowRecordingsModal(true);
                        }}
                        className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-3 cursor-pointer hover:border-[#0077FF]/40"
                      >
                        <div className="text-xs font-bold">
                          Открыть «Папку записей» ({recordingsCount})
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                      </div>
                    )}
                  </div>
                )}

              {!matchedOfficialCommunity &&
                matchedUsers.length === 0 &&
                matchedDirectAndMessages.length === 0 &&
                matchedMessagesInActiveChat.length === 0 &&
                matchedCommunities.length === 0 &&
                matchedChannels.length === 0 &&
                matchedPosts.length === 0 &&
                matchedVideos.length === 0 &&
                !matchedRecordingsFolder &&
                matchedSavedRecordings.length === 0 && (
                  <div className="py-6 text-center text-xs text-[#818C99]">
                    По запросу «{searchQuery}» ничего не найдено
                  </div>
                )}
            </div>
          )}
        </div>

        {/* 2. РАЗДЕЛЫ MENDER — сгруппированные списки на мобильных и сбалансированная сетка на ПК */}
        <div className="space-y-5">
          {hubGroups.map(group => (
            <section key={group.id} className="space-y-2">
              <div className="flex items-baseline justify-between gap-2 px-1">
                <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[#717B8C] dark:text-[#8E96A4]">
                  {group.title}
                </h2>
                <span className="text-[11px] text-[#8E96A4]/80 truncate hidden sm:inline">
                  {group.subtitle}
                </span>
              </div>

              <div
                className={`rounded-2xl border overflow-hidden divide-y sm:border-0 sm:bg-transparent sm:rounded-none sm:overflow-visible sm:divide-y-0 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:gap-2.5 ${
                  isDark
                    ? 'bg-[#191B1F] border-[#262930] divide-[#23262E]'
                    : 'bg-white border-[#ECEFF4] divide-[#ECEFF4]'
                }`}
              >
                {group.items.map(card => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={card.onClick}
                      className={`w-full min-h-[56px] px-3.5 py-2.5 text-left flex items-center gap-3 cursor-pointer transition-colors sm:rounded-2xl sm:border sm:p-3.5 ${
                        isDark
                          ? 'hover:bg-[#1E2128] sm:bg-[#191B1F] sm:hover:bg-[#20232B] sm:border-[#262930]'
                          : 'hover:bg-[#F7F9FC] sm:bg-white sm:hover:border-[#0077FF]/35 sm:border-[#ECEFF4]'
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${card.color}`}
                      >
                        <Icon className="w-[18px] h-[18px]" />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[14px] font-semibold leading-snug truncate">
                            {card.title}
                          </span>
                          {card.badge && (
                            <span className="text-[10px] font-semibold text-[#0077FF] dark:text-[#4DA3FF] shrink-0">
                              {card.badge}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#717B8C] dark:text-[#8E96A4] truncate">
                          {card.meta || card.subtitle}
                        </div>
                      </div>

                      <ChevronRight className="w-4 h-4 text-[#8E96A4]/60 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>

      {createChatModalType && (
        <CreateGroupModal
          defaultType={createChatModalType}
          onClose={() => setCreateChatModalType(null)}
        />
      )}

      {showQrScannerModal && (
        <QrLinkScannerModal onClose={() => setShowQrScannerModal(false)} />
      )}

      <RecordingsFolderModal
        open={showRecordingsModal}
        onClose={() => setShowRecordingsModal(false)}
        initialSearchQuery={recordingsInitialSearch}
        onOpenAccountPasswordSettings={() => {
          try {
            sessionStorage.setItem('mender_pending_settings_section', 'password_2fa');
          } catch {
            // ignore
          }
          setActiveTab('settings');
          window.setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('mender:profile-section', { detail: 'password_2fa' })
            );
          }, 30);
        }}
      />
    </div>
  );
};

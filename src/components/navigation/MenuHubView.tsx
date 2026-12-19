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
  Moon,
  LayoutGrid,
  RefreshCw,
  Globe,
} from 'lucide-react';
import {
  APP_VERSION_FULL,
  APP_BUILD_NUMBER,
  APK_SIZE_LABEL,
  OFFICIAL_MENDER_NEWS_POSTS,
} from '../../version';
import { PostMediaViewer } from '../feed/PostMediaViewer';
import { VideoCard } from '../video/VideoCard';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { QrLinkScannerModal } from '../auth/QrLinkScannerModal';
import { Toggle } from '../common/Toggle';

type MenuSubSection = 'hub' | 'contacts' | 'favorites';
type SearchCategory =
  | 'all'
  | 'people'
  | 'chats'
  | 'communities'
  | 'channels'
  | 'posts'
  | 'videos';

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
    setThemeMode,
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
  const [upcomingNotice, setUpcomingNotice] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const { pullDistance, isPullRefreshing, pullJustUpdated, pullHandlers } = usePullToRefresh(() =>
    refreshPageDataNow({ force: true })
  );

  useEffect(() => {
    void refreshPageDataNow();
  }, [refreshPageDataNow]);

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
                  {myProfileFolders.map(folder => (
                    <div
                      key={folder.folderId}
                      onClick={() => openSettingsSection('profile')}
                      className={`rounded-2xl border p-4 flex items-center justify-between gap-3 cursor-pointer hover:border-[#0077FF]/40 ${
                        isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <Folder className="w-5 h-5 text-[#0077FF]" />
                        <div>
                          <div className="text-sm font-bold">{folder.name}</div>
                          <div className="text-xs text-[#818C99]">
                            Записей: {folder.postIds?.length || 0}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#818C99]" />
                    </div>
                  ))}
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
  ];

  return (
    <div
      {...pullHandlers}
      className={`flex-1 overflow-y-auto p-3 sm:p-6 select-none transition-colors duration-200 ${
        isDark ? 'bg-[#18191A] text-[#E1E3E6]' : 'bg-[#EDEEF0] text-[#19191A]'
      }`}
    >
      <div className="max-w-5xl mx-auto space-y-5 pb-8">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
        />
        {/* Top Profile & Quick Status Banner */}
        <div
          className={`rounded-2xl border p-4 flex items-center justify-between gap-3 flex-wrap shadow-xs ${
            isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
          }`}
        >
          <div
            onClick={() => openSettingsSection('profile')}
            className="flex items-center gap-3.5 cursor-pointer group min-w-0"
          >
            {profile?.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.displayName}
                className="w-12 h-12 rounded-2xl object-cover border border-[#E1E3E6] shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-[#0077FF] text-white font-bold text-lg flex items-center justify-center shrink-0">
                {profile?.displayName?.charAt(0) || 'M'}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-bold group-hover:text-[#0077FF] transition-colors truncate">
                  Меню Mender
                </h1>
                <span className="text-xs text-[#818C99]">·</span>
                <span className="text-xs font-semibold text-[#0077FF]">
                  {APP_VERSION_FULL} #{APP_BUILD_NUMBER}
                </span>
              </div>
              <p className="text-xs text-[#818C99] truncate">
                {profile?.displayName} (@{profile?.username}) — экосистема и глобальный поиск
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div
              onClick={() => setThemeMode(themeMode === 'dark' ? 'light' : 'dark')}
              className={`px-2.5 py-1.5 rounded-xl border flex items-center gap-2 cursor-pointer transition-colors ${
                isDark
                  ? 'bg-[#2C2D30] border-[#3A3B3E] text-[#E1E3E6]'
                  : 'bg-[#F5F6F8] border-[#E1E3E6] text-[#2C3138]'
              }`}
              title="Переключить тёмную тему"
            >
              <Moon className="w-3.5 h-3.5 text-[#0077FF]" />
              <span className="text-xs font-semibold hidden sm:inline">Тема</span>
              <div onClick={e => e.stopPropagation()} className="flex items-center">
                <Toggle
                  size="sm"
                  checked={themeMode === 'dark'}
                  ariaLabel="Тёмная тема"
                  onChange={enabled => setThemeMode(enabled ? 'dark' : 'light')}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowQrScannerModal(true)}
              className="px-3 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              title="Сканировать QR-код для входа на компьютере"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">QR-вход ПК</span>
            </button>
            <button
              type="button"
              onClick={() => openSettingsSection('profile')}
              className="px-3 py-1.5 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <User className="w-3.5 h-3.5" />
              <span>Моя страница</span>
            </button>
            <button
              type="button"
              onClick={() => openSettingsSection('settings')}
              className={`p-2 rounded-xl border cursor-pointer transition-colors ${
                isDark
                  ? 'bg-[#2C2D30] border-[#3A3B3E] text-[#E1E3E6]'
                  : 'bg-[#F5F6F8] border-[#E1E3E6] text-[#2C3138] hover:bg-[#EAECEF]'
              }`}
              title="Настройки"
            >
              <Settings className="w-4 h-4" />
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
          className={`rounded-2xl border p-4 space-y-3 shadow-xs ${
            isDark ? 'bg-[#242526] border-[#363738]' : 'bg-white border-[#E1E3E6]'
          }`}
        >
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#0077FF] absolute left-3.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Поиск людей, сообщений, групп, сообществ, каналов, публикаций и видео..."
              className="v7-input pl-10 pr-9 text-xs sm:text-sm py-2.5"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 p-1 rounded-full text-[#818C99] hover:text-[#19191A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Search Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {searchCategories.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSearchCategory(cat.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  searchCategory === cat.id
                    ? 'bg-[#0077FF] text-white'
                    : isDark
                    ? 'bg-[#2C2D30] text-[#A0A4AB] hover:text-white'
                    : 'bg-[#F0F2F5] text-[#5C6470] hover:text-[#19191A]'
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

              {!matchedOfficialCommunity &&
                matchedUsers.length === 0 &&
                matchedDirectAndMessages.length === 0 &&
                matchedMessagesInActiveChat.length === 0 &&
                matchedCommunities.length === 0 &&
                matchedChannels.length === 0 &&
                matchedPosts.length === 0 &&
                matchedVideos.length === 0 && (
                  <div className="py-6 text-center text-xs text-[#818C99]">
                    По запросу «{searchQuery}» ничего не найдено
                  </div>
                )}
            </div>
          )}
        </div>

        {/* 2. СТРУКТУРИРОВАННЫЕ РАЗДЕЛЫ ЭКОСИСТЕМЫ MENDER 8.0 */}
        <div className="space-y-5">
          {hubGroups.map(group => (
            <section key={group.id} className="space-y-2.5">
              <div className="flex items-baseline justify-between gap-2 px-1">
                <div>
                  <h2 className="text-sm font-bold">{group.title}</h2>
                  <p className="text-[11px] text-[#818C99]">{group.subtitle}</p>
                </div>
                <span className="text-[11px] font-medium text-[#818C99] tabular-nums">
                  {group.items.length}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3">
                {group.items.map(card => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={card.onClick}
                      className={`p-3.5 sm:p-4 rounded-2xl border text-left flex flex-col justify-between gap-3 transition-all cursor-pointer active:scale-[0.98] shadow-xs ${
                        isDark
                          ? 'bg-[#242526] hover:bg-[#2C2D30] border-[#363738]'
                          : 'bg-white hover:bg-[#F9FAFC] border-[#E1E3E6] hover:border-[#0077FF]/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <div
                          className={`w-10 h-10 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center shrink-0 ${card.color}`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>

                        {card.badge ? (
                          <span className="px-2 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold shrink-0">
                            {card.badge}
                          </span>
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0 mt-1" />
                        )}
                      </div>

                      <div className="space-y-1 w-full">
                        <div className="text-sm font-bold leading-snug truncate">{card.title}</div>
                        <div className="text-[11px] text-[#818C99] line-clamp-2 leading-relaxed">
                          {card.subtitle}
                        </div>
                        <div className="pt-1 text-[10px] font-semibold text-[#0077FF] truncate">
                          {card.meta}
                        </div>
                      </div>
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
    </div>
  );
};

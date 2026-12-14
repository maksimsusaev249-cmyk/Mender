import React, { useMemo, useState, useEffect } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import {
  Search,
  UserPlus,
  UserCheck,
  UserX,
  Clock,
  MessageSquare,
  Phone,
  Check,
  Users,
  X,
  Lock,
  SlidersHorizontal,
  RotateCcw,
} from 'lucide-react';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { Avatar } from '../common/Avatar';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import { PullToRefreshBanner } from '../common/PullToRefreshBanner';
import { FriendRequest, UserPublic } from '../../types';

type PeopleFilter = 'all' | 'friends' | 'followers' | 'incoming' | 'outgoing' | 'online' | 'subscriptions';

export const PeopleView: React.FC = () => {
  const {
    usersDirectory,
    chats,
    openUserProfile,
    startDirectChatWithUser,
    startCall,
    refreshPageDataNow,
  } = useChat();
  const {
    pullDistance,
    isPullRefreshing,
    pullJustUpdated,
    bindPullToRefresh,
  } = usePullToRefresh(refreshPageDataNow);

  useEffect(() => {
    void refreshPageDataNow({ force: true });
  }, [refreshPageDataNow]);
  const {
    profile,
    isUserBlocked,
    isSubscribed,
    toggleSubscription,
    incomingFriendRequests,
    incomingFollowers,
    outgoingFriendRequests,
    friendsUids,
    getFriendStatus,
    sendFriendRequest,
    acceptFriendRequest,
    subscribeBackAndBefriend,
    declineFriendRequest,
    cancelFriendRequest,
    removeFriend,
  } = useAuth();

  const [queryText, setQueryText] = useState('');
  const [filter, setFilter] = useState<PeopleFilter>('all');
  const [showFindModal, setShowFindModal] = useState(false);
  const [showFiltersModal, setShowFiltersModal] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [relationshipMode, setRelationshipMode] = useState<'friends' | 'subscribers'>(() => {
    try {
      return localStorage.getItem('mender_relationship_mode') === 'subscribers'
        ? 'subscribers'
        : 'friends';
    } catch {
      return 'friends';
    }
  });

  useEffect(() => {
    const syncMode = () => {
      try {
        setRelationshipMode(
          localStorage.getItem('mender_relationship_mode') === 'subscribers'
            ? 'subscribers'
            : 'friends'
        );
      } catch {
        // ignore
      }
    };
    window.addEventListener('mender:relationship-mode-changed', syncMode);
    return () => window.removeEventListener('mender:relationship-mode-changed', syncMode);
  }, []);

  const normalizedQuery = queryText.trim().toLowerCase();
  const friendsSet = useMemo(() => new Set(friendsUids), [friendsUids]);

  const allPeople = useMemo(() => {
    const seenUids = new Set<string>();
    return usersDirectory
      .filter(u => {
        if (!u.uid || u.uid === profile?.uid || isUserBlocked(u.uid)) return false;
        if (seenUids.has(u.uid)) return false;
        seenUids.add(u.uid);
        return true;
      })
      .sort((a, b) => {
        const aFriend = friendsSet.has(a.uid) ? 1 : 0;
        const bFriend = friendsSet.has(b.uid) ? 1 : 0;
        if (aFriend !== bFriend) return bFriend - aFriend;
        const aOnline = a.status === 'online' && a.privacyLastSeen !== 'nobody' ? 1 : 0;
        const bOnline = b.status === 'online' && b.privacyLastSeen !== 'nobody' ? 1 : 0;
        if (aOnline !== bOnline) return bOnline - aOnline;
        return a.displayName.localeCompare(b.displayName, 'ru');
      });
  }, [usersDirectory, profile?.uid, isUserBlocked, friendsSet]);

  const counts = useMemo(() => {
    const online = allPeople.filter(
      u => u.status === 'online' && u.privacyLastSeen !== 'nobody'
    ).length;
    const friends = allPeople.filter(u => friendsSet.has(u.uid)).length;
    const subscriptions = allPeople.filter(u => isSubscribed(u.uid)).length;
    return {
      all: allPeople.length,
      friends,
      followers: incomingFollowers.length,
      incoming: incomingFriendRequests.length,
      outgoing: outgoingFriendRequests.length,
      online,
      subscriptions,
    };
  }, [
    allPeople,
    friendsSet,
    incomingFollowers.length,
    incomingFriendRequests.length,
    outgoingFriendRequests.length,
    isSubscribed,
  ]);

  const filteredIncoming = useMemo(() => {
    return incomingFriendRequests.filter(req => {
      if (!normalizedQuery) return true;
      return (
        req.fromName.toLowerCase().includes(normalizedQuery) ||
        req.fromUsername.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [incomingFriendRequests, normalizedQuery]);

  const filteredFollowers = useMemo(() => {
    return incomingFollowers.filter(req => {
      if (!normalizedQuery) return true;
      return (
        req.fromName.toLowerCase().includes(normalizedQuery) ||
        req.fromUsername.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [incomingFollowers, normalizedQuery]);

  const filteredOutgoing = useMemo(() => {
    return outgoingFriendRequests.filter(req => {
      if (!normalizedQuery) return true;
      return (
        req.toName.toLowerCase().includes(normalizedQuery) ||
        req.toUsername.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [outgoingFriendRequests, normalizedQuery]);

  const filteredPeople = useMemo(() => {
    return allPeople.filter(u => {
      if (filter === 'friends') {
        if (!friendsSet.has(u.uid)) return false;
      } else if (filter === 'online') {
        if (!(u.status === 'online' && u.privacyLastSeen !== 'nobody')) return false;
      } else if (filter === 'subscriptions') {
        if (!isSubscribed(u.uid)) return false;
      }

      if (!normalizedQuery) return true;
      return (
        u.displayName.toLowerCase().includes(normalizedQuery) ||
        u.username.toLowerCase().includes(normalizedQuery) ||
        (u.bio && u.bio.toLowerCase().includes(normalizedQuery))
      );
    });
  }, [allPeople, filter, normalizedQuery, friendsSet, isSubscribed]);

  const handleCallPerson = async (person: UserPublic) => {
    setActionError(null);
    try {
      const chatId = await startDirectChatWithUser(person);
      const existingChat = chats.find(c => c.chatId === chatId) || {
        chatId,
        type: 'direct' as const,
        visibility: 'private' as const,
        name: person.displayName,
        description: '',
        avatarUrl: person.avatarUrl,
        ownerId: profile?.uid || '',
        peerUserId: person.uid,
        membersCount: 2,
        lastMessageText: '',
        lastMessageType: 'text' as const,
        lastMessageSenderId: profile?.uid || '',
      };
      await startCall('audio', existingChat);
    } catch (err: any) {
      setActionError(err?.message || 'Не удалось начать звонок.');
    }
  };

  const runFriendAction = async (targetUid: string, fn: () => Promise<void>) => {
    setBusyUid(targetUid);
    try {
      await fn();
    } finally {
      setBusyUid(null);
    }
  };

  const hasActiveFilters = filter !== 'all' || normalizedQuery.length > 0;

  const activeFilterName =
    filter === 'friends'
      ? 'Друзья'
      : filter === 'followers'
      ? 'Подписчики'
      : filter === 'incoming'
      ? 'Входящие заявки'
      : filter === 'outgoing'
      ? 'Исходящие заявки'
      : filter === 'online'
      ? 'В сети'
      : filter === 'subscriptions'
      ? 'Подписки'
      : 'Все';

  const renderFriendRequestRow = (
    req: FriendRequest,
    direction: 'incoming' | 'outgoing' | 'follower'
  ) => {
    const peerUid = direction === 'outgoing' ? req.toUid : req.fromUid;
    const peerName = direction === 'outgoing' ? req.toName : req.fromName;
    const peerUsername = direction === 'outgoing' ? req.toUsername : req.fromUsername;
    const peerAvatar = direction === 'outgoing' ? req.toAvatar : req.fromAvatar;
    const peerDirObj = usersDirectory.find(u => u.uid === peerUid);
    const isBusy = busyUid === peerUid;
    const isAlreadyDeclined = req.status === 'declined';

    return (
      <div
        key={req.requestId}
        className="bg-white border border-[#E1E3E6] rounded-2xl p-4 shadow-xs flex flex-col justify-between gap-3"
      >
        <div
          onClick={() => openUserProfile(peerDirObj || peerUid)}
          role="button"
          tabIndex={0}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openUserProfile(peerDirObj || peerUid);
            }
          }}
          className="flex items-center gap-3.5 min-w-0 cursor-pointer group"
        >
          <Avatar
            src={peerDirObj?.avatarUrl || peerAvatar}
            name={peerName}
            className="w-12 h-12 rounded-full shrink-0 border border-[#E1E3E6]"
          />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-[#19191A] group-hover:text-[#0077FF] truncate transition-colors">
              {peerDirObj?.displayName || peerName}
            </div>
            <div className="text-xs text-[#818C99] truncate mt-0.5">
              @{peerDirObj?.username || peerUsername} ·{' '}
              <span className="text-[#0077FF] font-medium">
                {direction === 'outgoing'
                  ? 'Заявка отправлена'
                  : isAlreadyDeclined
                  ? 'Подписчик'
                  : 'Подписан · хочет в друзья'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {direction === 'incoming' || direction === 'follower' ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => runFriendAction(peerUid, () => subscribeBackAndBefriend(req))}
                className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                title="Подписаться в ответ и стать друзьями"
              >
                <Check className="w-4 h-4 shrink-0" />
                <span>{direction === 'follower' ? 'Стать другом' : 'Принять в друзья'}</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  runFriendAction(peerUid, () =>
                    declineFriendRequest(req, isAlreadyDeclined)
                  )
                }
                className="min-h-[38px] px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#FFEAEA] hover:text-[#E64646] disabled:opacity-60 text-[#656565] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                title={
                  isAlreadyDeclined
                    ? 'Удалить из подписчиков'
                    : 'Отклонить заявку и оставить в подписчиках'
                }
              >
                <UserX className="w-4 h-4 shrink-0" />
                <span>{isAlreadyDeclined ? 'Убрать' : 'Отклонить'}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => runFriendAction(peerUid, () => cancelFriendRequest(req))}
              className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#FFEAEA] hover:text-[#E64646] disabled:opacity-60 text-[#656565] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4 shrink-0" />
              <span>Отменить заявку</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      {...bindPullToRefresh}
      className="flex-1 bg-[#EDEEF0] overflow-y-auto px-3 py-4 sm:p-5 select-none text-[#19191A] transition-colors duration-200"
    >
      <div className="max-w-4xl mx-auto space-y-4 pb-8">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
          label="Обновляем список…"
        />

        {/* Clean Uncluttered Header & Search Bar */}
        <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-3 min-w-0">
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h1 className="text-lg font-bold tracking-tight text-[#19191A] truncate">
                Люди и друзья
              </h1>
              <span className="text-xs text-[#818C99] font-medium tabular-nums truncate">
                · {counts.friends} друзей
                {counts.online > 0 ? ` · в сети ${counts.online}` : ''}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowFindModal(true)}
              className="px-4 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-xs"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Найти по @username</span>
              <span className="sm:hidden">Найти</span>
            </button>
          </div>

          {/* Search Input + Filter Button */}
          <div className="flex items-center gap-2.5 min-w-0 w-full">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#818C99] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={queryText}
                onChange={e => setQueryText(e.target.value)}
                placeholder="Имя, @username или описание профиля…"
                className="v7-input v7-input-search py-3 pl-10 pr-9 text-xs rounded-xl"
              />
              {queryText && (
                <button
                  type="button"
                  onClick={() => setQueryText('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-[#818C99] hover:text-[#19191A] cursor-pointer"
                  title="Очистить поиск"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowFiltersModal(true)}
              className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
                hasActiveFilters
                  ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                  : 'bg-[#F0F2F5] hover:bg-[#E4E6EB] border-[#E1E3E6] text-[#19191A]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              <span>Фильтры</span>
              {hasActiveFilters && (
                <span className="w-2 h-2 rounded-full bg-[#0077FF]" />
              )}
            </button>
          </div>

          {/* Quick Tabs Row */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
            {[
              { id: 'all', label: `Все (${counts.all})` },
              { id: 'friends', label: `Друзья (${counts.friends})` },
              { id: 'followers', label: `Подписчики (${counts.followers})` },
              { id: 'incoming', label: `Заявки (${counts.incoming})` },
              { id: 'outgoing', label: `Исходящие (${counts.outgoing})` },
              { id: 'online', label: `В сети (${counts.online})` },
              { id: 'subscriptions', label: `Мои подписки (${counts.subscriptions})` },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id as PeopleFilter)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors border ${
                  filter === tab.id
                    ? 'bg-[#0077FF] border-[#0077FF] text-white shadow-2xs'
                    : 'bg-[#F0F2F5] hover:bg-[#E4E6EB] border-transparent text-[#505965]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Active Filters Pill Bar */}
          {hasActiveFilters && (
            <div className="flex items-center gap-2 pt-1 flex-wrap text-xs">
              <span className="text-[#818C99]">Фильтр:</span>
              {filter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EBF3FF] text-[#0077FF] font-medium">
                  {activeFilterName}
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className="hover:opacity-75"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              {queryText && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EBF3FF] text-[#0077FF] font-medium">
                  «{queryText}»
                  <button
                    type="button"
                    onClick={() => setQueryText('')}
                    className="hover:opacity-75"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setQueryText('');
                }}
                className="text-[#818C99] hover:text-[#19191A] underline text-[11px] ml-1 cursor-pointer"
              >
                Сбросить всё
              </button>
            </div>
          )}
        </div>

        {actionError && (
          <div className="p-3.5 rounded-2xl bg-[#FFEAEA] border border-[#FFCCCC] text-xs text-[#E64646] font-medium flex items-center justify-between gap-2">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-[#E64646] hover:text-red-800 font-bold cursor-pointer"
              aria-label="Закрыть ошибку"
            >
              ✕
            </button>
          </div>
        )}

        {/* Followers View */}
        {filter === 'followers' ? (
          filteredFollowers.length === 0 ? (
            <div className="bg-white border border-[#E1E3E6] rounded-2xl p-8 text-center space-y-2.5 shadow-xs">
              <div className="w-12 h-12 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                <Users className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-[#19191A]">Пока нет подписчиков</div>
              <p className="text-xs text-[#818C99]">
                Пользователи, которые подписались на вас или отправили заявку, появятся здесь — вы сможете в любой момент принять их в друзья.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredFollowers.map(req => renderFriendRequestRow(req, 'follower'))}
            </div>
          )
        ) : filter === 'incoming' ? (
          filteredIncoming.length === 0 ? (
            <div className="bg-white border border-[#E1E3E6] rounded-2xl p-8 text-center space-y-2.5 shadow-xs">
              <div className="w-12 h-12 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                <UserPlus className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-[#19191A]">Нет входящих заявок в друзья</div>
              <p className="text-xs text-[#818C99]">
                Новые заявки от пользователей появятся здесь автоматически.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredIncoming.map(req => renderFriendRequestRow(req, 'incoming'))}
            </div>
          )
        ) : filter === 'outgoing' ? (
          filteredOutgoing.length === 0 ? (
            <div className="bg-white border border-[#E1E3E6] rounded-2xl p-8 text-center space-y-2.5 shadow-xs">
              <div className="w-12 h-12 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                <Clock className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-[#19191A]">Нет исходящих заявок</div>
              <p className="text-xs text-[#818C99]">
                Отправленные вами приглашения в друзья отображаются в этом разделе.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredOutgoing.map(req => renderFriendRequestRow(req, 'outgoing'))}
            </div>
          )
        ) : filteredPeople.length === 0 ? (
          <div className="bg-white border border-[#E1E3E6] rounded-2xl p-8 text-center space-y-3 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
              <Users className="w-6 h-6" />
            </div>
            <div className="text-sm font-bold text-[#19191A]">
              {normalizedQuery
                ? 'Никого не найдено'
                : filter === 'friends'
                ? 'У вас пока нет добавленных друзей'
                : filter === 'online'
                ? 'Сейчас никого нет в сети'
                : filter === 'subscriptions'
                ? 'У вас пока нет подписок'
                : 'Список людей пока пуст'}
            </div>
            <p className="text-xs text-[#818C99] max-w-sm mx-auto leading-relaxed">
              {normalizedQuery
                ? `По запросу «${queryText.trim()}» пользователи не найдены. Попробуйте найти человека напрямую по @username.`
                : filter === 'friends'
                ? 'Откройте вкладку «Все» и отправьте заявку в друзья нужным пользователям.'
                : filter === 'subscriptions'
                ? 'Подпишитесь на интересных людей, чтобы следить за их записями.'
                : 'Добавьте собеседника по @username или электронной почте, чтобы начать общение.'}
            </p>
            <button
              type="button"
              onClick={() => {
                if (filter !== 'all' && !normalizedQuery) {
                  setFilter('all');
                } else {
                  setShowFindModal(true);
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4.5 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer transition-colors shadow-xs"
            >
              <UserPlus className="w-4 h-4" />
              <span>
                {filter !== 'all' && !normalizedQuery ? 'Показать всех людей' : 'Найти по @username'}
              </span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredPeople.map(person => {
              const isOnline = person.status === 'online' && person.privacyLastSeen !== 'nobody';
              const subscribed = isSubscribed(person.uid);
              const friendStatus = getFriendStatus(person.uid);
              const isBusy = busyUid === person.uid;
              const statusText =
                person.privacyLastSeen === 'nobody'
                  ? 'статус скрыт'
                  : isOnline
                  ? 'в сети'
                  : 'недавно';

              return (
                <div
                  key={person.uid}
                  className="bg-white border border-[#E1E3E6] rounded-2xl p-4 shadow-xs flex flex-col justify-between gap-3.5 transition-all hover:border-[#0077FF]/40"
                >
                  {/* Person Identity Row */}
                  <div
                    onClick={() => openUserProfile(person)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openUserProfile(person);
                      }
                    }}
                    className="flex items-start gap-3.5 min-w-0 cursor-pointer group"
                  >
                    <div className="relative shrink-0">
                      <Avatar
                        src={person.avatarUrl}
                        name={person.displayName}
                        className="w-12 h-12 rounded-full border border-[#E1E3E6]"
                      />
                      {isOnline && (
                        <span
                          className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-[#4BB34B] ring-2 ring-white"
                          title="В сети"
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-bold text-[#19191A] group-hover:text-[#0077FF] truncate transition-colors">
                          {person.displayName}
                        </span>
                        {person.isPrivateAccount && (
                          <Lock
                            className="w-3.5 h-3.5 text-[#818C99] shrink-0"
                            aria-label="Личный аккаунт"
                          />
                        )}
                        {friendStatus === 'friends' && (
                          <span className="text-[11px] font-semibold text-[#4BB34B] shrink-0">
                            · Друг
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-[#818C99] truncate mt-0.5">
                        <span className="truncate font-medium text-[#0077FF]">@{person.username}</span>
                        <span aria-hidden="true">·</span>
                        <span className={isOnline ? 'text-[#4BB34B] font-semibold shrink-0' : 'shrink-0'}>
                          {statusText}
                        </span>
                      </div>
                      {person.bio && (
                        <p className="text-xs text-[#19191A]/80 mt-1 line-clamp-1 break-words">
                          {person.bio}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Single-Line Actions */}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        void startDirectChatWithUser(person).catch((err: any) => {
                          setActionError(err?.message || 'Не удалось начать переписку.');
                        });
                      }}
                      className="flex-1 min-h-[36px] px-3 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shadow-2xs"
                    >
                      <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                      <span>Написать</span>
                    </button>

                    {friendStatus === 'friends' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runFriendAction(person.uid, () => removeFriend(person.uid))}
                        className="min-h-[36px] px-3 py-2 rounded-xl bg-emerald-50 hover:bg-red-50 text-emerald-700 hover:text-red-600 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap border border-emerald-200"
                        title="В друзьях (нажмите, чтобы удалить из друзей)"
                      >
                        <UserCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>В друзьях</span>
                      </button>
                    ) : friendStatus === 'incoming_pending' || friendStatus === 'declined' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runFriendAction(person.uid, () => subscribeBackAndBefriend(person))
                        }
                        className="min-h-[36px] px-3 py-2 rounded-xl bg-[#EBF3FF] text-[#0077FF] hover:bg-[#DCEBFF] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap border border-[#B8D9FF]"
                        title="Пользователь подписался на вас — нажмите, чтобы стать друзьями"
                      >
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Стать другом</span>
                      </button>
                    ) : friendStatus === 'outgoing_pending' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runFriendAction(person.uid, () => cancelFriendRequest(person.uid))}
                        className="min-h-[36px] px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#656565] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap border border-[#E1E3E6]"
                        title="Нажмите, чтобы отменить заявку / отписаться"
                      >
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {(person.relationshipMode || relationshipMode) === 'subscribers'
                            ? 'Вы подписаны'
                            : 'Заявка'}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runFriendAction(person.uid, async () => {
                            await subscribeBackAndBefriend(person);
                          })
                        }
                        className="min-h-[36px] px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#EBF3FF] hover:text-[#0077FF] text-[#19191A] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap border border-[#E1E3E6]"
                      >
                        <UserPlus className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {(person.relationshipMode || relationshipMode) === 'subscribers'
                            ? 'Подписаться'
                            : 'В друзья'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCallPerson(person)}
                      className="min-h-[36px] min-w-[36px] px-2.5 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] border border-[#E1E3E6] text-[#0077FF] flex items-center justify-center cursor-pointer transition-colors shrink-0"
                      title={`Позвонить ${person.displayName}`}
                      aria-label={`Позвонить ${person.displayName}`}
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showFindModal && (
        <CreateGroupModal
          defaultType="direct"
          onClose={() => setShowFindModal(false)}
        />
      )}

      {/* Filter Modal / Dialog for People */}
      {showFiltersModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowFiltersModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-hidden flex flex-col text-[#19191A]"
          >
            <div className="px-5 py-4 border-b border-[#E1E3E6] flex items-center justify-between bg-[#F7F8FA]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center">
                  <SlidersHorizontal className="w-4.5 h-4.5" />
                </div>
                <h3 className="text-sm font-bold text-[#19191A]">Фильтры списка людей</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFiltersModal(false)}
                className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 overflow-y-auto max-h-[75vh]">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-[#818C99]">Категория отображения</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'all', label: `Все (${counts.all})` },
                    { id: 'friends', label: `Друзья (${counts.friends})` },
                    { id: 'followers', label: `Подписчики (${counts.followers})` },
                    { id: 'incoming', label: `Входящие (${counts.incoming})` },
                    { id: 'outgoing', label: `Исходящие (${counts.outgoing})` },
                    { id: 'online', label: `В сети (${counts.online})` },
                    { id: 'subscriptions', label: `Подписки (${counts.subscriptions})` },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id as PeopleFilter)}
                      className={`py-2.5 px-3 rounded-xl text-xs font-semibold border text-left transition-all cursor-pointer ${
                        filter === item.id
                          ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                          : 'bg-white border-[#E1E3E6] text-[#656565] hover:border-[#818C99]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setShowFiltersModal(false);
                }}
                className="text-xs font-semibold text-[#818C99] hover:text-[#19191A] cursor-pointer"
              >
                Сбросить
              </button>
              <button
                type="button"
                onClick={() => setShowFiltersModal(false)}
                className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
              >
                Применить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

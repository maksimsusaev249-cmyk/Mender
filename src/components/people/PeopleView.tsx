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
        className="px-3.5 py-3 md:bg-white md:dark:bg-[#191B1F] md:border md:border-[#ECEFF4] md:dark:border-[#262930] md:rounded-2xl flex items-center justify-between gap-3 transition-colors hover:bg-[#F7F9FC]/70 md:hover:border-[#0077FF]/30"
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
          className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer group"
        >
          <Avatar
            src={peerDirObj?.avatarUrl || peerAvatar}
            name={peerName}
            className="w-11 h-11 rounded-full shrink-0"
          />
          <div className="flex-1 min-w-0">
            <div className="text-[14px] font-semibold text-[#18191C] dark:text-[#F2F4F8] group-hover:text-[#0077FF] truncate transition-colors">
              {peerDirObj?.displayName || peerName}
            </div>
            <div className="text-xs text-[#717B8C] dark:text-[#8E96A4] truncate mt-0.5">
              @{peerDirObj?.username || peerUsername} ·{' '}
              <span className="text-[#0077FF] dark:text-[#4DA3FF] font-medium">
                {direction === 'outgoing'
                  ? 'Заявка отправлена'
                  : isAlreadyDeclined
                  ? 'Подписчик'
                  : 'Хочет в друзья'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {direction === 'incoming' || direction === 'follower' ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => runFriendAction(peerUid, () => subscribeBackAndBefriend(req))}
                className="min-h-[38px] px-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                title={direction === 'follower' ? 'Стать другом' : 'Принять в друзья'}
              >
                <Check className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">
                  {direction === 'follower' ? 'Стать другом' : 'Принять'}
                </span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  runFriendAction(peerUid, () =>
                    declineFriendRequest(req, isAlreadyDeclined)
                  )
                }
                className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl bg-[#F3F5F8] dark:bg-[#22252A] hover:bg-[#FFEAEA] hover:text-[#E64646] disabled:opacity-60 text-[#717B8C] dark:text-[#949CA8] text-xs font-semibold flex items-center justify-center cursor-pointer transition-colors"
                title={
                  isAlreadyDeclined
                    ? 'Удалить из подписчиков'
                    : 'Отклонить заявку и оставить в подписчиках'
                }
                aria-label={isAlreadyDeclined ? 'Убрать' : 'Отклонить'}
              >
                <UserX className="w-4 h-4 shrink-0" />
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => runFriendAction(peerUid, () => cancelFriendRequest(req))}
              className="min-h-[38px] px-3 rounded-xl bg-[#F3F5F8] dark:bg-[#22252A] hover:bg-[#FFEAEA] hover:text-[#E64646] disabled:opacity-60 text-[#717B8C] dark:text-[#949CA8] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
              title="Отменить заявку"
            >
              <X className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Отменить</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      {...bindPullToRefresh}
      className="flex-1 bg-[#F7F9FC] dark:bg-[#111215] overflow-y-auto px-3 py-3.5 sm:p-5 select-none text-[#18191C] dark:text-[#F2F4F8] transition-colors duration-200"
    >
      <div className="max-w-4xl mx-auto space-y-3.5 pb-8">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
          label="Обновляем список…"
        />

        {/* Clean Uncluttered Header & Search */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 px-0.5 min-w-0">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 min-w-0">
                <h1 className="text-xl font-bold tracking-tight text-[#18191C] dark:text-[#F2F4F8] whitespace-nowrap">
                  Люди
                </h1>
                <span className="text-xs text-[#717B8C] dark:text-[#8E96A4] font-medium tabular-nums truncate">
                  {counts.friends} друзей
                  {counts.online > 0 ? ` · ${counts.online} в сети` : ''}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowFindModal(true)}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 active:scale-[0.98]"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Найти по @username</span>
              <span className="sm:hidden">Найти</span>
            </button>
          </div>

          {/* Search Input + Filter Button */}
          <div className="flex items-center gap-2 min-w-0 w-full">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#818C99] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={queryText}
                onChange={e => setQueryText(e.target.value)}
                placeholder="Имя или @username…"
                className="v7-input v7-input-search py-2.5 text-[14px] sm:text-xs rounded-xl bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930]"
              />
              {queryText && (
                <button
                  type="button"
                  onClick={() => setQueryText('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-[#818C99] hover:text-[#18191C] dark:hover:text-white cursor-pointer"
                  title="Очистить поиск"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowFiltersModal(true)}
              className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                hasActiveFilters
                  ? 'bg-[#EBF3FF] dark:bg-[#0077FF]/18 border-[#0077FF]/40 text-[#0077FF] dark:text-[#4DA3FF]'
                  : 'bg-white dark:bg-[#191B1F] hover:bg-[#F3F5F8] dark:hover:bg-[#22252A] border-[#ECEFF4] dark:border-[#262930] text-[#18191C] dark:text-[#F2F4F8]'
              }`}
              aria-label="Фильтры"
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Фильтры</span>
              {hasActiveFilters && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#0077FF]" />
              )}
            </button>
          </div>

          {/* Flat Underline Tabs */}
          <div className="flex items-center gap-4 sm:gap-5 border-b border-[#ECEFF4] dark:border-[#262930] overflow-x-auto no-scrollbar px-0.5">
            {[
              { id: 'all', label: 'Все', count: counts.all },
              { id: 'friends', label: 'Друзья', count: counts.friends },
              { id: 'followers', label: 'Подписчики', count: counts.followers },
              { id: 'incoming', label: 'Заявки', count: counts.incoming },
              { id: 'outgoing', label: 'Исходящие', count: counts.outgoing },
              { id: 'online', label: 'В сети', count: counts.online },
              { id: 'subscriptions', label: 'Подписки', count: counts.subscriptions },
            ].map(tab => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id as PeopleFilter)}
                  className={`relative min-h-[40px] pb-2.5 pt-1 text-[13px] sm:text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'text-[#0077FF] dark:text-[#4DA3FF]'
                      : 'text-[#717B8C] dark:text-[#8E96A4] hover:text-[#18191C] dark:hover:text-[#F2F4F8]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      active
                        ? 'text-[#0077FF] dark:text-[#4DA3FF]'
                        : 'text-[#8E96A4]/80'
                    }`}
                  >
                    {tab.count}
                  </span>
                  {active && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[#0077FF] dark:bg-[#4DA3FF]" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Active Filters Pill Bar */}
          {hasActiveFilters && (
            <div className="flex items-center gap-2 flex-wrap text-xs px-0.5">
              <span className="text-[#717B8C]">Фильтр:</span>
              {filter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EBF3FF] dark:bg-[#0077FF]/18 text-[#0077FF] dark:text-[#4DA3FF] font-medium">
                  {activeFilterName}
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className="hover:opacity-75 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              {queryText && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EBF3FF] dark:bg-[#0077FF]/18 text-[#0077FF] dark:text-[#4DA3FF] font-medium">
                  «{queryText}»
                  <button
                    type="button"
                    onClick={() => setQueryText('')}
                    className="hover:opacity-75 cursor-pointer"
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
                className="text-[#717B8C] hover:text-[#18191C] dark:hover:text-white underline text-[11px] ml-1 cursor-pointer"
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
            <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl p-8 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] dark:bg-[#0077FF]/18 text-[#0077FF] dark:text-[#4DA3FF] flex items-center justify-center mx-auto">
                <Users className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-[#18191C] dark:text-[#F2F4F8]">
                Пока нет подписчиков
              </div>
              <p className="text-xs text-[#717B8C] dark:text-[#8E96A4] max-w-sm mx-auto leading-relaxed">
                Пользователи, которые подписались на вас или отправили заявку, появятся здесь.
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl divide-y divide-[#ECEFF4] dark:divide-[#23262E] overflow-hidden md:bg-transparent md:dark:bg-transparent md:border-0 md:rounded-none md:divide-y-0 md:overflow-visible md:grid md:grid-cols-2 md:gap-2.5">
              {filteredFollowers.map(req => renderFriendRequestRow(req, 'follower'))}
            </div>
          )
        ) : filter === 'incoming' ? (
          filteredIncoming.length === 0 ? (
            <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl p-8 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] dark:bg-[#0077FF]/18 text-[#0077FF] dark:text-[#4DA3FF] flex items-center justify-center mx-auto">
                <UserPlus className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-[#18191C] dark:text-[#F2F4F8]">
                Нет входящих заявок
              </div>
              <p className="text-xs text-[#717B8C] dark:text-[#8E96A4]">
                Новые заявки в друзья появятся здесь автоматически.
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl divide-y divide-[#ECEFF4] dark:divide-[#23262E] overflow-hidden md:bg-transparent md:dark:bg-transparent md:border-0 md:rounded-none md:divide-y-0 md:overflow-visible md:grid md:grid-cols-2 md:gap-2.5">
              {filteredIncoming.map(req => renderFriendRequestRow(req, 'incoming'))}
            </div>
          )
        ) : filter === 'outgoing' ? (
          filteredOutgoing.length === 0 ? (
            <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl p-8 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] dark:bg-[#0077FF]/18 text-[#0077FF] dark:text-[#4DA3FF] flex items-center justify-center mx-auto">
                <Clock className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-[#18191C] dark:text-[#F2F4F8]">
                Нет исходящих заявок
              </div>
              <p className="text-xs text-[#717B8C] dark:text-[#8E96A4]">
                Отправленные вами приглашения в друзья отображаются в этом разделе.
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl divide-y divide-[#ECEFF4] dark:divide-[#23262E] overflow-hidden md:bg-transparent md:dark:bg-transparent md:border-0 md:rounded-none md:divide-y-0 md:overflow-visible md:grid md:grid-cols-2 md:gap-2.5">
              {filteredOutgoing.map(req => renderFriendRequestRow(req, 'outgoing'))}
            </div>
          )
        ) : filteredPeople.length === 0 ? (
          <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl p-8 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] dark:bg-[#0077FF]/18 text-[#0077FF] dark:text-[#4DA3FF] flex items-center justify-center mx-auto">
              <Users className="w-5 h-5" />
            </div>
            <div className="text-sm font-semibold text-[#18191C] dark:text-[#F2F4F8]">
              {normalizedQuery
                ? 'Никого не найдено'
                : filter === 'friends'
                ? 'У вас пока нет друзей'
                : filter === 'online'
                ? 'Сейчас никого нет в сети'
                : filter === 'subscriptions'
                ? 'У вас пока нет подписок'
                : 'Список людей пока пуст'}
            </div>
            <p className="text-xs text-[#717B8C] dark:text-[#8E96A4] max-w-sm mx-auto leading-relaxed">
              {normalizedQuery
                ? `По запросу «${queryText.trim()}» пользователи не найдены. Попробуйте поиск по @username.`
                : filter === 'friends'
                ? 'Откройте вкладку «Все» и отправьте заявку нужным пользователям.'
                : filter === 'subscriptions'
                ? 'Подпишитесь на интересных людей, чтобы следить за их записями.'
                : 'Добавьте собеседника по @username или email, чтобы начать общение.'}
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
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>
                {filter !== 'all' && !normalizedQuery ? 'Показать всех людей' : 'Найти по @username'}
              </span>
            </button>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl divide-y divide-[#ECEFF4] dark:divide-[#23262E] overflow-hidden md:bg-transparent md:dark:bg-transparent md:border-0 md:rounded-none md:divide-y-0 md:overflow-visible md:grid md:grid-cols-2 md:gap-2.5">
            {filteredPeople.map(person => {
              const isOnline = person.status === 'online' && person.privacyLastSeen !== 'nobody';
              const friendStatus = getFriendStatus(person.uid);
              const isBusy = busyUid === person.uid;
              const statusText =
                person.privacyLastSeen === 'nobody'
                  ? 'скрыт'
                  : isOnline
                  ? 'в сети'
                  : 'недавно';

              return (
                <div
                  key={person.uid}
                  className="px-3.5 py-3 md:bg-white md:dark:bg-[#191B1F] md:border md:border-[#ECEFF4] md:dark:border-[#262930] md:rounded-2xl flex items-center justify-between gap-2.5 transition-colors hover:bg-[#F7F9FC]/80 dark:hover:bg-[#1E2128] md:hover:border-[#0077FF]/35"
                >
                  {/* Person Identity */}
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
                    className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer group"
                  >
                    <div className="relative shrink-0">
                      <Avatar
                        src={person.avatarUrl}
                        name={person.displayName}
                        className="w-11 h-11 rounded-full"
                      />
                      {isOnline && (
                        <span
                          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#34C759] ring-2 ring-white dark:ring-[#191B1F]"
                          title="В сети"
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[14px] font-semibold text-[#18191C] dark:text-[#F2F4F8] group-hover:text-[#0077FF] dark:group-hover:text-[#4DA3FF] truncate transition-colors">
                          {person.displayName}
                        </span>
                        {person.isPrivateAccount && (
                          <Lock
                            className="w-3 h-3 text-[#8E96A4] shrink-0"
                            aria-label="Личный аккаунт"
                          />
                        )}
                        {friendStatus === 'friends' && (
                          <span className="text-[11px] font-medium text-[#34C759] shrink-0">
                            · друг
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 text-xs text-[#717B8C] dark:text-[#8E96A4] truncate mt-0.5">
                        <span className="truncate text-[#0077FF] dark:text-[#4DA3FF]">
                          @{person.username}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={isOnline ? 'text-[#34C759] font-medium shrink-0' : 'shrink-0'}>
                          {statusText}
                        </span>
                      </div>
                      {person.bio && (
                        <p className="text-[11.5px] text-[#717B8C] dark:text-[#8E96A4] mt-0.5 line-clamp-1 break-words">
                          {person.bio}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Compact Single-Line Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        void startDirectChatWithUser(person).catch((err: any) => {
                          setActionError(err?.message || 'Не удалось начать переписку.');
                        });
                      }}
                      className="min-h-[38px] min-w-[38px] px-2.5 sm:px-3 rounded-xl bg-[#EBF3FF] dark:bg-[#0077FF]/18 hover:bg-[#0077FF] text-[#0077FF] dark:text-[#4DA3FF] hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                      title={`Написать ${person.displayName}`}
                      aria-label={`Написать ${person.displayName}`}
                    >
                      <MessageSquare className="w-4 h-4 shrink-0" />
                      <span className="hidden sm:inline">Чат</span>
                    </button>

                    {friendStatus === 'friends' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runFriendAction(person.uid, () => removeFriend(person.uid))}
                        className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl bg-emerald-500/12 hover:bg-red-500/15 text-emerald-600 dark:text-emerald-400 hover:text-red-500 text-xs font-semibold flex items-center justify-center cursor-pointer transition-colors"
                        title="В друзьях (нажмите, чтобы удалить из друзей)"
                        aria-label="Удалить из друзей"
                      >
                        <UserCheck className="w-4 h-4 shrink-0" />
                      </button>
                    ) : friendStatus === 'incoming_pending' || friendStatus === 'declined' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runFriendAction(person.uid, () => subscribeBackAndBefriend(person))
                        }
                        className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center cursor-pointer transition-colors"
                        title="Принять заявку и стать друзьями"
                        aria-label="Стать другом"
                      >
                        <Check className="w-4 h-4 shrink-0" />
                      </button>
                    ) : friendStatus === 'outgoing_pending' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runFriendAction(person.uid, () => cancelFriendRequest(person.uid))}
                        className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl bg-[#F3F5F8] dark:bg-[#22252A] hover:bg-[#FFEAEA] hover:text-[#E64646] text-[#717B8C] dark:text-[#949CA8] text-xs font-semibold flex items-center justify-center cursor-pointer transition-colors"
                        title="Заявка отправлена (нажмите, чтобы отменить)"
                        aria-label="Отменить заявку"
                      >
                        <Clock className="w-4 h-4 shrink-0" />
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
                        className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl bg-[#F3F5F8] dark:bg-[#22252A] hover:bg-[#EBF3FF] dark:hover:bg-[#0077FF]/18 hover:text-[#0077FF] dark:hover:text-[#4DA3FF] text-[#18191C] dark:text-[#E2E8F0] text-xs font-semibold flex items-center justify-center cursor-pointer transition-colors"
                        title={
                          (person.relationshipMode || relationshipMode) === 'subscribers'
                            ? 'Подписаться'
                            : 'Добавить в друзья'
                        }
                        aria-label={
                          (person.relationshipMode || relationshipMode) === 'subscribers'
                            ? 'Подписаться'
                            : 'Добавить в друзья'
                        }
                      >
                        <UserPlus className="w-4 h-4 shrink-0" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCallPerson(person)}
                      className="min-h-[38px] min-w-[38px] rounded-xl bg-[#F3F5F8] dark:bg-[#22252A] hover:bg-[#E9EDF3] dark:hover:bg-[#2C303A] text-[#717B8C] hover:text-[#0077FF] dark:text-[#949CA8] dark:hover:text-[#4DA3FF] flex items-center justify-center cursor-pointer transition-colors shrink-0"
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

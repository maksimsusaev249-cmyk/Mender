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
} from 'lucide-react';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { Avatar } from '../common/Avatar';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import { PullToRefreshBanner } from '../common/PullToRefreshBanner';
import { FriendRequest, UserPublic } from '../../types';

type PeopleFilter = 'all' | 'friends' | 'incoming' | 'outgoing' | 'online' | 'subscriptions';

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
    void refreshPageDataNow();
  }, [refreshPageDataNow]);
  const {
    profile,
    isUserBlocked,
    isSubscribed,
    toggleSubscription,
    incomingFriendRequests,
    outgoingFriendRequests,
    friendsUids,
    getFriendStatus,
    sendFriendRequest,
    acceptFriendRequest,
    declineFriendRequest,
    cancelFriendRequest,
    removeFriend,
  } = useAuth();

  const [queryText, setQueryText] = useState('');
  const [filter, setFilter] = useState<PeopleFilter>('all');
  const [showFindModal, setShowFindModal] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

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
      incoming: incomingFriendRequests.length,
      outgoing: outgoingFriendRequests.length,
      online,
      subscriptions,
    };
  }, [allPeople, friendsSet, incomingFriendRequests.length, outgoingFriendRequests.length, isSubscribed]);

  const filteredIncoming = useMemo(() => {
    return incomingFriendRequests.filter(req => {
      if (!normalizedQuery) return true;
      return (
        req.fromName.toLowerCase().includes(normalizedQuery) ||
        req.fromUsername.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [incomingFriendRequests, normalizedQuery]);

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
  };

  const runFriendAction = async (targetUid: string, fn: () => Promise<void>) => {
    setBusyUid(targetUid);
    try {
      await fn();
    } finally {
      setBusyUid(null);
    }
  };

  const renderFriendRequestRow = (req: FriendRequest, direction: 'incoming' | 'outgoing') => {
    const peerUid = direction === 'incoming' ? req.fromUid : req.toUid;
    const peerName = direction === 'incoming' ? req.fromName : req.toName;
    const peerUsername = direction === 'incoming' ? req.fromUsername : req.toUsername;
    const peerAvatar = direction === 'incoming' ? req.fromAvatar : req.toAvatar;
    const peerDirObj = usersDirectory.find(u => u.uid === peerUid);
    const isBusy = busyUid === peerUid;

    return (
      <div
        key={req.requestId}
        className="bg-white border border-[#ECEFF4] rounded-2xl p-3.5 shadow-[0_1px_4px_rgba(15,23,42,0.025)] flex flex-col justify-between gap-3"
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
          className="flex items-center gap-3 min-w-0 cursor-pointer group"
        >
          <Avatar
            src={peerDirObj?.avatarUrl || peerAvatar}
            name={peerName}
            className="w-11.5 h-11.5 rounded-full shrink-0"
          />
          <div className="flex-1 min-w-0">
            <div className="text-[14px] font-semibold text-[#18191C] group-hover:text-[#0077FF] truncate transition-colors">
              {peerDirObj?.displayName || peerName}
            </div>
            <div className="text-xs text-[#717B8C] truncate">
              @{peerDirObj?.username || peerUsername} ·{' '}
              <span className="text-[#0077FF] font-medium">
                {direction === 'incoming' ? 'Хочет добавить вас в друзья' : 'Заявка отправлена'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {direction === 'incoming' ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => runFriendAction(peerUid, () => acceptFriendRequest(req))}
                className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>Принять в друзья</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => runFriendAction(peerUid, () => declineFriendRequest(req))}
                className="min-h-[38px] px-3 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#FFEAEA] hover:text-[#E64646] disabled:opacity-60 text-[#505965] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <UserX className="w-3.5 h-3.5 shrink-0" />
                <span>Отклонить</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => runFriendAction(peerUid, () => cancelFriendRequest(req))}
              className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#FFEAEA] hover:text-[#E64646] disabled:opacity-60 text-[#505965] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5 shrink-0" />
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
      className="flex-1 bg-[#F7F9FC] overflow-y-auto px-3 py-3 sm:p-5 select-none text-[#18191C] transition-colors duration-200"
    >
      <div className="max-w-4xl mx-auto space-y-3 pb-4">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
          label="Обновляем список…"
        />
        {/* Header & Search Card */}
        <div className="bg-white border border-[#ECEFF4] rounded-2xl p-3.5 sm:p-4 shadow-[0_1px_6px_rgba(15,23,42,0.03)] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2 min-w-0">
              <h1 className="text-[17px] sm:text-lg font-bold tracking-tight text-[#18191C] whitespace-nowrap">
                Люди и друзья
              </h1>
              <span className="text-xs text-[#717B8C] font-medium tabular-nums whitespace-nowrap">
                · {counts.friends} друзей
                {counts.online > 0 ? ` · в сети ${counts.online}` : ''}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowFindModal(true)}
              className="min-h-[38px] px-3 sm:px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 active:scale-[0.98]"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Найти по @username</span>
              <span className="sm:hidden">Найти</span>
            </button>
          </div>

          {/* Search Input */}
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#717B8C] absolute left-3.5 pointer-events-none" />
            <input
              type="text"
              value={queryText}
              onChange={e => setQueryText(e.target.value)}
              placeholder="Имя, @username или описание профиля…"
              className="w-full bg-[#F3F5F8] focus:bg-white border border-transparent focus:border-[#0077FF]/45 rounded-xl py-2.5 pl-10 pr-9 text-[15px] sm:text-xs text-[#18191C] placeholder-[#828C9D] focus:outline-none focus:ring-2 focus:ring-[#0077FF]/10 transition-all"
            />
            {queryText && (
              <button
                type="button"
                onClick={() => setQueryText('')}
                className="absolute right-2 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#717B8C] hover:text-[#18191C] cursor-pointer"
                title="Очистить поиск"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Segmented Filter Tabs */}
          <div className="flex bg-[#F3F5F8] p-0.5 rounded-xl gap-0.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all', label: 'Все', count: counts.all },
                { id: 'friends', label: 'Друзья', count: counts.friends },
                { id: 'incoming', label: 'Входящие', count: counts.incoming, alert: counts.incoming > 0 },
                { id: 'outgoing', label: 'Исходящие', count: counts.outgoing },
                { id: 'online', label: 'В сети', count: counts.online },
                { id: 'subscriptions', label: 'Подписки', count: counts.subscriptions },
              ] as const
            ).map(tab => {
              const isActive = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[34px] py-1.5 px-3 text-xs font-medium rounded-[10px] transition-all cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 shrink-0 ${
                    isActive
                      ? 'bg-white text-[#0077FF] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                      : 'text-[#717B8C] hover:text-[#18191C]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      'alert' in tab && tab.alert
                        ? 'px-1.5 py-0.2 rounded-full bg-[#0077FF] text-white font-bold'
                        : isActive
                        ? 'text-[#0077FF]'
                        : 'text-[#717B8C]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {actionError && (
          <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium flex items-center justify-between gap-2">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-red-500 hover:text-red-700 font-bold cursor-pointer"
              aria-label="Закрыть ошибку"
            >
              ✕
            </button>
          </div>
        )}

        {/* Incoming Requests View */}
        {filter === 'incoming' ? (
          filteredIncoming.length === 0 ? (
            <div className="bg-white border border-[#ECEFF4] rounded-2xl p-6 sm:p-8 text-center space-y-2 shadow-[0_1px_4px_rgba(15,23,42,0.025)]">
              <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                <UserPlus className="w-5 h-5" />
              </div>
              <div className="text-sm font-bold text-[#18191C]">Нет входящих заявок в друзья</div>
              <p className="text-xs text-[#717B8C]">
                Новые заявки с сайта, Android и Windows Desktop появятся здесь автоматически.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
              {filteredIncoming.map(req => renderFriendRequestRow(req, 'incoming'))}
            </div>
          )
        ) : filter === 'outgoing' ? (
          filteredOutgoing.length === 0 ? (
            <div className="bg-white border border-[#ECEFF4] rounded-2xl p-6 sm:p-8 text-center space-y-2 shadow-[0_1px_4px_rgba(15,23,42,0.025)]">
              <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                <Clock className="w-5 h-5" />
              </div>
              <div className="text-sm font-bold text-[#18191C]">Нет исходящих заявок</div>
              <p className="text-xs text-[#717B8C]">
                Отправленные вами приглашения в друзья отображаются в этом разделе.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
              {filteredOutgoing.map(req => renderFriendRequestRow(req, 'outgoing'))}
            </div>
          )
        ) : filteredPeople.length === 0 ? (
          <div className="bg-white border border-[#ECEFF4] rounded-2xl p-6 sm:p-8 text-center space-y-3 shadow-[0_1px_4px_rgba(15,23,42,0.025)]">
            <div className="w-11 h-11 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
              <Users className="w-5 h-5" />
            </div>
            <div className="text-sm font-bold text-[#18191C]">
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
            <p className="text-xs text-[#7B8494] max-w-sm mx-auto leading-relaxed">
              {normalizedQuery
                ? `По запросу «${queryText.trim()}» пользователи не найдены. Попробуйте найти человека напрямую по @username.`
                : filter === 'friends'
                ? 'Откройте вкладку «Все» и отправьте заявку в друзья нужным пользователям.'
                : filter === 'subscriptions'
                ? 'Подпишитесь на интересных людей, чтобы следить за их записями в ленте «Новости».'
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
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>
                {filter !== 'all' && !normalizedQuery ? 'Показать всех людей' : 'Найти по @username'}
              </span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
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
                  className="bg-white border border-[#ECEFF4] rounded-2xl p-3.5 shadow-[0_1px_4px_rgba(15,23,42,0.025)] flex flex-col justify-between gap-3 transition-colors"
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
                    className="flex items-start gap-3 min-w-0 cursor-pointer group"
                  >
                    <div className="relative shrink-0">
                      <Avatar
                        src={person.avatarUrl}
                        name={person.displayName}
                        className="w-11.5 h-11.5 rounded-full"
                      />
                      {isOnline && (
                        <span
                          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#4BB34B] ring-2 ring-white"
                          title="В сети"
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[14px] font-semibold text-[#18191C] group-hover:text-[#0077FF] truncate transition-colors">
                          {person.displayName}
                        </span>
                        {person.isPrivateAccount && (
                          <Lock
                            className="w-3.5 h-3.5 text-[#717B8C] shrink-0"
                            aria-label="Личный аккаунт"
                          />
                        )}
                        {friendStatus === 'friends' && (
                          <span className="text-[11px] font-medium text-emerald-600 shrink-0">
                            · Друг
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-[#717B8C] truncate">
                        <span className="truncate">@{person.username}</span>
                        <span aria-hidden="true">·</span>
                        <span className={isOnline ? 'text-[#4BB34B] font-medium shrink-0' : 'shrink-0'}>
                          {statusText}
                        </span>
                      </div>
                      {person.bio && (
                        <p className="text-xs text-[#626D7A] mt-1 line-clamp-1 break-words">
                          {person.bio}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Mobile-Friendly Single-Line Actions */}
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        void startDirectChatWithUser(person).catch((err: any) => {
                          setActionError(err?.message || 'Не удалось начать переписку.');
                        });
                      }}
                      className="flex-1 min-h-[38px] px-2.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap active:scale-[0.98]"
                    >
                      <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                      <span>Написать</span>
                    </button>

                    {friendStatus === 'friends' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runFriendAction(person.uid, () => removeFriend(person.uid))}
                        className="min-h-[38px] px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-red-50 text-emerald-700 hover:text-red-600 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                        title="В друзьях (нажмите, чтобы удалить из друзей)"
                      >
                        <UserCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>В друзьях</span>
                      </button>
                    ) : friendStatus === 'incoming_pending' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runFriendAction(person.uid, () => acceptFriendRequest(person.uid))}
                        className="min-h-[38px] px-2.5 py-2 rounded-xl bg-[#EBF3FF] text-[#0077FF] hover:bg-[#DCEBFF] text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Принять</span>
                      </button>
                    ) : friendStatus === 'outgoing_pending' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runFriendAction(person.uid, () => cancelFriendRequest(person.uid))}
                        className="min-h-[38px] px-2.5 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#626D7A] text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                        title="Заявка отправлена — нажмите, чтобы отменить"
                      >
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>Заявка</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runFriendAction(person.uid, () => sendFriendRequest(person))}
                        className="min-h-[38px] px-2.5 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#EBF3FF] hover:text-[#0077FF] text-[#18191C] text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                      >
                        <UserPlus className="w-3.5 h-3.5 shrink-0" />
                        <span>В друзья</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleSubscription(person.uid, 'user')}
                      className={`min-h-[38px] min-w-[38px] px-2 py-2 rounded-xl text-xs font-semibold flex items-center justify-center cursor-pointer transition-colors ${
                        subscribed
                          ? 'bg-[#EBF3FF] text-[#0077FF] hover:bg-[#DCEBFF]'
                          : 'bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#626D7A]'
                      }`}
                      title={subscribed ? 'Вы подписаны (отписаться)' : 'Подписаться на новости'}
                    >
                      <Check className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCallPerson(person)}
                      className="min-h-[38px] min-w-[38px] px-2 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#0077FF] flex items-center justify-center cursor-pointer transition-colors shrink-0"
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
    </div>
  );
};


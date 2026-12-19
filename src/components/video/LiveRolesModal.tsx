import React, { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Shield, Star, Search, Users, Check } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';

export type LiveRoleTab = 'mods' | 'vip';

interface SubscriberCandidate {
  uid: string;
  displayName: string;
  username: string;
  avatarUrl: string;
  relationLabel: string;
}

interface LiveRolesModalProps {
  initialTab: LiveRoleTab;
  moderatorIds: string[];
  vipUserIds: string[];
  canEditModerators?: boolean;
  onToggleModerator: (uid: string) => void;
  onToggleVip: (uid: string) => void;
  onClose: () => void;
}

export const LiveRolesModal: React.FC<LiveRolesModalProps> = ({
  initialTab,
  moderatorIds,
  vipUserIds,
  canEditModerators = true,
  onToggleModerator,
  onToggleVip,
  onClose,
}) => {
  const { firebaseUser, connections, incomingFollowers } = useAuth();
  const { usersDirectory } = useChat();

  const [activeTab, setActiveTab] = useState<LiveRoleTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const userDirByUid = useMemo(() => {
    const map = new Map<string, { displayName: string; username: string; avatarUrl: string }>();
    usersDirectory.forEach(u =>
      map.set(u.uid, {
        displayName: u.displayName,
        username: u.username,
        avatarUrl: u.avatarUrl,
      })
    );
    return map;
  }, [usersDirectory]);

  // Only actual subscribers (followers & mutual friends who subscribed to the owner)
  const subscribers = useMemo<SubscriberCandidate[]>(() => {
    const map = new Map<string, SubscriberCandidate>();
    const myUid = firebaseUser?.uid;

    connections.forEach(c => {
      if (!c.peerUid || c.peerUid === myUid) return;
      if (c.relation !== 'follower' && c.relation !== 'friend') return;
      const dir = userDirByUid.get(c.peerUid);
      map.set(c.peerUid, {
        uid: c.peerUid,
        displayName: dir?.displayName || c.displayName || 'Пользователь',
        username: dir?.username || c.username || 'user',
        avatarUrl: dir?.avatarUrl || c.avatarUrl || '',
        relationLabel: c.relation === 'friend' ? 'Взаимный подписчик' : 'Подписчик',
      });
    });

    incomingFollowers.forEach(r => {
      if (!r.fromUid || r.fromUid === myUid || map.has(r.fromUid)) return;
      const dir = userDirByUid.get(r.fromUid);
      map.set(r.fromUid, {
        uid: r.fromUid,
        displayName: dir?.displayName || r.fromName || 'Подписчик',
        username: dir?.username || 'user',
        avatarUrl: dir?.avatarUrl || r.fromAvatar || '',
        relationLabel: 'Подписчик',
      });
    });

    return Array.from(map.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'ru')
    );
  }, [connections, incomingFollowers, userDirByUid, firebaseUser?.uid]);

  const filteredSubscribers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
    if (!q) return subscribers;
    return subscribers.filter(
      s =>
        s.displayName.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q)
    );
  }, [subscribers, searchQuery]);

  // Assigned users who may no longer be in subscribers (so owner can always remove them)
  const activeRoleIds = activeTab === 'mods' ? moderatorIds : vipUserIds;
  const subscriberUidSet = useMemo(() => new Set(subscribers.map(s => s.uid)), [subscribers]);
  const extraAssignedIds = useMemo(
    () => activeRoleIds.filter(uid => !subscriberUidSet.has(uid)),
    [activeRoleIds, subscriberUidSet]
  );

  const modalContent = (
    <div
      className="fixed inset-0 z-[230] bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[88dvh] flex flex-col animate-sheetUp overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {activeTab === 'mods' ? (
              <Shield className="w-4 h-4 text-emerald-500 shrink-0" />
            ) : (
              <Star className="w-4 h-4 text-amber-500 fill-current shrink-0" />
            )}
            <h3 className="text-sm sm:text-base font-bold text-[#19191A] truncate">
              {activeTab === 'mods' ? 'Модераторы эфира' : 'VIP-подписчики'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 -mr-1 rounded-lg hover:bg-[#F0F2F5] text-[#818C99] cursor-pointer shrink-0"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Role switcher tabs */}
        <div className="shrink-0 px-4 pt-3 pb-2 border-b border-[#E1E3E6] bg-[#F7F8FA] space-y-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('mods')}
              className={`py-2 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'mods'
                  ? 'bg-emerald-500 text-white shadow-xs'
                  : 'bg-white border border-[#E1E3E6] text-[#19191A]'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Модераторы ({moderatorIds.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('vip')}
              className={`py-2 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'vip'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'bg-white border border-[#E1E3E6] text-[#19191A]'
              }`}
            >
              <Star className="w-3.5 h-3.5 fill-current" />
              <span>VIP ({vipUserIds.length})</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#818C99] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Поиск среди подписчиков..."
              className="v7-input text-xs pl-8"
            />
          </div>
        </div>

        {/* Subscribers list */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2">
          {activeTab === 'mods' && !canEditModerators && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-700 dark:text-amber-300">
              Назначать и снимать модераторов может только владелец эфира.
            </div>
          )}

          {extraAssignedIds.length > 0 && (
            <div className="space-y-1.5 pb-2 border-b border-[#E1E3E6]">
              <div className="text-[11px] font-semibold text-[#818C99]">
                Назначены ранее
              </div>
              {extraAssignedIds.map(uid => {
                const dir = userDirByUid.get(uid);
                const disabled = activeTab === 'mods' && !canEditModerators;
                return (
                  <div
                    key={`extra_${uid}`}
                    className="px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#19191A] truncate">
                        {dir?.displayName || uid.slice(0, 12)}
                      </div>
                      {dir?.username && (
                        <div className="text-[11px] text-[#818C99] truncate">@{dir.username}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        activeTab === 'mods' ? onToggleModerator(uid) : onToggleVip(uid)
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-red-500/12 text-red-600 dark:text-red-300 text-[11px] font-bold cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      Снять
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {subscribers.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-[#F0F2F5] text-[#818C99] flex items-center justify-center mx-auto">
                <Users className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-[#19191A]">Подписчиков пока нет</div>
              <p className="text-xs text-[#818C99] leading-relaxed max-w-xs mx-auto">
                Список сейчас пустой. Пользователи появятся здесь автоматически, как только подпишутся на вас — после этого им можно будет выдать статус{' '}
                {activeTab === 'mods' ? 'Модератора' : 'VIP'}.
              </p>
            </div>
          ) : filteredSubscribers.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#818C99]">
              Среди ваших подписчиков никого не найдено по запросу «{searchQuery}».
            </div>
          ) : (
            filteredSubscribers.map(sub => {
              const isSelected = activeRoleIds.includes(sub.uid);
              const disabled = activeTab === 'mods' && !canEditModerators;
              return (
                <div
                  key={sub.uid}
                  className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2.5 transition-colors ${
                    isSelected
                      ? activeTab === 'mods'
                        ? 'bg-emerald-500/8 border-emerald-500/35'
                        : 'bg-amber-500/8 border-amber-500/35'
                      : 'bg-[#F7F8FA] border-[#E1E3E6]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {sub.avatarUrl ? (
                      <img
                        src={sub.avatarUrl}
                        alt={sub.displayName}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-[#0077FF]/12 text-[#0077FF] text-xs font-bold flex items-center justify-center shrink-0">
                        {sub.displayName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#19191A] truncate">
                        {sub.displayName}
                      </div>
                      <div className="text-[11px] text-[#818C99] truncate">
                        @{sub.username} · {sub.relationLabel}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      activeTab === 'mods' ? onToggleModerator(sub.uid) : onToggleVip(sub.uid)
                    }
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0 ${
                      isSelected
                        ? activeTab === 'mods'
                          ? 'bg-emerald-500 text-white'
                          : 'bg-amber-500 text-white'
                        : 'bg-white border border-[#E1E3E6] text-[#19191A] hover:bg-[#F0F2F5]'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                    <span>
                      {isSelected
                        ? activeTab === 'mods'
                          ? 'Мод'
                          : 'VIP'
                        : activeTab === 'mods'
                        ? 'Назначить'
                        : 'Выдать VIP'}
                    </span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 px-4 sm:px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t border-[#E1E3E6] bg-white flex items-center justify-between gap-2">
          <span className="text-[11px] text-[#818C99]">
            Подписчиков: {subscribers.length}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold cursor-pointer"
          >
            Готово
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

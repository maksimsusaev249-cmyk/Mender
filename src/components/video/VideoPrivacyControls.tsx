import React, { useMemo, useState } from 'react';
import {
  Eye,
  MessageSquare,
  Share2,
  Download,
  Smile,
  Shield,
  Search,
  Check,
  X,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import {
  VideoPrivacySettings,
  WATCH_ACCESS_OPTIONS,
  COMMENT_ACCESS_OPTIONS,
  SHARE_ACCESS_OPTIONS,
  DOWNLOAD_ACCESS_OPTIONS,
  COMMENT_MEDIA_ACCESS_OPTIONS,
  MAX_SELECTED_VIDEO_USERS,
  sanitizeAllowedUserIds,
} from '../../utils/videoPrivacy';
import {
  VideoWatchAccess,
  VideoCommentAccess,
  VideoShareAccess,
  VideoDownloadAccess,
  VideoCommentMediaAccess,
} from '../../types';

interface SelectedUsersPickerProps {
  title: string;
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  friendsOnlyLabel?: string;
}

const SelectedUsersPicker: React.FC<SelectedUsersPickerProps> = ({
  title,
  selectedIds,
  onChange,
}) => {
  const { firebaseUser, friendsUids, incomingFollowers, connections } = useAuth();
  const { usersDirectory } = useChat();
  const [queryText, setQueryText] = useState('');
  const [filterTab, setFilterTab] = useState<'all' | 'friends' | 'subscribers'>('all');

  const friendSet = useMemo(() => new Set(friendsUids || []), [friendsUids]);
  const followerSet = useMemo(() => {
    const s = new Set<string>();
    (incomingFollowers || []).forEach(r => {
      if (r.fromUid) s.add(r.fromUid);
    });
    (connections || []).forEach(c => {
      if (c.relation === 'follower' || c.relation === 'friend') {
        s.add(c.peerUid);
      }
    });
    return s;
  }, [incomingFollowers, connections]);

  const candidates = useMemo(() => {
    const map = new Map<
      string,
      { uid: string; displayName: string; username: string; avatarUrl: string; isFriend: boolean; isFollower: boolean }
    >();
    const myUid = firebaseUser?.uid;

    const pushUser = (
      uid: string,
      displayName: string,
      username: string,
      avatarUrl: string
    ) => {
      if (!uid || uid === myUid) return;
      if (map.has(uid)) return;
      map.set(uid, {
        uid,
        displayName: displayName || 'Пользователь',
        username: username || 'user',
        avatarUrl:
          avatarUrl ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName || 'U')}&background=0077FF&color=fff`,
        isFriend: friendSet.has(uid),
        isFollower: followerSet.has(uid) || friendSet.has(uid),
      });
    };

    (connections || []).forEach(c => {
      if (c.relation === 'friend' || c.relation === 'follower') {
        pushUser(c.peerUid, c.displayName, c.username, c.avatarUrl);
      }
    });
    (incomingFollowers || []).forEach(r => {
      pushUser(r.fromUid, r.fromName, r.fromUsername, r.fromAvatar);
    });
    (usersDirectory || []).forEach(u => {
      pushUser(u.uid, u.displayName, u.username, u.avatarUrl);
    });

    const q = queryText.trim().toLowerCase();
    return Array.from(map.values())
      .filter(u => {
        if (filterTab === 'friends' && !u.isFriend) return false;
        if (filterTab === 'subscribers' && !u.isFollower) return false;
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aSel = selectedIds.includes(a.uid) ? 0 : 1;
        const bSel = selectedIds.includes(b.uid) ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
        const aRel = a.isFriend ? 0 : a.isFollower ? 1 : 2;
        const bRel = b.isFriend ? 0 : b.isFollower ? 1 : 2;
        if (aRel !== bRel) return aRel - bRel;
        return a.displayName.localeCompare(b.displayName, 'ru');
      });
  }, [firebaseUser?.uid, connections, incomingFollowers, usersDirectory, friendSet, followerSet, filterTab, queryText, selectedIds]);

  const toggleUid = (uid: string) => {
    if (selectedIds.includes(uid)) {
      onChange(selectedIds.filter(id => id !== uid));
      return;
    }
    if (selectedIds.length >= MAX_SELECTED_VIDEO_USERS) return;
    onChange(sanitizeAllowedUserIds([...selectedIds, uid]));
  };

  return (
    <div className="mt-2.5 p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[11px] font-bold text-[#19191A] flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-[#0077FF]" />
          {title}
        </span>
        <span className="text-[11px] font-semibold text-[#818C99] tabular-nums">
          Выбрано: {selectedIds.length} / {MAX_SELECTED_VIDEO_USERS}
        </span>
      </div>

      {/* Selected chips */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedIds.map(uid => {
            const found = usersDirectory.find(u => u.uid === uid);
            const conn = connections.find(c => c.peerUid === uid);
            const label = found?.displayName || conn?.displayName || uid.slice(0, 8);
            return (
              <span
                key={uid}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E5EBF1] text-[#0077FF] text-[11px] font-semibold"
              >
                <span className="truncate max-w-[120px]">{label}</span>
                <button
                  type="button"
                  onClick={() => toggleUid(uid)}
                  className="hover:text-[#E64646] cursor-pointer"
                  aria-label="Убрать пользователя"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Filter Tabs + Search */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'all', label: 'Все' },
            { id: 'friends', label: 'Друзья' },
            { id: 'subscribers', label: 'Подписчики' },
          ] as const
        ).map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterTab(tab.id)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
              filterTab === tab.id
                ? 'bg-[#0077FF] text-white'
                : 'bg-white border border-[#E1E3E6] text-[#656565] hover:text-[#19191A]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#818C99] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={queryText}
          onChange={e => setQueryText(e.target.value)}
          placeholder="Найти по имени или @username..."
          className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-[#E1E3E6] text-xs text-[#19191A] outline-none focus:border-[#0077FF]"
        />
      </div>

      {/* Candidate List */}
      <div className="max-h-40 overflow-y-auto space-y-1 pr-0.5">
        {candidates.length === 0 ? (
          <div className="text-[11px] text-[#818C99] py-3 text-center">
            Пользователи не найдены
          </div>
        ) : (
          candidates.slice(0, 30).map(user => {
            const isSelected = selectedIds.includes(user.uid);
            return (
              <button
                key={user.uid}
                type="button"
                onClick={() => toggleUid(user.uid)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#E5EBF1]/80 border border-[#0077FF]/40'
                    : 'bg-white border border-transparent hover:border-[#E1E3E6]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#19191A] truncate">
                      {user.displayName}
                    </div>
                    <div className="text-[10px] text-[#818C99] truncate">
                      @{user.username}
                      {user.isFriend
                        ? ' · Друг'
                        : user.isFollower
                        ? ' · Подписчик'
                        : ''}
                    </div>
                  </div>
                </div>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                    isSelected
                      ? 'bg-[#0077FF] border-[#0077FF] text-white'
                      : 'border-[#C4C8CC] bg-white'
                  }`}
                >
                  {isSelected && <Check className="w-3 h-3" />}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};

interface VideoPrivacyControlsProps {
  value: VideoPrivacySettings;
  onChange: (next: VideoPrivacySettings) => void;
  compact?: boolean;
}

export const VideoPrivacyControls: React.FC<VideoPrivacyControlsProps> = ({
  value,
  onChange,
  compact = false,
}) => {
  const updateField = <K extends keyof VideoPrivacySettings>(
    key: K,
    val: VideoPrivacySettings[K]
  ) => {
    onChange({ ...value, [key]: val });
  };

  return (
    <div className={`space-y-3.5 ${compact ? '' : 'p-4 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]'}`}>
      {!compact && (
        <div className="flex items-center gap-2 pb-2 border-b border-[#E1E3E6]">
          <Shield className="w-4 h-4 text-[#0077FF]" />
          <div>
            <h3 className="text-xs font-bold text-[#19191A]">Настройки приватности видео и рилса</h3>
            <p className="text-[11px] text-[#818C99]">
              Укажите, кто может смотреть, комментировать, пересылать, скачивать и отправлять GIF/стикеры
            </p>
          </div>
        </div>
      )}

      {/* 1. Watch Access */}
      <div className="space-y-1">
        <label className="text-xs font-semibold text-[#19191A] flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5 text-[#0077FF]" />
          Кто может смотреть
        </label>
        <select
          value={value.watchAccess}
          onChange={e => updateField('watchAccess', e.target.value as VideoWatchAccess)}
          className="v7-input text-xs py-2"
        >
          {WATCH_ACCESS_OPTIONS.map(opt => (
            <option key={opt.value} value={opt.value}>
              {opt.label} — {opt.hint}
            </option>
          ))}
        </select>
        {value.watchAccess === 'selected' && (
          <SelectedUsersPicker
            title="Кто может смотреть (выбранные люди):"
            selectedIds={value.watchAllowedUserIds}
            onChange={ids => updateField('watchAllowedUserIds', ids)}
          />
        )}
      </div>

      {/* 2. Comment Access */}
      <div className="space-y-1">
        <label className="text-xs font-semibold text-[#19191A] flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5 text-[#0077FF]" />
          Кто может комментировать
        </label>
        <select
          value={value.commentAccess}
          onChange={e => updateField('commentAccess', e.target.value as VideoCommentAccess)}
          className="v7-input text-xs py-2"
        >
          {COMMENT_ACCESS_OPTIONS.map(opt => (
            <option key={opt.value} value={opt.value}>
              {opt.label} — {opt.hint}
            </option>
          ))}
        </select>
        {value.commentAccess === 'selected' && (
          <SelectedUsersPicker
            title="Кто может комментировать (выбранные подписчики или друзья):"
            selectedIds={value.commentAllowedUserIds}
            onChange={ids => updateField('commentAllowedUserIds', ids)}
          />
        )}
      </div>

      {/* 3. Share to Chats Access */}
      <div className="space-y-1">
        <label className="text-xs font-semibold text-[#19191A] flex items-center gap-1.5">
          <Share2 className="w-3.5 h-3.5 text-[#0077FF]" />
          Кто может пересылать видео в чаты
        </label>
        <select
          value={value.shareAccess}
          onChange={e => updateField('shareAccess', e.target.value as VideoShareAccess)}
          className="v7-input text-xs py-2"
        >
          {SHARE_ACCESS_OPTIONS.map(opt => (
            <option key={opt.value} value={opt.value}>
              {opt.label} — {opt.hint}
            </option>
          ))}
        </select>
      </div>

      {/* 4. Download Access */}
      <div className="space-y-1">
        <label className="text-xs font-semibold text-[#19191A] flex items-center gap-1.5">
          <Download className="w-3.5 h-3.5 text-[#0077FF]" />
          Кто может скачать видео
        </label>
        <select
          value={value.downloadAccess}
          onChange={e => updateField('downloadAccess', e.target.value as VideoDownloadAccess)}
          className="v7-input text-xs py-2"
        >
          {DOWNLOAD_ACCESS_OPTIONS.map(opt => (
            <option key={opt.value} value={opt.value}>
              {opt.label} — {opt.hint}
            </option>
          ))}
        </select>
      </div>

      {/* 5. GIF & Stickers in Comments Access */}
      <div className="space-y-1">
        <label className="text-xs font-semibold text-[#19191A] flex items-center gap-1.5">
          <Smile className="w-3.5 h-3.5 text-[#0077FF]" />
          Кто может кидать гифки и стикеры в комментариях
        </label>
        <select
          value={value.commentMediaAccess}
          onChange={e => updateField('commentMediaAccess', e.target.value as VideoCommentMediaAccess)}
          className="v7-input text-xs py-2"
        >
          {COMMENT_MEDIA_ACCESS_OPTIONS.map(opt => (
            <option key={opt.value} value={opt.value}>
              {opt.label} — {opt.hint}
            </option>
          ))}
        </select>
        {value.commentMediaAccess === 'selected' && (
          <SelectedUsersPicker
            title="Кому разрешены GIF и стикеры в комментариях:"
            selectedIds={value.commentMediaAllowedUserIds}
            onChange={ids => updateField('commentMediaAllowedUserIds', ids)}
          />
        )}
      </div>
    </div>
  );
};

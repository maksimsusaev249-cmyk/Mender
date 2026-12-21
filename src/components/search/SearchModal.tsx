import React, { useCallback, useEffect, useState } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { useCommunities } from '../../context/CommunityContext';
import {
  Search,
  X,
  CheckCircle2,
  Lock,
  FolderLock,
  Disc,
  Phone,
  Mic,
  Video,
  Monitor,
  ChevronRight,
} from 'lucide-react';
import { Avatar } from '../common/Avatar';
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

interface SearchModalProps {
  onClose: () => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({ onClose }) => {
  const {
    chats,
    publicChannelsAndGroups,
    posts,
    usersDirectory,
    startDirectChatWithUser,
    openUserProfile,
    setActiveChatId,
    setActiveTab,
  } = useChat();
  const { profile, isUserBlocked, friendsUids } = useAuth();
  const { communities, myRolesByCommunity, setSelectedCommunityId } = useCommunities();
  const [query, setQuery] = useState('');
  const [recordingsCount, setRecordingsCount] = useState(0);
  const [recordingsLockMode, setRecordingsLockMode] = useState<RecordingsLockMode>(() =>
    getRecordingsLockConfig(profile?.uid || '').mode
  );
  const [unlockedRecordings, setUnlockedRecordings] = useState<SavedRecording[]>([]);

  const syncRecordingsForSearch = useCallback(async () => {
    const uid = profile?.uid || '';
    const cfg = getRecordingsLockConfig(uid);
    setRecordingsLockMode(cfg.mode);
    const cnt = await getRecordingsCount(uid);
    setRecordingsCount(cnt);
    if (uid && cfg.mode === 'none') {
      try {
        setUnlockedRecordings(await listRecordings(uid));
      } catch {
        setUnlockedRecordings([]);
      }
    } else {
      setUnlockedRecordings([]);
    }
  }, [profile?.uid]);

  useEffect(() => {
    void syncRecordingsForSearch();
    const onChanged = () => void syncRecordingsForSearch();
    window.addEventListener('mender:recordings-changed', onChanged);
    window.addEventListener('mender:recordings-lock-changed', onChanged);
    return () => {
      window.removeEventListener('mender:recordings-changed', onChanged);
      window.removeEventListener('mender:recordings-lock-changed', onChanged);
    };
  }, [syncRecordingsForSearch]);

  const openRecordingsFolder = (initialQuery?: string) => {
    onClose();
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('mender:open-recordings-folder', {
          detail: { initialTab: 'list', initialQuery: initialQuery || '' },
        })
      );
    }, 20);
  };

  const q = query.trim().toLowerCase();
  const friendsSet = new Set(friendsUids);
  const userById = new Map(usersDirectory.map(u => [u.uid, u]));
  const allChats = Array.from(
    new Map([...chats, ...publicChannelsAndGroups].map(c => [c.chatId, c])).values()
  );
  const filteredChats = allChats.filter(c => c.name.toLowerCase().includes(q));
  const filteredCommunities = communities.filter(c => {
    const canSee = c.visibility === 'public' || Boolean(myRolesByCommunity[c.communityId]);
    if (!canSee) return false;
    return (
      c.name.toLowerCase().includes(q) ||
      c.handle.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q)
    );
  });
  const filteredUsers = usersDirectory.filter(
    u =>
      u.uid !== profile?.uid &&
      !isUserBlocked(u.uid) &&
      (u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))
  );
  const filteredPosts = posts.filter(p => {
    const postAuthor = userById.get(p.authorId);
    if (
      postAuthor?.isPrivateAccount &&
      p.authorId !== profile?.uid &&
      !friendsSet.has(p.authorId)
    ) {
      return false;
    }
    return p.content.toLowerCase().includes(q);
  });

  const recordingFolderKeywords = [
    'запис',
    'папка записей',
    'диктофон',
    'звонк',
    'звонок',
    'аудиозап',
    'видеозап',
    'экран',
    'record',
  ];
  const matchesRecordingsFolder =
    q !== '' && recordingFolderKeywords.some(kw => kw.includes(q) || q.includes(kw));
  const filteredRecordings =
    q !== '' && recordingsLockMode === 'none'
      ? unlockedRecordings.filter(
          r =>
            r.title.toLowerCase().includes(q) ||
            (r.peerName && r.peerName.toLowerCase().includes(q)) ||
            (r.source === 'call' && 'звонок'.includes(q)) ||
            (r.source === 'manual' && 'диктофон'.includes(q))
        )
      : [];
  const hasRecordingSectionMatch = matchesRecordingsFolder || filteredRecordings.length > 0;

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-start justify-center pt-3 sm:pt-16 p-2 sm:p-4 z-50">
      <div className="w-full max-w-2xl bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-hidden text-[#19191A] flex flex-col max-h-[90dvh] sm:max-h-[80vh]">
        {/* Search Header Input */}
        <div className="p-3.5 sm:p-4 border-b border-[#E1E3E6] flex items-center gap-3 bg-white">
          <Search className="w-5 h-5 text-[#0077FF] shrink-0" />
          <input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Поиск людей, бесед, записей звонков и диктофона..."
            className="w-full bg-transparent text-[#19191A] placeholder-[#818C99] focus:outline-none text-[16px] sm:text-sm"
            autoFocus
          />
          <button
            type="button"
            onClick={onClose}
            className="text-[#818C99] hover:text-[#19191A] min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#EDEFEF] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-5 bg-[#EDEEF0]">
          {q === '' ? (
            <div className="space-y-3">
              <div className="text-center py-8 px-4 text-[#818C99] bg-white border border-[#E1E3E6] rounded-xl">
                <Search className="w-9 h-9 mx-auto mb-2 text-[#0077FF]/50" />
                <p className="text-xs">
                  Введите имя, @username, название сообщества, текст поста или название записи
                </p>
              </div>

              <button
                type="button"
                onClick={() => openRecordingsFolder()}
                className="w-full bg-white hover:bg-[#F5F6F8] border border-[#E1E3E6] rounded-xl p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors shadow-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#0077FF]/12 text-[#0077FF] flex items-center justify-center shrink-0">
                    {recordingsLockMode === 'none' ? (
                      <Disc className="w-5 h-5" />
                    ) : (
                      <FolderLock className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#19191A] truncate">Папка записей</div>
                    <div className="text-xs text-[#818C99] truncate">
                      {recordingsCount} зап. · {getRecordingsLockLabel(recordingsLockMode)}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
              </button>
            </div>
          ) : (
            <>
              {/* Users */}
              {filteredUsers.length > 0 && (
                <div className="bg-white border border-[#E1E3E6] rounded-xl p-3.5 space-y-2.5 shadow-xs">
                  <h3 className="text-xs font-semibold text-[#818C99]">
                    Люди ({filteredUsers.length})
                  </h3>
                  <div className="space-y-1.5">
                    {filteredUsers.map(foundUser => (
                      <div
                        key={foundUser.uid}
                        className="flex items-center justify-between gap-3 p-2 rounded-xl hover:bg-[#F5F6F8] transition-colors"
                      >
                        <div
                          onClick={() => {
                            openUserProfile(foundUser);
                            onClose();
                          }}
                          className="flex items-center gap-3 cursor-pointer flex-1 min-w-0"
                        >
                          <Avatar
                            src={foundUser.avatarUrl}
                            name={foundUser.displayName}
                            className="w-10 h-10 rounded-full border border-[#E1E3E6] shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 min-w-0">
                              <h4 className="text-sm font-semibold text-[#2A5885] truncate">
                                {foundUser.displayName}
                              </h4>
                              {foundUser.isPrivateAccount && (
                                <Lock
                                  className="w-3.5 h-3.5 text-[#818C99] shrink-0"
                                  aria-label="Личный аккаунт"
                                />
                              )}
                            </div>
                            <p className="text-xs text-[#818C99] truncate">
                              @{foundUser.username}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              openUserProfile(foundUser);
                              onClose();
                            }}
                            className="hidden sm:inline-flex px-3 py-2 rounded-lg bg-[#EDEFEF] hover:bg-[#E2E5E8] text-xs font-semibold text-[#2C3138] cursor-pointer"
                          >
                            Страница
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await startDirectChatWithUser(foundUser);
                              setActiveTab('chats');
                              onClose();
                            }}
                            className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-xs font-semibold text-white cursor-pointer"
                          >
                            Написать
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Communities */}
              {filteredCommunities.length > 0 && (
                <div className="bg-white border border-[#E1E3E6] rounded-xl p-3.5 space-y-2.5 shadow-xs">
                  <h3 className="text-xs font-semibold text-[#818C99]">
                    Сообщества ({filteredCommunities.length})
                  </h3>
                  <div className="space-y-1.5">
                    {filteredCommunities.map(comm => (
                      <div
                        key={comm.communityId}
                        onClick={() => {
                          setSelectedCommunityId(comm.communityId);
                          setActiveTab('channels');
                          onClose();
                        }}
                        className="flex items-center gap-3 p-2 rounded-xl hover:bg-[#F5F6F8] cursor-pointer transition-colors"
                      >
                        <Avatar
                          src={comm.avatarUrl}
                          name={comm.name}
                          className="w-10 h-10 rounded-xl border border-[#E1E3E6] shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h4 className="text-sm font-semibold text-[#19191A] truncate">
                              {comm.name}
                            </h4>
                            {comm.isVerified && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-[#818C99] truncate">
                            @{comm.handle} · {comm.membersCount} уч.
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Chats & Groups */}
              {filteredChats.length > 0 && (
                <div className="bg-white border border-[#E1E3E6] rounded-xl p-3.5 space-y-2.5 shadow-xs">
                  <h3 className="text-xs font-semibold text-[#818C99]">
                    Диалоги, беседы и каналы ({filteredChats.length})
                  </h3>
                  <div className="space-y-1.5">
                    {filteredChats.map(chat => (
                      <div
                        key={chat.chatId}
                        onClick={() => {
                          setActiveChatId(chat.chatId);
                          setActiveTab('chats');
                          onClose();
                        }}
                        className="flex items-center gap-3 p-2 rounded-xl hover:bg-[#F5F6F8] cursor-pointer transition-colors"
                      >
                        <Avatar
                          src={chat.avatarUrl}
                          name={chat.name}
                          isSystemSecurity={
                            chat.peerUserId === 'mender_security_bot' ||
                            chat.chatId.startsWith('chat_system_security_') ||
                            chat.name === 'Mender Безопасность'
                          }
                          className="w-10 h-10 rounded-full border border-[#E1E3E6] shrink-0"
                        />
                        <div className="flex-1 overflow-hidden">
                          <h4 className="text-sm font-semibold text-[#19191A] truncate">{chat.name}</h4>
                          <p className="text-xs text-[#818C99] truncate">{chat.description || chat.lastMessageText}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Posts */}
              {filteredPosts.length > 0 && (
                <div className="bg-white border border-[#E1E3E6] rounded-xl p-3.5 space-y-2.5 shadow-xs">
                  <h3 className="text-xs font-semibold text-[#818C99]">
                    Записи в ленте ({filteredPosts.length})
                  </h3>
                  <div className="space-y-1.5">
                    {filteredPosts.map(post => (
                      <div
                        key={post.postId}
                        onClick={() => {
                          setActiveTab('feed');
                          onClose();
                        }}
                        className="p-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <Avatar
                            src={post.authorAvatar}
                            name={post.authorName}
                            className="w-6 h-6 rounded-full border border-[#E1E3E6] shrink-0"
                          />
                          <span className="text-xs font-semibold text-[#2A5885]">{post.authorName}</span>
                        </div>
                        <p className="text-xs text-[#19191A] line-clamp-2">
                          {post.content || (post.mediaType === 'video' ? 'Видеозапись' : 'Фотопубликация')}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recordings Folder & Saved Recordings */}
              {hasRecordingSectionMatch && (
                <div className="bg-white border border-[#E1E3E6] rounded-xl p-3.5 space-y-2.5 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[#818C99]">
                      Папка записей ({recordingsCount})
                    </h3>
                    <button
                      type="button"
                      onClick={() => openRecordingsFolder(filteredRecordings.length > 0 ? query : '')}
                      className="text-xs font-semibold text-[#0077FF] hover:underline cursor-pointer"
                    >
                      Открыть папку
                    </button>
                  </div>

                  {recordingsLockMode !== 'none' ? (
                    <button
                      type="button"
                      onClick={() => openRecordingsFolder()}
                      className="w-full p-3 rounded-xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <FolderLock className="w-5 h-5 text-[#0077FF] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#19191A]">
                            Папка записей защищена ({getRecordingsLockLabel(recordingsLockMode)})
                          </div>
                          <div className="text-[11px] text-[#818C99]">
                            Нажмите, ввести пароль и найти среди {recordingsCount} зап.
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                    </button>
                  ) : filteredRecordings.length > 0 ? (
                    <div className="space-y-1.5">
                      {filteredRecordings.map(rec => (
                        <button
                          key={rec.id}
                          type="button"
                          onClick={() => openRecordingsFolder(rec.title)}
                          className="w-full p-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-[#0077FF]/12 text-[#0077FF] flex items-center justify-center shrink-0">
                              {rec.source === 'call' ? (
                                <Phone className="w-4 h-4" />
                              ) : rec.mediaKind === 'screen' ? (
                                <Monitor className="w-4 h-4" />
                              ) : rec.mediaKind === 'video' ? (
                                <Video className="w-4 h-4" />
                              ) : (
                                <Mic className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#19191A] truncate">
                                {rec.title}
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                {rec.source === 'call' ? 'Звонок' : 'Диктофон'} ·{' '}
                                {formatRecordingDuration(rec.durationSeconds)} ·{' '}
                                {formatRecordingBytes(rec.sizeBytes)}
                              </div>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openRecordingsFolder()}
                      className="w-full p-3 rounded-xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Disc className="w-5 h-5 text-[#0077FF] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#19191A]">
                            Открыть «Папку записей»
                          </div>
                          <div className="text-[11px] text-[#818C99]">
                            Всего сохранено записей: {recordingsCount}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                    </button>
                  )}
                </div>
              )}

              {filteredUsers.length === 0 &&
                filteredCommunities.length === 0 &&
                filteredChats.length === 0 &&
                filteredPosts.length === 0 &&
                !hasRecordingSectionMatch && (
                  <div className="text-center py-12 text-[#818C99] bg-white border border-[#E1E3E6] rounded-xl">
                    <p className="text-xs">Ничего не найдено по запросу «{query}»</p>
                  </div>
                )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

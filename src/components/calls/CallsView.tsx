import React, { useCallback, useEffect, useState } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import {
  Phone,
  Video,
  PhoneIncoming,
  PhoneOutgoing,
  Users,
  X,
  FolderLock,
  KeyRound,
  Disc,
} from 'lucide-react';
import { UserPublic } from '../../types';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import { PullToRefreshBanner } from '../common/PullToRefreshBanner';
import { RecordingsFolderModal } from './RecordingsFolderModal';
import {
  getRecordingsCount,
  getRecordingsLockConfig,
  getRecordingsLockLabel,
  RecordingsLockMode,
} from '../../utils/recordingsVault';

export const CallsView: React.FC = () => {
  const {
    callHistory,
    usersDirectory,
    chats,
    startCall,
    startDirectChatWithUser,
    refreshPageDataNow,
    setActiveTab,
  } = useChat();
  const { profile, isUserBlocked } = useAuth();
  const [callError, setCallError] = useState<string | null>(null);
  const [recordingsModalOpen, setRecordingsModalOpen] = useState(false);
  const [recordingsModalTab, setRecordingsModalTab] = useState<'list' | 'security'>('list');
  const [recordingsCount, setRecordingsCount] = useState(0);
  const [recordingsLockMode, setRecordingsLockMode] = useState<RecordingsLockMode>(() =>
    getRecordingsLockConfig(profile?.uid || '').mode
  );

  const syncRecordingsMeta = useCallback(async () => {
    const uid = profile?.uid || '';
    setRecordingsLockMode(getRecordingsLockConfig(uid).mode);
    setRecordingsCount(await getRecordingsCount(uid));
  }, [profile?.uid]);

  useEffect(() => {
    void syncRecordingsMeta();
    const onChanged = () => void syncRecordingsMeta();
    window.addEventListener('mender:recordings-changed', onChanged);
    window.addEventListener('mender:recordings-lock-changed', onChanged);
    return () => {
      window.removeEventListener('mender:recordings-changed', onChanged);
      window.removeEventListener('mender:recordings-lock-changed', onChanged);
    };
  }, [syncRecordingsMeta]);

  const { pullDistance, isPullRefreshing, pullJustUpdated, pullHandlers } = usePullToRefresh(() =>
    refreshPageDataNow({ force: true })
  );

  useEffect(() => {
    void refreshPageDataNow();
  }, [refreshPageDataNow]);

  const availableContacts = usersDirectory.filter(
    u => u.uid !== profile?.uid && !isUserBlocked(u.uid)
  );

  const formatDate = (ts?: any) => {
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

  const handleCallUser = async (contact: UserPublic, type: 'audio' | 'video') => {
    setCallError(null);
    try {
      const chatId = await startDirectChatWithUser(contact);
      const existingChat = chats.find(c => c.chatId === chatId) || {
        chatId,
        type: 'direct' as const,
        visibility: 'private' as const,
        name: contact.displayName,
        description: '',
        avatarUrl: contact.avatarUrl,
        ownerId: profile?.uid || '',
        peerUserId: contact.uid,
        membersCount: 2,
        lastMessageText: '',
        lastMessageType: 'text' as const,
        lastMessageSenderId: profile?.uid || '',
      };
      await startCall(type, existingChat);
    } catch (err: any) {
      setCallError(err?.message || 'Не удалось начать звонок.');
    }
  };

  return (
    <div
      {...pullHandlers}
      className="flex-1 bg-[#EDEEF0] p-4 md:p-6 overflow-y-auto select-none text-[#19191A] transition-colors duration-300"
    >
      <div className="max-w-[720px] mx-auto space-y-4">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
        />
        {/* Header */}
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[#19191A] mb-1">Звонки</h1>
          <p className="text-xs text-[#818C99]">
            Аудио- и видеозвонки в реальном времени с демонстрацией экрана
          </p>
        </div>

        {/* Recordings Folder Quick Access */}
        <div className="bg-white border border-[#E1E3E6] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0077FF]/12 text-[#0077FF] flex items-center justify-center shrink-0">
              {recordingsLockMode === 'none' ? (
                <Disc className="w-5 h-5" />
              ) : (
                <FolderLock className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-[#19191A]">Папка записей</h3>
                <span className="px-2 py-0.5 rounded-md bg-[#F3F5F8] border border-[#E1E3E6] text-[11px] font-semibold text-[#5C6672]">
                  {recordingsCount} зап. · {getRecordingsLockLabel(recordingsLockMode)}
                </span>
              </div>
              <p className="text-xs text-[#818C99] mt-0.5">
                Все начатые записи звонков и диктофона автоматически сохраняются сюда
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setRecordingsModalTab('security');
                setRecordingsModalOpen(true);
              }}
              className="px-3 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#EDEFEF] border border-[#E1E3E6] text-xs font-semibold text-[#19191A] flex items-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#0077FF]" />
              <span>Пароль</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setRecordingsModalTab('list');
                setRecordingsModalOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
            >
              Открыть
            </button>
          </div>
        </div>

        {callError && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 text-xs text-red-700 flex items-center justify-between gap-2">
            <span>{callError}</span>
            <button
              type="button"
              onClick={() => setCallError(null)}
              className="text-red-500 hover:text-red-700 cursor-pointer shrink-0"
              aria-label="Закрыть ошибку"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Contacts Quick Call */}
        <div className="bg-white border border-[#E1E3E6] rounded-xl p-4 space-y-3 shadow-xs">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#818C99]">
            <Users className="w-3.5 h-3.5 text-[#0077FF]" />
            <span>Контакты для звонка</span>
          </div>
          {availableContacts.length === 0 ? (
            <p className="text-xs text-[#818C99] py-2">
              Пока нет других зарегистрированных пользователей для звонка.
            </p>
          ) : (
            <div className="space-y-3">
              {availableContacts.map(contact => (
                <div
                  key={contact.uid}
                  className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-3"
                >
                  <div className="flex items-center gap-3 overflow-hidden">
                    <img
                      src={contact.avatarUrl}
                      alt={contact.displayName}
                      className="w-10 h-10 rounded-full object-cover shrink-0"
                    />
                    <div className="overflow-hidden">
                      <h4 className="text-sm font-semibold text-[#2A5885] truncate">
                        {contact.displayName}
                      </h4>
                      <p className="text-xs text-[#818C99] truncate">
                        @{contact.username}
                      </p>
                    </div>
                  </div>
                  {/* Кнопки звонка */}
                  <div className="v7-btn-list">
                    <button
                      type="button"
                      onClick={() => handleCallUser(contact, 'audio')}
                      className="v7-btn text-xs py-2"
                    >
                      <Phone className="w-4 h-4 shrink-0" />
                      <span>Аудиозвонок</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCallUser(contact, 'video')}
                      className="v7-btn-secondary text-xs py-2"
                    >
                      <Video className="w-4 h-4 text-[#0077FF] shrink-0" />
                      <span>Видеозвонок</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Real Call History from Firestore */}
        <div className="bg-white border border-[#E1E3E6] rounded-xl p-4 space-y-3 shadow-xs">
          <div className="text-xs font-semibold text-[#818C99]">История звонков</div>
          {callHistory.length === 0 ? (
            <p className="text-xs text-[#818C99] py-3">
              История звонков пуста. Совершите первый аудио- или видеозвонок!
            </p>
          ) : (
            <div className="space-y-2">
              {callHistory.map(call => {
                const isOutgoing = call.callerId === profile?.uid;
                return (
                  <div
                    key={call.callId}
                    className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]"
                  >
                    <div className="flex items-center gap-3">
                      <img
                        src={call.callerAvatar}
                        alt={call.callerName}
                        className="w-9 h-9 rounded-full object-cover shrink-0"
                      />
                      <div>
                        <h4 className="text-sm font-semibold text-[#19191A]">
                          {isOutgoing ? 'Исходящий вызов' : call.callerName}
                        </h4>
                        <div className="flex items-center gap-1.5 text-xs text-[#818C99] mt-0.5">
                          {isOutgoing ? (
                            <PhoneOutgoing className="w-3.5 h-3.5 text-[#0077FF]" />
                          ) : (
                            <PhoneIncoming className="w-3.5 h-3.5 text-emerald-500" />
                          )}
                          <span>
                            {call.type === 'video' ? 'Видео' : 'Аудио'} · {formatDate(call.createdAt)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <RecordingsFolderModal
        open={recordingsModalOpen}
        onClose={() => setRecordingsModalOpen(false)}
        initialTab={recordingsModalTab}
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


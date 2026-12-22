import React, { useState, useMemo } from 'react';
import { X, Share2, Copy, Check, Send, Lock, Search } from 'lucide-react';
import { MenderVideo } from '../../types';
import { useChat } from '../../context/ChatContext';
import { useVideo } from '../../context/VideoContext';
import { useAuth } from '../../context/AuthContext';
import { getShareAccessResult, isReelVideo } from '../../utils/videoPrivacy';
import { buildMenderDeepLinkUrl } from '../../utils/deepLinks';
import { formatVideoDuration } from './VideoCard';

interface ShareVideoModalProps {
  video: MenderVideo;
  onClose: () => void;
}

export const ShareVideoModal: React.FC<ShareVideoModalProps> = ({ video, onClose }) => {
  const { chats, setActiveChatId, setActiveTab, sendMessage } = useChat();
  const { accessContext } = useVideo();
  const { firebaseUser } = useAuth();

  const [queryText, setQueryText] = useState('');
  const [copied, setCopied] = useState(false);
  const [sentChatId, setSentChatId] = useState<string | null>(null);
  const [sendingChatId, setSendingChatId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const shareCheck = getShareAccessResult(video, firebaseUser?.uid || null, accessContext);
  const isReel = isReelVideo(video);
  const shareUrl = buildMenderDeepLinkUrl(isReel ? 'reel' : 'video', video.videoId);

  const filteredChats = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return (chats || []).filter(c => {
      if (!q) return true;
      return (c.name || '').toLowerCase().includes(q);
    });
  }, [chats, queryText]);

  const handleCopy = () => {
    const label = isReel ? 'Рилс' : 'Видео';
    navigator.clipboard
      ?.writeText(`🎬 ${label}: «${video.title}» от ${video.authorName} — ${shareUrl}`)
      .catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleSendToChat = async (chatId: string) => {
    if (!shareCheck.allowed) {
      setErrorMsg(shareCheck.reason || 'Пересылка этого видео запрещена.');
      return;
    }
    setSendingChatId(chatId);
    setErrorMsg(null);
    try {
      setActiveChatId(chatId);
      const label = isReel ? 'Рилс' : 'Mender Video';
      const shareText = `🎬 ${label}: «${video.title}» от ${video.authorName} (${formatVideoDuration(video.duration)})\n${shareUrl}`;
      await sendMessage({ content: shareText, type: 'text' });
      setSentChatId(chatId);
      window.setTimeout(() => {
        onClose();
        setActiveTab('chats');
      }, 600);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Не удалось переслать видео в чат.');
    } finally {
      setSendingChatId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-sheetUp"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Share2 className="w-4 h-4 text-[#0077FF] shrink-0" />
            <h3 className="text-sm font-bold text-[#19191A] truncate">
              Поделиться {isReel ? 'рилсом' : 'видео'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F0F2F5] text-[#818C99] hover:text-[#19191A] cursor-pointer"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 overflow-y-auto flex-1">
          {/* Preview Summary */}
          <div className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center gap-3">
            {video.thumbnailUrl ? (
              <img
                src={video.thumbnailUrl}
                alt={video.title}
                referrerPolicy="no-referrer"
                className={`${isReel ? 'w-11 h-16' : 'w-16 h-10'} rounded-lg object-cover shrink-0 bg-black`}
              />
            ) : (
              <div
                className={`${isReel ? 'w-11 h-16' : 'w-16 h-10'} rounded-lg bg-[#14171A] shrink-0 flex items-center justify-center text-white text-[10px] font-bold`}
              >
                {isReel ? '9:16' : '16:9'}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-[#19191A] truncate">{video.title}</div>
              <div className="text-[11px] text-[#818C99] truncate">
                {video.authorName} · {formatVideoDuration(video.duration)}
              </div>
            </div>
          </div>

          {/* Copy Link */}
          <button
            type="button"
            onClick={handleCopy}
            className="w-full py-2.5 px-3.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-[#16A34A]" />
                <span>Ссылка скопирована</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-[#0077FF]" />
                <span>Копировать ссылку</span>
              </>
            )}
          </button>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-[#FFEAEA] text-[#E64646] text-xs font-medium">
              {errorMsg}
            </div>
          )}

          {/* Share to Mender Chats */}
          {!shareCheck.allowed ? (
            <div className="p-4 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] text-center space-y-1.5">
              <Lock className="w-6 h-6 text-[#818C99] mx-auto" />
              <div className="text-xs font-bold text-[#19191A]">Пересылка в чаты ограничена</div>
              <p className="text-[11px] text-[#818C99]">{shareCheck.reason}</p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-xs font-bold text-[#19191A]">Переслать в чат Mender</div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#818C99] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={queryText}
                  onChange={e => setQueryText(e.target.value)}
                  placeholder="Поиск чата..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#F7F8FA] border border-[#E1E3E6] text-xs outline-none focus:border-[#0077FF]"
                />
              </div>

              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                {filteredChats.length === 0 ? (
                  <div className="py-5 text-center text-xs text-[#818C99]">
                    Чаты не найдены
                  </div>
                ) : (
                  filteredChats.map(chat => {
                    const isSent = sentChatId === chat.chatId;
                    const isSending = sendingChatId === chat.chatId;
                    return (
                      <button
                        key={chat.chatId}
                        type="button"
                        disabled={Boolean(sendingChatId)}
                        onClick={() => handleSendToChat(chat.chatId)}
                        className="w-full flex items-center justify-between gap-2.5 p-2 rounded-xl hover:bg-[#F0F2F5] transition-colors text-left cursor-pointer disabled:opacity-60"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={
                              chat.avatarUrl ||
                              `https://ui-avatars.com/api/?name=${encodeURIComponent(chat.name || 'C')}&background=0077FF&color=fff`
                            }
                            alt={chat.name}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#19191A] truncate">
                              {chat.name}
                            </div>
                            <div className="text-[10px] text-[#818C99]">
                              {chat.type === 'channel'
                                ? 'Канал'
                                : chat.type === 'group'
                                ? 'Группа'
                                : 'Личный чат'}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 ${
                            isSent
                              ? 'bg-[#E6F7EC] text-[#16A34A]'
                              : 'bg-[#0077FF] text-white'
                          }`}
                        >
                          {isSent ? (
                            <>
                              <Check className="w-3 h-3" />
                              <span>Отправлено</span>
                            </>
                          ) : (
                            <>
                              <Send className="w-3 h-3" />
                              <span>{isSending ? '...' : 'Отправить'}</span>
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

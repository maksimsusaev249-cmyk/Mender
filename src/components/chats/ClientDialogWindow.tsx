import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Lock,
  UserPlus,
  X,
} from 'lucide-react';
import { useCommunities } from '../../context/CommunityContext';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { formatFirestoreErrorForUser } from '../../firebase';
import { Avatar } from '../common/Avatar';
import { MediaLightbox } from '../common/MediaLightbox';
import { ClientMediaMessage } from './ClientMediaMessage';
import { ClientDialogComposer, ClientDialogSendPayload } from './ClientDialogComposer';
import { MENDER_WALLPAPERS } from '../../data/menderWallpapers';
import { clearChatDraft, getChatDraft, saveChatDraft } from '../../utils/offlineSync';

const getTimestampMs = (ts?: any, idWithTimestamp?: string): number => {
  if (ts) {
    try {
      if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
      if (ts instanceof Date) {
        const ms = ts.getTime();
        if (!Number.isNaN(ms)) return ms;
      }
      if (typeof ts.toMillis === 'function') {
        const ms = ts.toMillis();
        if (Number.isFinite(ms)) return ms;
      }
      if (typeof ts.seconds === 'number') {
        return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
      }
      if (typeof ts._seconds === 'number') {
        return ts._seconds * 1000 + Math.floor((ts._nanoseconds || 0) / 1e6);
      }
      if (typeof ts === 'string') {
        const parsed = new Date(ts).getTime();
        if (!Number.isNaN(parsed)) return parsed;
      }
    } catch {
      // fall through to id fallback
    }
  }
  if (idWithTimestamp) {
    const match = idWithTimestamp.match(/_(\d{13})(?:_|$)/);
    if (match) {
      const parsedIdMs = Number(match[1]);
      if (Number.isFinite(parsedIdMs)) return parsedIdMs;
    }
  }
  return 0;
};

const getDayKey = (ts?: any, idWithTimestamp?: string): string => {
  const ms = getTimestampMs(ts, idWithTimestamp);
  if (!ms) return 'today';
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

const formatDayLabel = (ts?: any, idWithTimestamp?: string): string => {
  const ms = getTimestampMs(ts, idWithTimestamp);
  if (!ms) return 'Сегодня';
  const d = new Date(ms);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (isToday) return 'Сегодня';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();
  if (isYesterday) return 'Вчера';

  return d.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
};

const formatMessageTime = (ts?: any, idWithTimestamp?: string): string => {
  const ms = getTimestampMs(ts, idWithTimestamp);
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const ClientDialogWindow: React.FC = () => {
  const {
    activeClientDialog,
    activeClientDialogMessages,
    closeClientDialog,
    sendCommunityClientMessage,
    setCommunityClientThreadStatus,
    markCommunityClientThreadRead,
    setSelectedCommunityId,
    myRolesByCommunity,
    joinCommunity,
    requestJoinCommunity,
  } = useCommunities();
  const { getEffectiveWallpaper, setActiveTab, openUserProfile, usersDirectory } = useChat();
  const { profile } = useAuth();

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [joinBusy, setJoinBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{ urls: string[]; index: number } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesContentRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const prevDialogIdRef = useRef<string>('');
  const prevLastMsgIdRef = useRef<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const dialogId = activeClientDialog?.dialogId || '';

  useEffect(() => {
    if (!dialogId) {
      setDraft('');
      return;
    }
    setDraft(getChatDraft(profile?.uid, dialogId));
    setErrorMsg(null);
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 40);
    }
  }, [dialogId, profile?.uid]);

  useEffect(() => {
    if (!dialogId) return;
    if (draft) {
      saveChatDraft(profile?.uid, dialogId, draft);
    } else {
      clearChatDraft(profile?.uid, dialogId);
    }
  }, [dialogId, draft, profile?.uid]);

  useEffect(() => {
    if (!activeClientDialog || activeClientDialog.unreadCount <= 0) return;
    void markCommunityClientThreadRead(
      activeClientDialog.communityId,
      activeClientDialog.clientId,
      activeClientDialog.viewerRole
    );
  }, [
    activeClientDialog?.dialogId,
    activeClientDialog?.communityId,
    activeClientDialog?.clientId,
    activeClientDialog?.viewerRole,
    activeClientDialog?.unreadCount,
    markCommunityClientThreadRead,
  ]);

  const handleMessagesScroll = () => {
    const container = messagesScrollRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 140;
  };

  const scrollMessagesToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const container = messagesScrollRef.current;
    if (!container) return;
    const targetTop = Math.max(0, container.scrollHeight - container.clientHeight);
    if (behavior === 'smooth') {
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      container.scrollTop = targetTop;
    }
  }, []);

  useEffect(() => {
    const lastMsg =
      activeClientDialogMessages.length > 0
        ? activeClientDialogMessages[activeClientDialogMessages.length - 1]
        : null;
    const lastMsgId = lastMsg?.messageId || null;

    if (prevDialogIdRef.current !== dialogId) {
      prevDialogIdRef.current = dialogId;
      prevLastMsgIdRef.current = lastMsgId;
      isNearBottomRef.current = true;
      const rafId = window.requestAnimationFrame(() => {
        scrollMessagesToBottom('auto');
      });
      return () => window.cancelAnimationFrame(rafId);
    }

    if (lastMsgId && lastMsgId !== prevLastMsgIdRef.current) {
      const hadPrevMsg = Boolean(prevLastMsgIdRef.current);
      prevLastMsgIdRef.current = lastMsgId;
      const myRole = activeClientDialog?.viewerRole === 'staff' ? 'staff' : 'client';
      const isOwnNewMsg = lastMsg?.senderRole === myRole;
      if (isOwnNewMsg || isNearBottomRef.current) {
        const useSmooth = hadPrevMsg && isOwnNewMsg && !isNearBottomRef.current;
        const rafId = window.requestAnimationFrame(() => {
          scrollMessagesToBottom(useSmooth ? 'smooth' : 'auto');
        });
        return () => window.cancelAnimationFrame(rafId);
      }
    } else {
      prevLastMsgIdRef.current = lastMsgId;
    }
  }, [dialogId, activeClientDialogMessages, activeClientDialog?.viewerRole, scrollMessagesToBottom]);

  useEffect(() => {
    const container = messagesScrollRef.current;
    const contentEl = messagesContentRef.current;
    if (!container || typeof window === 'undefined') return;
    let rafId: number | null = null;
    const pinIfNearBottom = () => {
      if (!isNearBottomRef.current) return;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        scrollMessagesToBottom('auto');
      });
    };
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(pinIfNearBottom) : null;
    resizeObserver?.observe(container);
    if (contentEl) resizeObserver?.observe(contentEl);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', pinIfNearBottom);
    window.addEventListener('resize', pinIfNearBottom);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      vv?.removeEventListener('resize', pinIfNearBottom);
      window.removeEventListener('resize', pinIfNearBottom);
    };
  }, [dialogId, scrollMessagesToBottom]);

  useEffect(() => {
    if (!dialogId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !lightboxState) {
        closeClientDialog();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialogId, closeClientDialog, lightboxState]);

  const readStatusByMessageId = useMemo(() => {
    const result: Record<string, 'sent' | 'read'> = {};
    if (!activeClientDialog) return result;
    const outgoingRole = activeClientDialog.viewerRole === 'staff' ? 'staff' : 'client';
    const recipientUnread =
      outgoingRole === 'staff'
        ? activeClientDialog.thread?.unreadByClientCount || 0
        : activeClientDialog.thread?.unreadByStaffCount || 0;

    let remainingUnread = Math.max(0, recipientUnread);
    for (let i = activeClientDialogMessages.length - 1; i >= 0; i -= 1) {
      const m = activeClientDialogMessages[i];
      if (m.senderRole !== outgoingRole) continue;
      if (remainingUnread > 0) {
        result[m.messageId] = 'sent';
        remainingUnread -= 1;
      } else {
        result[m.messageId] = 'read';
      }
    }
    return result;
  }, [activeClientDialog, activeClientDialogMessages]);

  if (!activeClientDialog) return null;

  const isStaff = activeClientDialog.viewerRole === 'staff';
  const isClosed = activeClientDialog.status === 'closed';
  const community = activeClientDialog.community;
  const communityName = community?.name || 'Сообщество';
  const clientProfile = usersDirectory.find((u) => u.uid === activeClientDialog.clientId);

  const messagingPolicy = community?.clientMessagingPolicy || 'all';
  const isCommunitySubscriber = Boolean(
    myRolesByCommunity[activeClientDialog.communityId] ||
      (profile?.uid && community?.ownerId === profile.uid)
  );
  const isBlockedByPolicy =
    !isStaff &&
    (messagingPolicy === 'nobody' || (messagingPolicy === 'subscribers' && !isCommunitySubscriber));

  const wpConfig = getEffectiveWallpaper('global');
  const builtinWp = MENDER_WALLPAPERS.find((w) => w.id === wpConfig?.wallpaperId);
  const isSolidColor = wpConfig?.sourceType === 'color';
  const bgColor = isSolidColor ? wpConfig?.backgroundColor || '#F7F9FC' : '#F7F9FC';
  const bgUrl = !wpConfig
    ? ''
    : isSolidColor
    ? ''
    : wpConfig.sourceType === 'custom' && wpConfig.imageUrl
    ? wpConfig.imageUrl
    : builtinWp?.svgDataUrl || '';
  const dimming = wpConfig ? wpConfig.dimming : 0;
  const brightness = wpConfig ? wpConfig.brightness : 100;
  const blur = wpConfig ? wpConfig.blur : 0;
  const scale = wpConfig ? wpConfig.scale : 100;
  const posX = wpConfig ? wpConfig.posX : 0;
  const posY = wpConfig ? wpConfig.posY : 0;

  const handleSendPayload = async (payload: ClientDialogSendPayload) => {
    if (sending) return;
    if (isStaff && !activeClientDialog.thread) {
      setErrorMsg('Нельзя отправить ответ до первого сообщения от клиента.');
      return;
    }

    setSending(true);
    setErrorMsg(null);
    try {
      await sendCommunityClientMessage(
        activeClientDialog.communityId,
        activeClientDialog.clientId,
        payload,
        isStaff
      );
      if (payload.content) {
        clearChatDraft(profile?.uid, dialogId);
      }
    } catch (err: any) {
      const msg = formatFirestoreErrorForUser(
        err,
        'Не удалось отправить сообщение. Попробуйте снова.'
      );
      setErrorMsg(msg);
      throw new Error(msg);
    } finally {
      setSending(false);
    }
  };

  const handleToggleThreadStatus = async () => {
    if (!isStaff || !activeClientDialog.thread || statusBusy) return;
    setStatusBusy(true);
    setErrorMsg(null);
    try {
      await setCommunityClientThreadStatus(
        activeClientDialog.communityId,
        activeClientDialog.clientId,
        isClosed ? 'open' : 'closed'
      );
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Не удалось изменить статус обращения.'));
    } finally {
      setStatusBusy(false);
    }
  };

  const handleJumpToCommunity = () => {
    setSelectedCommunityId(activeClientDialog.communityId);
    setActiveTab('channels');
  };

  const handleQuickSubscribe = async () => {
    if (!community || joinBusy) return;
    setJoinBusy(true);
    setErrorMsg(null);
    try {
      if (community.visibility === 'private') {
        await requestJoinCommunity(community.communityId);
      } else {
        await joinCommunity(community.communityId);
      }
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Не удалось подписаться на сообщество.'));
    } finally {
      setJoinBusy(false);
    }
  };

  return (
    <div
      className="flex-1 min-w-0 flex flex-col h-full relative overflow-hidden"
      style={{ backgroundColor: bgColor }}
    >
      {!isSolidColor && bgUrl && (
        <div
          className="absolute inset-0 bg-cover bg-center pointer-events-none transition-all duration-300"
          style={{
            backgroundImage: `url("${bgUrl}")`,
            filter: `brightness(${brightness}%) blur(${blur}px)`,
            transform: `scale(${Math.max(scale / 100, 1 + blur * 0.012)}) translate(${posX}%, ${posY}%)`,
          }}
        />
      )}
      {wpConfig && (
        <div
          className="absolute inset-0 pointer-events-none transition-opacity duration-300"
          style={{ backgroundColor: `rgba(247, 249, 252, ${dimming / 100})` }}
        />
      )}

      {/* Top Dialog Header */}
      <header className="relative z-10 bg-white/95 backdrop-blur-md border-b border-[#ECEFF4] px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={closeClientDialog}
            className="md:hidden min-h-[38px] min-w-[38px] -ml-1 rounded-xl hover:bg-[#F3F5F8] text-[#18191C] flex items-center justify-center cursor-pointer shrink-0"
            title="Назад к списку диалогов"
            aria-label="Назад к списку диалогов"
          >
            <ArrowLeft className="w-5 h-5 text-[#0077FF]" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (isStaff && clientProfile) {
                openUserProfile(clientProfile);
              } else {
                handleJumpToCommunity();
              }
            }}
            className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
          >
            <div className="relative shrink-0">
              <Avatar
                src={activeClientDialog.avatarUrl}
                name={activeClientDialog.title}
                className="w-10 h-10 rounded-full border border-[#ECEFF4]"
              />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full text-white flex items-center justify-center ring-2 ring-white ${
                  isStaff ? 'bg-[#0077FF]' : 'bg-[#10B981]'
                }`}
              >
                <Building2 className="w-2.5 h-2.5" />
              </span>
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-[14px] sm:text-sm font-bold text-[#18191C] group-hover:text-[#0077FF] truncate transition-colors">
                  {activeClientDialog.title}
                </h2>
                {!isStaff && community?.isVerified && (
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-[#0077FF] shrink-0"
                    aria-label="Подтверждённое сообщество"
                  />
                )}
                <span
                  className={`hidden sm:inline-flex px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                    isClosed
                      ? 'bg-[#F3F5F8] text-[#717B8C]'
                      : isStaff
                      ? 'bg-[#EBF3FF] text-[#0077FF]'
                      : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {isClosed ? 'Закрыто' : isStaff ? 'Клиент' : 'Обращение'}
                </span>
              </div>
              <p className="text-[11px] text-[#717B8C] truncate">
                {isStaff ? `Сообщество «${communityName}»` : activeClientDialog.subtitle}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleJumpToCommunity}
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[11px] font-semibold text-[#18191C] cursor-pointer transition-colors"
            title="Открыть страницу сообщества"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#0077FF]" />
            <span>Сообщество</span>
          </button>

          {isStaff && activeClientDialog.thread && (
            <button
              type="button"
              disabled={statusBusy}
              onClick={handleToggleThreadStatus}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                isClosed
                  ? 'bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF]'
                  : 'bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#18191C]'
              }`}
            >
              {statusBusy ? '…' : isClosed ? 'Открыть снова' : 'Закрыть обращение'}
            </button>
          )}

          <button
            type="button"
            onClick={closeClientDialog}
            className="hidden md:flex w-8 h-8 rounded-xl hover:bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C] items-center justify-center cursor-pointer transition-colors"
            title="Закрыть окно диалога (Esc)"
            aria-label="Закрыть окно диалога"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Error banner */}
      {errorMsg && (
        <div className="relative z-10 mx-3 sm:mx-4 mt-2 p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-600 hover:text-red-800 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Closed Thread Banner */}
      {isClosed && (
        <div className="relative z-10 mx-3 sm:mx-4 mt-2 px-3 py-2 rounded-xl bg-white/90 border border-[#ECEFF4] text-[11px] text-[#626D7A] flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-[#717B8C] shrink-0" />
          <span>
            Обращение отмечено как закрытое. Новое сообщение автоматически откроет его снова.
          </span>
        </div>
      )}

      {/* Chronological Messages Feed */}
      <div
        ref={messagesScrollRef}
        onScroll={handleMessagesScroll}
        className="relative z-10 flex-1 overflow-y-auto overscroll-contain px-3 sm:px-5 py-4"
      >
        <div ref={messagesContentRef} className="min-h-full flex flex-col space-y-2.5">
        {activeClientDialogMessages.length === 0 ? (
          <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-center p-6">
            <div className="max-w-sm bg-white/95 border border-[#ECEFF4] rounded-2xl p-5 shadow-xs space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                <Building2 className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-bold text-[#18191C]">
                {isStaff ? `Диалог с ${activeClientDialog.title}` : `Написать в «${communityName}»`}
              </h3>
              <p className="text-xs text-[#717B8C] leading-relaxed">
                {isStaff
                  ? 'Сообщений в этом обращении пока нет.'
                  : 'Отправьте текст, до 10 фото/видео, файлы, стикеры или GIF — всё сразу попадёт представителям сообщества.'}
              </p>
            </div>
          </div>
        ) : (
          activeClientDialogMessages.map((msg, idx) => {
            const isStaffSender = msg.senderRole === 'staff';
            const isMine = isStaff ? isStaffSender : !isStaffSender;
            const prevMsg = idx > 0 ? activeClientDialogMessages[idx - 1] : null;
            const showDateHeader =
              idx === 0 ||
              getDayKey(msg.createdAt, msg.messageId) !==
                getDayKey(prevMsg?.createdAt, prevMsg?.messageId);
            const msgStatus = isMine ? readStatusByMessageId[msg.messageId] || 'sent' : null;
            const timeLabel = formatMessageTime(msg.createdAt, msg.messageId);
            const isStickerOnly = msg.type === 'sticker';

            return (
              <React.Fragment key={msg.messageId}>
                {showDateHeader && (
                  <div className="flex justify-center py-1.5">
                    <span className="px-3 py-1 rounded-full bg-white/90 border border-[#ECEFF4] text-[11px] font-semibold text-[#626D7A] shadow-2xs">
                      {formatDayLabel(msg.createdAt, msg.messageId)}
                    </span>
                  </div>
                )}

                <div
                  className={`flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'}`}
                >
                  {!isMine && (
                    <Avatar
                      src={msg.senderAvatar || activeClientDialog.avatarUrl}
                      name={msg.senderName || activeClientDialog.title}
                      className="w-7 h-7 rounded-full border border-[#ECEFF4] shrink-0"
                    />
                  )}

                  <div
                    className={`max-w-[82%] sm:max-w-[70%] rounded-2xl ${
                      isStickerOnly
                        ? 'px-1.5 py-1 bg-transparent'
                        : isMine
                        ? 'px-3.5 py-2 shadow-2xs bg-[#0077FF] text-white rounded-br-md'
                        : 'px-3.5 py-2 shadow-2xs bg-white border border-[#ECEFF4] text-[#18191C] rounded-bl-md'
                    }`}
                  >
                    {!isStickerOnly && (
                      <div
                        className={`text-[10px] font-semibold mb-0.5 flex items-center gap-1 ${
                          isMine ? 'text-white/80' : 'text-[#0077FF]'
                        }`}
                      >
                        <span>{msg.senderName}</span>
                        <span>·</span>
                        <span>
                          {isStaffSender ? `Представитель «${communityName}»` : 'Клиент'}
                        </span>
                      </div>
                    )}

                    <ClientMediaMessage
                      message={msg}
                      isMine={isMine}
                      onOpenLightbox={(urls, index) => setLightboxState({ urls, index })}
                    />

                    <div
                      className={`mt-1 flex items-center justify-end gap-1 text-[10px] tabular-nums ${
                        isStickerOnly
                          ? 'bg-white/90 px-2 py-0.5 rounded-full w-fit ml-auto border border-[#ECEFF4] text-[#626D7A]'
                          : isMine
                          ? 'text-white/80'
                          : 'text-[#717B8C]'
                      }`}
                    >
                      {timeLabel && <span>{timeLabel}</span>}
                      {isMine &&
                        (msgStatus === 'read' ? (
                          <CheckCheck className="w-3.5 h-3.5 shrink-0" aria-label="Прочитано" />
                        ) : (
                          <Check className="w-3.5 h-3.5 shrink-0" aria-label="Отправлено" />
                        ))}
                    </div>
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Bottom Rich Media Message Composer */}
      <ClientDialogComposer
        draft={draft}
        onChangeDraft={setDraft}
        placeholder={
          isStaff ? `Ответить клиенту от имени «${communityName}»…` : `Написать в «${communityName}»…`
        }
        sending={sending}
        disabled={isBlockedByPolicy}
        disabledBanner={
          isBlockedByPolicy ? (
            <div className="flex items-center justify-between gap-3 flex-wrap text-xs text-[#626D7A]">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 text-[#717B8C] shrink-0" />
                <span>
                  {messagingPolicy === 'nobody'
                    ? 'Администрация сообщества закрыла личные сообщения для клиентов.'
                    : 'Писать в это сообщество могут только подписчики.'}
                </span>
              </div>
              {messagingPolicy === 'subscribers' && community && (
                <button
                  type="button"
                  disabled={joinBusy}
                  onClick={() => void handleQuickSubscribe()}
                  className="px-3 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{joinBusy ? 'Подписка…' : 'Подписаться, чтобы написать'}</span>
                </button>
              )}
            </div>
          ) : undefined
        }
        onSend={handleSendPayload}
        onError={setErrorMsg}
        textareaRef={textareaRef}
      />

      {lightboxState && (
        <MediaLightbox
          items={lightboxState.urls.map((url) => ({ url }))}
          currentIndex={lightboxState.index}
          onChangeIndex={(nextIdx) =>
            setLightboxState((prev) => (prev ? { ...prev, index: nextIdx } : null))
          }
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
};


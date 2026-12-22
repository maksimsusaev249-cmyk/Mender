import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { auth } from '../../firebase';
import {
  X,
  Globe,
  Lock,
  Users,
  QrCode,
  Copy,
  Check,
  Loader2,
  ArrowRight,
  AlertTriangle,
  Share2,
  UserCheck,
  MessageSquare,
} from 'lucide-react';
import QRCode from 'qrcode';
import { ChatInvite, ChatJoinRequest, UserPublic } from '../../types';
import {
  buildInviteShareUrl,
  resolveChatInvitePreview,
  submitInviteJoinOrRequest,
} from '../../utils/chatInvites';

interface InviteJoinModalProps {
  inviteCodeOrChatId: string;
  onClose: () => void;
  onJoinedChat: (chatId: string) => void;
}

export const InviteJoinModal: React.FC<InviteJoinModalProps> = ({
  inviteCodeOrChatId,
  onClose,
  onJoinedChat,
}) => {
  const { profile, isCloudSession, isEmailVerificationPending } = useAuth();
  const { startDirectChatWithUser, usersDirectory, chats } = useChat();
  const hasCloudAuth = Boolean(isCloudSession && !isEmailVerificationPending && auth.currentUser);

  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [preview, setPreview] = useState<ChatInvite | null>(null);
  const [isMember, setIsMember] = useState(false);
  const [existingRequest, setExistingRequest] = useState<ChatJoinRequest | null>(null);

  const [requestMessage, setRequestMessage] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [sharedFeedback, setSharedFeedback] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const fetchInvitePreview = async () => {
    setLoading(true);
    setErrorText(null);
    try {
      const resolved = await resolveChatInvitePreview({
        codeOrUrl: inviteCodeOrChatId,
        localUsersHint: usersDirectory,
        currentUid: profile?.uid,
        hasCloudAuth,
      });
      setPreview(resolved.invite);
      setIsMember(resolved.isMember);
      setExistingRequest(resolved.existingRequest);

      const shareUrl = buildInviteShareUrl(resolved.invite.inviteCode);
      const url = await QRCode.toDataURL(shareUrl, {
        width: 280,
        margin: 2,
        color: { dark: '#19191A', light: '#FFFFFF' },
      });
      setQrDataUrl(url);
    } catch (err: any) {
      setErrorText(err?.message || 'Ссылка недействительна или устарела');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchInvitePreview();
  }, [inviteCodeOrChatId, profile?.uid, hasCloudAuth]);

  const handleJoinOrSubmitRequest = async () => {
    if (submittingAction || !preview) return;
    setSubmittingAction(true);
    setErrorText(null);
    try {
      if (preview.chatType === 'direct') {
        const targetUid = preview.ownerId;
        const knownUser =
          (targetUid === profile?.uid ? profile : null) ||
          usersDirectory.find(u => u.uid === targetUid);
        const peerObj: UserPublic = knownUser || {
          uid: targetUid,
          displayName: preview.name || 'Пользователь',
          username: preview.targetUsername || 'user',
          avatarUrl:
            preview.avatarUrl ||
            `https://ui-avatars.com/api/?name=${encodeURIComponent(
              preview.name || 'User'
            )}&background=0077FF&color=fff&bold=true`,
          bio: preview.description || '',
          status: 'online',
          privacyLastSeen: 'everyone',
          privacyPhoto: 'everyone',
          privacyCalls: 'everyone',
          followersCount: 0,
          followingCount: 0,
        };
        const openedChatId = await startDirectChatWithUser(peerObj);
        onJoinedChat(openedChatId);
        return;
      }

      const result = await submitInviteJoinOrRequest({
        invite: preview,
        message: requestMessage.trim(),
        profile: profile || null,
        hasCloudAuth,
      });

      if (result.mode === 'joined' || result.mode === 'already_member') {
        window.dispatchEvent(
          new CustomEvent('mender:chat-joined', { detail: { chatId: result.chatId } })
        );
        onJoinedChat(result.chatId);
      } else if (result.request) {
        setExistingRequest(result.request);
      }
    } catch (err: any) {
      setErrorText(err?.message || 'Ошибка отправки запроса');
    } finally {
      setSubmittingAction(false);
    }
  };

  const shareUrl = preview?.inviteCode ? buildInviteShareUrl(preview.inviteCode) : '';

  const handleCopyLink = () => {
    if (!shareUrl) return;
    navigator.clipboard
      .writeText(shareUrl)
      .then(() => {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2500);
      })
      .catch(() => {});
  };

  const handleShareLink = async () => {
    if (!shareUrl || !preview) return;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: preview.name,
          text: `Присоединяйтесь к «${preview.name}» в Mender`,
          url: shareUrl,
        });
        setSharedFeedback('Окно отправки открыто');
        setTimeout(() => setSharedFeedback(null), 2500);
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }
    navigator.clipboard
      .writeText(shareUrl)
      .then(() => {
        setSharedFeedback('Ссылка скопирована для отправки');
        setTimeout(() => setSharedFeedback(null), 2500);
      })
      .catch(() => {});
  };

  const isPendingReq = existingRequest?.status === 'pending';
  const isRejectedReq = existingRequest?.status === 'rejected';

  return createPortal(
    <div
      className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-[70]"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl p-6 shadow-2xl text-[#19191A] max-h-[90dvh] overflow-y-auto overscroll-contain"
      >
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E5EBF1] text-[#0077FF] flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#19191A]">
                {preview?.chatType === 'direct' ? 'Личный чат по QR-коду' : 'Присоединение к чату'}
              </h2>
              <p className="text-xs text-[#818C99]">Пригласительная ссылка / QR-код</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#818C99] hover:text-[#19191A] p-2 rounded-lg hover:bg-[#EDEFEF] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center text-[#818C99]">
            <Loader2 className="w-6 h-6 animate-spin text-[#0077FF] mb-2" />
            <span className="text-xs">Проверка ссылки-приглашения...</span>
          </div>
        ) : errorText && !preview ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span>{errorText}</span>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={fetchInvitePreview}
                className="px-4 py-2 rounded-lg bg-[#0077FF] text-white text-xs font-semibold cursor-pointer"
              >
                Повторить
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-[#E5EBF1] text-[#0077FF] text-xs font-semibold cursor-pointer"
              >
                Закрыть
              </button>
            </div>
          </div>
        ) : preview ? (
          <div className="space-y-4">
            {/* Chat preview card */}
            <div className="flex items-center gap-4 p-4 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6]">
              <img
                src={
                  preview.avatarUrl ||
                  `https://ui-avatars.com/api/?name=${encodeURIComponent(
                    preview.name
                  )}&background=6366f1&color=fff&bold=true`
                }
                alt={preview.name}
                className="w-16 h-16 rounded-2xl object-cover border border-[#E1E3E6] shrink-0 shadow-xs"
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <h3 className="text-base font-bold text-[#19191A] truncate">{preview.name}</h3>
                  {preview.chatType === 'direct' ? (
                    <span className="px-2 py-0.5 rounded-full bg-[#E5EBF1] text-[#0077FF] text-[10px] font-bold flex items-center gap-1 shrink-0">
                      <MessageSquare className="w-3 h-3" /> Личный чат
                    </span>
                  ) : preview.visibility === 'private' ? (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 text-[10px] font-bold flex items-center gap-1 shrink-0">
                      <Lock className="w-3 h-3" /> Закрытый
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-[#E5EBF1] text-[#0077FF] text-[10px] font-bold flex items-center gap-1 shrink-0">
                      <Globe className="w-3 h-3" /> Открытый
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#656565] line-clamp-2 mb-1.5">
                  {preview.description ||
                    (preview.chatType === 'direct'
                      ? preview.targetUsername
                        ? `@${preview.targetUsername}`
                        : 'Личный диалог Mender'
                      : preview.chatType === 'channel'
                      ? 'Сообщество Mender'
                      : 'Беседа Mender')}
                </p>
                <div className="flex items-center gap-1.5 text-xs text-[#818C99]">
                  <Users className="w-3.5 h-3.5" />
                  <span>
                    {preview.chatType === 'direct'
                      ? preview.targetUsername
                        ? `@${preview.targetUsername}`
                        : 'Личная переписка'
                      : `${preview.membersCount} участников`}
                  </span>
                </div>
              </div>
            </div>

            {qrDataUrl && (
              <div className="flex flex-col items-center justify-center p-3 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5">
                <div
                  className="p-2 rounded-xl border border-[#E1E3E6]"
                  style={{ backgroundColor: '#FFFFFF' }}
                >
                  <img src={qrDataUrl} alt="QR" className="w-32 h-32 block" />
                </div>
                <div className="grid grid-cols-2 gap-2 w-full">
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="px-3 py-2 rounded-lg bg-white border border-[#DCE1E6] hover:bg-[#EDEFEF] text-xs font-semibold text-[#19191A] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {copiedLink ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#0077FF]" />
                    )}
                    <span>{copiedLink ? 'Скопировано' : 'Копировать'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShareLink}
                    className="px-3 py-2 rounded-lg bg-[#E5EBF1] hover:bg-[#DCE5EE] text-xs font-semibold text-[#0077FF] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Поделиться</span>
                  </button>
                </div>
                {sharedFeedback && (
                  <div className="text-[11px] text-emerald-500 font-medium">{sharedFeedback}</div>
                )}
              </div>
            )}

            {errorText && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorText}</span>
              </div>
            )}

            {preview.chatType === 'direct' ? (
              <div className="space-y-3">
                {preview.ownerId === profile?.uid && (
                  <div className="p-3 rounded-xl bg-[#EBF3FF] border border-[#0077FF]/25 text-[#0077FF] text-xs leading-relaxed text-center">
                    Это ваш личный QR-код профиля. Отправьте его собеседнику, чтобы он мог сразу открыть с вами личный чат.
                  </div>
                )}
                <button
                  type="button"
                  disabled={submittingAction}
                  onClick={handleJoinOrSubmitRequest}
                  className="w-full py-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  {submittingAction && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {preview.ownerId === profile?.uid
                      ? 'Открыть Избранное / чат с собой'
                      : chats.some(
                          c =>
                            c.type === 'direct' &&
                            (c.chatId === preview.chatId || c.peerUserId === preview.ownerId)
                        )
                      ? 'Перейти в личный чат'
                      : 'Открыть личный чат'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            ) : isMember ? (
              <div className="space-y-3">
                <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 text-xs font-medium text-center">
                  Вы уже состоите в этом {preview.chatType === 'channel' ? 'канале' : 'чате'}.
                </div>
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(
                      new CustomEvent('mender:chat-joined', { detail: { chatId: preview.chatId } })
                    );
                    onJoinedChat(preview.chatId);
                    onClose();
                  }}
                  className="w-full py-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold shadow-xs transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>Открыть чат</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            ) : isPendingReq ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-600 text-xs space-y-1 text-center">
                  <div className="flex items-center justify-center gap-1.5 font-bold">
                    <UserCheck className="w-4 h-4" />
                    <span>Заявка на вступление отправлена</span>
                  </div>
                  <p>
                    Ожидает одобрения администратором этого{' '}
                    {preview.chatType === 'channel' ? 'канала' : 'чата'}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full py-3 rounded-xl bg-[#EDEFEF] hover:bg-[#E1E3E6] text-[#19191A] text-xs font-semibold transition-colors cursor-pointer"
                >
                  Понятно
                </button>
              </div>
            ) : preview.joinByRequest ? (
              <div className="space-y-3">
                {isRejectedReq && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs text-center">
                    Предыдущая заявка была отклонена. Вы можете подать новую заявку.
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-[#656565] mb-1">
                    Сообщение администраторам (необязательно)
                  </label>
                  <textarea
                    value={requestMessage}
                    onChange={e => setRequestMessage(e.target.value)}
                    placeholder="Например: Подаю заявку на вступление..."
                    rows={2}
                    className="w-full bg-[#F2F3F5] border border-[#DCE1E6] rounded-lg py-2 px-3 text-[#19191A] text-sm focus:outline-none focus:border-[#0077FF] focus:bg-white resize-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={submittingAction}
                  onClick={handleJoinOrSubmitRequest}
                  className="w-full py-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  {submittingAction && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {isRejectedReq ? 'Подать заявку повторно' : 'Подать заявку на вступление'}
                  </span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={submittingAction}
                onClick={handleJoinOrSubmitRequest}
                className="w-full py-3 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                {submittingAction && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  Присоединиться к {preview.chatType === 'channel' ? 'каналу' : 'группе'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
};

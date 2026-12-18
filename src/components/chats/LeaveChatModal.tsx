import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useChat } from '../../context/ChatContext';
import { auth } from '../../firebase';
import { resolveApiUrl } from '../../utils/api';
import { X, LogOut, ArrowRightLeft, Loader2, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';

interface LeaveChatModalProps {
  chatId: string;
  chatName: string;
  chatType: 'group' | 'channel';
  isOwner: boolean;
  initialStep?: 'choose' | 'transfer' | 'confirm_leave';
  onClose: () => void;
  onLeft?: () => void;
}

export const LeaveChatModal: React.FC<LeaveChatModalProps> = ({
  chatId,
  chatName,
  chatType,
  isOwner,
  initialStep,
  onClose,
  onLeft,
}) => {
  const { leaveChat } = useChat();

  const [step, setStep] = useState<'choose' | 'transfer' | 'confirm_leave'>(
    initialStep || (isOwner ? 'choose' : 'confirm_leave')
  );
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [eligibleAdmins, setEligibleAdmins] = useState<Array<{ userId: string; displayName: string; avatarUrl: string; role: string }>>([]);
  const [selectedAdminUid, setSelectedAdminUid] = useState<string>('');
  const [activeTransfer, setActiveTransfer] = useState<any | null>(null);
  const [fetchingAdmins, setFetchingAdmins] = useState(false);

  const typeGenLabel = chatType === 'channel' ? 'канала' : 'группы';
  const typeAccLabel = chatType === 'channel' ? 'канал' : 'группу';

  useEffect(() => {
    if (step === 'transfer') {
      void fetchTransferStatus();
    }
  }, [step, chatId]);

  const fetchTransferStatus = async () => {
    setFetchingAdmins(true);
    setErrorText(null);
    try {
      const idToken = await auth.currentUser?.getIdToken?.();
      const res = await fetch(resolveApiUrl(`/api/chats/ownership-transfer/status?chatId=${encodeURIComponent(chatId)}`), {
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить список администраторов');

      setEligibleAdmins(data.eligibleAdmins || []);
      setActiveTransfer(data.activeTransfer || null);
      if (data.eligibleAdmins?.length > 0) {
        setSelectedAdminUid(prev =>
          prev && data.eligibleAdmins.some((a: any) => a.userId === prev)
            ? prev
            : data.eligibleAdmins[0].userId
        );
      }
    } catch (err: any) {
      setErrorText(err?.message || 'Ошибка загрузки администраторов');
    } finally {
      setFetchingAdmins(false);
    }
  };

  const handleOrdinaryLeave = async () => {
    if (loading) return;
    setLoading(true);
    setErrorText(null);
    try {
      const idToken = await auth.currentUser?.getIdToken?.();
      let serverHandled = false;
      if (idToken) {
        try {
          const res = await fetch(resolveApiUrl('/api/chats/leave'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ chatId }),
          });
          if (res.ok) {
            serverHandled = true;
          }
        } catch {
          // fallback to client Firestore / offline leave
        }
      }
      await leaveChat(chatId, serverHandled ? { serverAlreadyHandled: true } : undefined);
      onLeft?.();
      onClose();
    } catch (err: any) {
      setErrorText(err?.message || 'Ошибка при выходе из чата');
    } finally {
      setLoading(false);
    }
  };

  const handleCancelActiveTransfer = async () => {
    if (loading || !activeTransfer?.transferId) return;
    setLoading(true);
    setErrorText(null);
    try {
      const idToken = await auth.currentUser?.getIdToken?.();
      const res = await fetch(resolveApiUrl('/api/chats/ownership-transfer/cancel'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ transferId: activeTransfer.transferId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось отменить активное предложение');
      setActiveTransfer(null);
      await fetchTransferStatus();
    } catch (err: any) {
      setErrorText(err?.message || 'Ошибка отмены предложения');
    } finally {
      setLoading(false);
    }
  };

  const handleInitiateTransfer = async () => {
    if (loading || !selectedAdminUid) return;
    setLoading(true);
    setErrorText(null);
    try {
      const idToken = await auth.currentUser?.getIdToken?.();
      const res = await fetch(resolveApiUrl('/api/chats/ownership-transfer/initiate'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          chatId,
          targetAdminUid: selectedAdminUid,
          allowRetry: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось отправить предложение о передаче прав');

      setActiveTransfer(data.transfer);
      onLeft?.();
      onClose();
      window.dispatchEvent(new CustomEvent('mender:open-channels-bot'));
    } catch (err: any) {
      setErrorText(err?.message || 'Ошибка передачи прав');
    } finally {
      setLoading(false);
    }
  };

  const modalContent = (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-[200]"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl p-6 shadow-2xl text-[#19191A] animate-in fade-in zoom-in-95 duration-150"
      >
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              {step === 'transfer' ? <ArrowRightLeft className="w-5 h-5" /> : <LogOut className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base font-bold text-[#19191A]">
                {step === 'transfer' ? 'Передача прав и выход' : `Покинуть ${typeAccLabel}`}
              </h2>
              <p className="text-xs text-[#818C99] truncate max-w-[240px]">„{chatName}“</p>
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

        {errorText && (
          <div className="mb-4 p-3 rounded-xl bg-[#FFEAEA] border border-[#FFCCCC] text-[#E64646] text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorText}</span>
          </div>
        )}

        {isOwner && step === 'choose' && (
          <div className="space-y-3">
            <p className="text-xs text-[#656565] leading-relaxed">
              Вы являетесь владельцем этого {typeGenLabel}. Вы можете выйти без передачи прав (владение останется за вами) или передать права администратору.
            </p>

            <button
              type="button"
              onClick={() => setStep('transfer')}
              className="w-full flex items-center justify-between p-3.5 rounded-xl border border-[#0077FF]/30 bg-[#E5EBF1]/50 hover:bg-[#E5EBF1] text-[#0077FF] transition-all cursor-pointer text-left group"
            >
              <div className="flex items-center gap-3">
                <ArrowRightLeft className="w-5 h-5 text-[#0077FF] shrink-0" />
                <div>
                  <div className="text-xs font-bold text-[#19191A]">Покинуть и передать права</div>
                  <div className="text-[11px] text-[#818C99]">Предложить владение администратору</div>
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setStep('confirm_leave')}
              className="w-full flex items-center justify-between p-3.5 rounded-xl border border-[#E1E3E6] bg-[#F7F8FA] hover:bg-[#EDEFEF] text-[#19191A] transition-all cursor-pointer text-left"
            >
              <div className="flex items-center gap-3">
                <LogOut className="w-5 h-5 text-[#656565] shrink-0" />
                <div>
                  <div className="text-xs font-bold text-[#19191A]">Покинуть без передачи прав</div>
                  <div className="text-[11px] text-[#818C99]">Выйти из списка чатов (права владельца сохранятся)</div>
                </div>
              </div>
            </button>
          </div>
        )}

        {step === 'confirm_leave' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] text-xs text-[#656565] space-y-2">
              <p className="font-semibold text-[#19191A]">Вы уверены, что хотите покинуть {typeAccLabel}?</p>
              {isOwner ? (
                <p>Вы останетесь владельцем, но {typeAccLabel} исчезнет из вашего списка чатов.</p>
              ) : (
                <p>Все сообщения и медиафайлы останутся в истории.</p>
              )}
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => (isOwner ? setStep('choose') : onClose())}
                className="px-4 py-2 rounded-lg text-[#656565] hover:text-[#19191A] hover:bg-[#EDEFEF] text-xs font-semibold transition-colors cursor-pointer"
              >
                {isOwner ? 'Назад' : 'Отмена'}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleOrdinaryLeave}
                className="px-5 py-2 rounded-lg bg-[#E64646] hover:bg-[#D63030] disabled:opacity-50 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer flex items-center gap-2"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Покинуть</span>
              </button>
            </div>
          </div>
        )}

        {step === 'transfer' && (
          <div className="space-y-4">
            {fetchingAdmins ? (
              <div className="py-10 flex flex-col items-center justify-center text-[#818C99]">
                <Loader2 className="w-6 h-6 animate-spin text-[#0077FF] mb-2" />
                <span className="text-xs">Загрузка администраторов...</span>
              </div>
            ) : activeTransfer ? (
              <div className="space-y-3">
                <div className="p-4 rounded-xl bg-[#FFF8E1] border border-[#FFE082] text-xs text-[#6D4C00] space-y-1.5">
                  <div className="flex items-center gap-1.5 font-bold text-[#19191A]">
                    <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Активное предложение ожидает подтверждения</span>
                  </div>
                  <p>
                    Запрос отправлен администратору <strong>{activeTransfer.targetAdminName || 'Администратор'}</strong> через бота «Управление каналами и группами». Вы остаётесь владельцем до его подтверждения.
                  </p>
                </div>
                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep('choose')}
                    className="px-4 py-2 rounded-lg text-[#656565] hover:text-[#19191A] hover:bg-[#EDEFEF] text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Назад
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleCancelActiveTransfer}
                    className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Отменить и выбрать другого</span>
                  </button>
                </div>
              </div>
            ) : eligibleAdmins.length === 0 ? (
              <div className="space-y-3">
                <div className="p-4 rounded-xl bg-[#FFEAEA] border border-[#FFCCCC] text-xs text-[#E64646] space-y-1">
                  <p className="font-bold">Нет доступных администраторов</p>
                  <p>В этом чате нет других участников с ролью «Администратор». Назначьте администратора перед передачей прав или выберите обычный выход.</p>
                </div>
                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep('choose')}
                    className="px-4 py-2 rounded-lg text-[#656565] hover:text-[#19191A] hover:bg-[#EDEFEF] text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Назад
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep('confirm_leave')}
                    className="px-4 py-2 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Покинуть без передачи
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-[#656565] mb-2">
                    Выберите администратора для передачи прав ({eligibleAdmins.length}):
                  </label>
                  <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                    {eligibleAdmins.map(admin => {
                      const isSelected = selectedAdminUid === admin.userId;
                      return (
                        <div
                          key={admin.userId}
                          onClick={() => setSelectedAdminUid(admin.userId)}
                          className={`flex items-center justify-between p-3 rounded-xl border transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-[#E5EBF1] border-[#0077FF] text-[#19191A]'
                              : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:bg-[#EDEFEF]'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <img
                              src={admin.avatarUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(admin.displayName)}&background=6366f1&color=fff&bold=true`}
                              alt={admin.displayName}
                              className="w-9 h-9 rounded-full object-cover border border-[#E1E3E6]"
                            />
                            <div>
                              <h4 className="text-sm font-semibold text-[#19191A]">{admin.displayName}</h4>
                              <span className="text-[10px] px-2 py-0.5 rounded bg-white/80 border border-[#DCE1E6] text-[#0077FF] font-medium">
                                Администратор
                              </span>
                            </div>
                          </div>
                          <div
                            className={`w-5 h-5 rounded-full flex items-center justify-center border ${
                              isSelected
                                ? 'bg-[#0077FF] border-[#0077FF] text-white'
                                : 'border-[#DCE1E6] bg-white'
                            }`}
                          >
                            {isSelected && <CheckCircle2 className="w-3.5 h-3.5" />}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <p className="text-[11px] text-[#818C99]">
                  Бот «Управление каналами и группами» отправит выбранному администратору запрос на принятие прав. Пока он не примет запрос, вы остаётесь владельцем. Личная подписка Mender+ не передаётся новому владельцу, а старые истории сохраняются.
                </p>

                <div className="flex justify-end gap-2.5 pt-3 border-t border-[#E1E3E6]">
                  <button
                    type="button"
                    onClick={() => setStep('choose')}
                    className="px-4 py-2 rounded-lg text-[#656565] hover:text-[#19191A] hover:bg-[#EDEFEF] text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Назад
                  </button>
                  <button
                    type="button"
                    disabled={loading || !selectedAdminUid}
                    onClick={handleInitiateTransfer}
                    className="px-5 py-2 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer flex items-center gap-2"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>Предложить права и выйти</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};


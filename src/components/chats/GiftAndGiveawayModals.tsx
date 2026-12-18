import React, { useState } from 'react';
import { Gift, Sparkles, Trophy, X, Loader2, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { resolveApiUrl } from '../../utils/api';
import {
  GIFT_DURATION_OPTIONS,
  type GiftDurationDays,
} from '../../utils/menderPlus';
import type { MenderPlusGift, MenderPlusGiveaway, Message } from '../../types';

interface SendGiftModalProps {
  chatId: string;
  recipientId: string;
  recipientName: string;
  onClose: () => void;
  onSent?: (gift: MenderPlusGift, message?: Message) => void;
}

export const SendGiftModal: React.FC<SendGiftModalProps> = ({
  chatId,
  recipientId,
  recipientName,
  onClose,
  onSent,
}) => {
  const { profile, getSyncAuthHeader } = useAuth();
  const [days, setDays] = useState<GiftDurationDays>(30);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/gifts/send'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          chatId,
          recipientId,
          durationDays: days,
          note: note.trim(),
          senderName: profile?.displayName,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        gift?: MenderPlusGift;
        message?: Message;
      };
      if (!res.ok || !data.gift) {
        setErr(data.error || 'Не удалось отправить подарок');
        return;
      }
      onSent?.(data.gift, data.message);
      onClose();
    } catch (error: any) {
      setErr(error?.message || 'Ошибка отправки подарка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={e => e.stopPropagation()}
        className="w-full max-w-sm bg-white rounded-2xl border border-[#E1E3E6] shadow-2xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 flex items-center justify-center">
              <Gift className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-[#19191A]">Подарить Mender+</h4>
              <p className="text-[11px] text-[#818C99] truncate">Получатель: {recipientName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#656565] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-bold text-[#656565]">Срок подарка</div>
          <div className="grid grid-cols-3 gap-2">
            {GIFT_DURATION_OPTIONS.map(optDays => (
              <button
                key={optDays}
                type="button"
                onClick={() => setDays(optDays)}
                className={`py-2.5 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                  days === optDays
                    ? 'border-amber-500 bg-amber-50 text-amber-700'
                    : 'border-[#E1E3E6] hover:bg-[#F5F6F8] text-[#19191A]'
                }`}
              >
                {optDays} дней
              </button>
            ))}
          </div>
        </div>

        <input
          type="text"
          maxLength={240}
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="Пожелание к подарку (необязательно)"
          className="w-full px-3 py-2 rounded-xl border border-[#DCE1E8] text-xs outline-none focus:border-[#0077FF]"
        />

        {err && (
          <div className="px-3 py-2 rounded-xl bg-[#FFF1F0] border border-[#FECACA] text-xs font-semibold text-[#C62828]">
            {err}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl bg-[#F0F2F5] text-xs font-semibold text-[#19191A] cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Отправить подарок</span>
          </button>
        </div>
      </form>
    </div>
  );
};

interface CreateGiveawayModalProps {
  chatId: string;
  chatName: string;
  onClose: () => void;
  onCreated?: (giveaway: MenderPlusGiveaway, message?: Message) => void;
}

export const CreateGiveawayModal: React.FC<CreateGiveawayModalProps> = ({
  chatId,
  chatName,
  onClose,
  onCreated,
}) => {
  const { profile, getSyncAuthHeader } = useAuth();
  const [winnersCount, setWinnersCount] = useState(1);
  const [durationDays, setDurationDays] = useState<GiftDurationDays>(30);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/giveaways/create'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          chatId,
          winnersCount,
          durationDays,
          creatorName: profile?.displayName,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        giveaway?: MenderPlusGiveaway;
        message?: Message;
      };
      if (!res.ok || !data.giveaway) {
        setErr(data.error || 'Не удалось создать розыгрыш');
        return;
      }
      onCreated?.(data.giveaway, data.message);
      onClose();
    } catch (error: any) {
      setErr(error?.message || 'Ошибка создания розыгрыша');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={e => e.stopPropagation()}
        className="w-full max-w-sm bg-white rounded-2xl border border-[#E1E3E6] shadow-2xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-violet-500/15 text-violet-600 flex items-center justify-center">
              <Trophy className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-[#19191A]">Розыгрыш Mender+</h4>
              <p className="text-[11px] text-[#818C99] truncate">{chatName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#656565] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-bold text-[#656565] flex items-center justify-between">
            <span>Количество победителей (1–50)</span>
            <span className="text-[#0077FF]">{winnersCount}</span>
          </label>
          <input
            type="number"
            min={1}
            max={50}
            value={winnersCount}
            onChange={e =>
              setWinnersCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
            }
            className="w-full px-3 py-2 rounded-xl border border-[#DCE1E8] text-xs outline-none focus:border-[#0077FF]"
          />
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-bold text-[#656565]">Срок подписки для победителей</div>
          <div className="grid grid-cols-3 gap-2">
            {GIFT_DURATION_OPTIONS.map(optDays => (
              <button
                key={optDays}
                type="button"
                onClick={() => setDurationDays(optDays)}
                className={`py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                  durationDays === optDays
                    ? 'border-violet-500 bg-violet-50 text-violet-700'
                    : 'border-[#E1E3E6] hover:bg-[#F5F6F8] text-[#19191A]'
                }`}
              >
                {optDays} дней
              </button>
            ))}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-[#F7F8FA] text-[11px] text-[#656565] flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-violet-500 shrink-0" />
          <span>Победители выбираются случайно и честно на сервере Mender.</span>
        </div>

        {err && (
          <div className="px-3 py-2 rounded-xl bg-[#FFF1F0] border border-[#FECACA] text-xs font-semibold text-[#C62828]">
            {err}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl bg-[#F0F2F5] text-xs font-semibold text-[#19191A] cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Запустить розыгрыш</span>
          </button>
        </div>
      </form>
    </div>
  );
};

interface InteractiveMessageCardProps {
  msg: Message;
  myUid: string;
  isChatAdminOrOwner: boolean;
  giftsMap: Record<string, MenderPlusGift>;
  giveawaysMap: Record<string, MenderPlusGiveaway>;
  onRefreshInteractive: () => void;
}

export const MenderPlusInteractiveCard: React.FC<InteractiveMessageCardProps> = ({
  msg,
  myUid,
  isChatAdminOrOwner,
  giftsMap,
  giveawaysMap,
  onRefreshInteractive,
}) => {
  const { getSyncAuthHeader, refreshMenderPlusStatus } = useAuth();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (msg.giftId) {
    const gift = giftsMap[msg.giftId];
    const status = gift?.status || 'pending';
    const isRecipient = (gift?.recipientId || msg.giftRecipientId) === myUid;
    const days = gift?.durationDays || msg.giftDays || 30;

    const handleClaimGift = async () => {
      setBusy(true);
      setFeedback(null);
      try {
        const headers = await getSyncAuthHeader();
        const res = await fetch(resolveApiUrl('/api/mender-plus/gifts/claim'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ giftId: msg.giftId }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setFeedback(data.error || 'Не удалось принять подарок');
          return;
        }
        setFeedback('Подарок активирован!');
        await refreshMenderPlusStatus();
        onRefreshInteractive();
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="mt-2 rounded-xl border border-amber-300/70 bg-gradient-to-br from-amber-50 to-orange-50 p-3 text-[#19191A] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-700">
            <Gift className="w-4 h-4" />
            <span>Подарок Mender+ · {days} дней</span>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/80 text-amber-700">
            {status === 'claimed' ? 'Активирован ✓' : 'Ожидает'}
          </span>
        </div>
        {isRecipient && status === 'pending' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleClaimGift()}
            className="w-full py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Активация...' : 'Принять подарок'}
          </button>
        )}
        {feedback && <div className="text-[11px] font-semibold text-amber-800">{feedback}</div>}
      </div>
    );
  }

  if (msg.giveawayId) {
    const gw = giveawaysMap[msg.giveawayId];
    const participants = gw?.participantIds || [];
    const joined = participants.includes(myUid);
    const isCompleted = gw?.status === 'completed';

    const handleJoin = async () => {
      setBusy(true);
      setFeedback(null);
      try {
        const headers = await getSyncAuthHeader();
        const res = await fetch(resolveApiUrl('/api/mender-plus/giveaways/join'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ giveawayId: msg.giveawayId }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setFeedback(data.error || 'Не удалось присоединиться');
          return;
        }
        onRefreshInteractive();
      } finally {
        setBusy(false);
      }
    };

    const handleDraw = async () => {
      setBusy(true);
      setFeedback(null);
      try {
        const headers = await getSyncAuthHeader();
        const res = await fetch(resolveApiUrl('/api/mender-plus/giveaways/draw'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ giveawayId: msg.giveawayId }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setFeedback(data.error || 'Не удалось подвести итоги');
          return;
        }
        await refreshMenderPlusStatus();
        onRefreshInteractive();
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="mt-2 rounded-xl border border-violet-300/70 bg-gradient-to-br from-violet-50 to-indigo-50 p-3 text-[#19191A] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-violet-700">
            <Trophy className="w-4 h-4" />
            <span>
              Розыгрыш Mender+ ({gw?.winnersCount || msg.giveawayWinnersCount || 1} по{' '}
              {gw?.durationDays || msg.giveawayDays || 30} дн.)
            </span>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/80 text-violet-700 flex items-center gap-1">
            <Users className="w-3 h-3" />
            <span>{participants.length}</span>
          </span>
        </div>

        {isCompleted ? (
          <div className="text-[11px] font-semibold text-violet-900 bg-white/70 rounded-lg p-2">
            Победители:{' '}
            {gw.winnerIds.length > 0
              ? gw.winnerIds.map(id => gw.winnerNames?.[id] || id).join(', ')
              : 'нет участников'}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={busy || joined}
              onClick={() => void handleJoin()}
              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-70 ${
                joined
                  ? 'bg-emerald-500/15 text-emerald-700'
                  : 'bg-violet-600 hover:bg-violet-700 text-white'
              }`}
            >
              {joined ? 'Вы участвуете ✓' : 'Участвовать'}
            </button>
            {isChatAdminOrOwner && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDraw()}
                className="py-1.5 px-3 rounded-lg bg-white hover:bg-violet-100 border border-violet-300 text-violet-700 text-xs font-bold cursor-pointer"
              >
                Подвести итоги
              </button>
            )}
          </div>
        )}
        {feedback && <div className="text-[11px] font-semibold text-rose-700">{feedback}</div>}
      </div>
    );
  }

  return null;
};

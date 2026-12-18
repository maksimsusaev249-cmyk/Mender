import React, { useState } from 'react';
import {
  Star,
  Check,
  Sparkles,
  Clock,
  CreditCard,
  ShieldCheck,
  Film,
  Smile,
  Gift,
  Bookmark,
  Radio,
  AlertCircle,
  Loader2,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { resolveApiUrl } from '../../utils/api';
import {
  MENDER_PLUS_BADGE_STYLES,
  FREE_DAILY_VIDEO_STORIES,
  PLUS_DAILY_VIDEO_STORIES,
  FREE_REACTION_LIMIT_PER_MSG,
  PLUS_REACTION_LIMIT_PER_MSG,
  formatMenderPlusRemaining,
  type MenderPlusBadgeStyle,
} from '../../utils/menderPlus';
import { MenderPlusBadge } from '../common/MenderPlusBadge';
import { HighlightsStrip } from '../stories/StoriesAndHighlights';

export const MenderPlusSettingsPanel: React.FC = () => {
  const {
    profile,
    menderPlus,
    menderPlusServerStatus,
    claimMenderPlusTrial,
    updateMenderPlusBadge,
    refreshMenderPlusStatus,
    getSyncAuthHeader,
  } = useAuth();

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [selectedPlanDays, setSelectedPlanDays] = useState<30 | 90 | 365>(30);

  const handleClaimTrial = async () => {
    setNotice(null);
    setBusyAction('trial');
    try {
      await claimMenderPlusTrial();
      setNotice({
        type: 'ok',
        text: 'Пробный период Mender+ на 30 дней активирован! Карта не требуется.',
      });
    } catch (err: any) {
      setNotice({ type: 'err', text: err?.message || 'Не удалось активировать пробный период' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectBadge = async (styleId: MenderPlusBadgeStyle) => {
    setNotice(null);
    setBusyAction(`badge_${styleId}`);
    try {
      await updateMenderPlusBadge({ badgeStyle: styleId, showBadge: true });
      setNotice({ type: 'ok', text: 'Оформление звёздочки сохранено и обновлено везде.' });
    } catch (err: any) {
      setNotice({ type: 'err', text: err?.message || 'Не удалось обновить значок' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleBadgeVisibility = async () => {
    setNotice(null);
    setBusyAction('toggle_badge');
    try {
      await updateMenderPlusBadge({
        badgeStyle: menderPlus.badgeStyle,
        showBadge: !menderPlus.showBadge,
      });
    } catch (err: any) {
      setNotice({ type: 'err', text: err?.message || 'Не удалось переключить значок' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartCheckout = async (provider: 'yookassa' | 'stripe') => {
    setNotice(null);
    setBusyAction(`pay_${provider}`);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/billing/checkout'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ provider, planDays: selectedPlanDays }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        checkoutUrl?: string;
        error?: string;
        configured?: boolean;
      };
      if (!res.ok || !data.checkoutUrl) {
        setNotice({
          type: 'err',
          text:
            data.error ||
            'Платёжная система ещё не подключена на сервере (нужны ключи Stripe или ЮKassa).',
        });
        return;
      }
      window.location.assign(data.checkoutUrl);
    } catch (err: any) {
      setNotice({ type: 'err', text: err?.message || 'Ошибка перехода к оплате' });
    } finally {
      setBusyAction(null);
    }
  };

  const billing = menderPlusServerStatus?.billing;
  const usedVideoToday = menderPlusServerStatus?.todayVideoStoriesUsed ?? 0;

  return (
    <div className="space-y-4">
      {/* Статус подписки Mender+ */}
      <div className="bg-white border border-[#E1E3E6] rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center text-white shadow-sm shrink-0 ${
                menderPlus.isActive
                  ? 'bg-gradient-to-br from-amber-400 via-orange-500 to-fuchsia-500'
                  : 'bg-[#F0F2F5] text-[#818C99]'
              }`}
            >
              <Star className={`w-6 h-6 ${menderPlus.isActive ? 'fill-white' : ''}`} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-extrabold text-[#19191A]">Mender+</h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    menderPlus.isActive
                      ? 'bg-amber-500/15 text-amber-700'
                      : menderPlus.status === 'expired'
                      ? 'bg-rose-500/15 text-rose-700'
                      : 'bg-[#F0F2F5] text-[#656565]'
                  }`}
                >
                  {menderPlus.isTrial
                    ? 'Пробный период (30 дней)'
                    : menderPlus.isActive
                    ? 'Активна'
                    : menderPlus.status === 'expired'
                    ? 'Завершена (бесплатный тариф)'
                    : 'Бесплатный тариф'}
                </span>
              </div>
              <div className="text-xs text-[#656565] mt-1 flex items-center gap-1.5 flex-wrap">
                <Clock className="w-3.5 h-3.5 text-[#818C99]" />
                {menderPlus.isActive ? (
                  <span>
                    Осталось:{' '}
                    <strong className="text-[#19191A]">
                      {formatMenderPlusRemaining(menderPlus)}
                    </strong>{' '}
                    (до {new Date(menderPlus.expiresAtMs).toLocaleDateString('ru-RU')})
                  </span>
                ) : (
                  <span>
                    {menderPlus.trialUsed
                      ? 'Пробный период уже использован · действуют базовые лимиты'
                      : 'Доступен бесплатный пробный период на 30 дней без карты'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshMenderPlusStatus()}
              className="px-3 py-1.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] cursor-pointer"
            >
              Обновить статус
            </button>
          </div>
        </div>

        {/* Пробный период 30 дней без банковской карты */}
        {menderPlus.canClaimTrial && (
          <div className="rounded-2xl border border-amber-300/70 bg-gradient-to-r from-amber-50 via-orange-50 to-yellow-50 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-[#19191A] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <span>30 дней Mender+ бесплатно</span>
              </div>
              <div className="text-xs text-[#656565] mt-0.5">
                Только один раз на аккаунт · банковская карта не требуется · после окончания тариф автоматически вернётся к бесплатному.
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction === 'trial'}
              onClick={handleClaimTrial}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
            >
              {busyAction === 'trial' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Активировать 30 дней бесплатно</span>
            </button>
          </div>
        )}

        {notice && (
          <div
            className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 ${
              notice.type === 'ok'
                ? 'bg-[#E9F9EE] text-[#1D7A36] border border-[#B7E7C4]'
                : 'bg-[#FFF1F0] text-[#C62828] border border-[#FECACA]'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{notice.text}</span>
          </div>
        )}

        {/* Сравнение лимитов и возможностей */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          {[
            {
              icon: Star,
              title: 'Значок профиля ⭐',
              desc: menderPlus.isActive
                ? 'Активен возле имени в профиле, чатах и новостях'
                : 'Оформляемая звёздочка возле имени',
              badge: menderPlus.isActive ? 'Активно' : 'В Mender+',
            },
            {
              icon: Smile,
              title: 'Реакции на сообщения',
              desc: `Сейчас: до ${menderPlus.reactionLimit} на сообщение (Бесплатно: ${FREE_REACTION_LIMIT_PER_MSG}, Mender+: ${PLUS_REACTION_LIMIT_PER_MSG})`,
              badge: `${menderPlus.reactionLimit} / соообщ.`,
            },
            {
              icon: Film,
              title: 'Видеоистории в «Новостях»',
              desc: `Использовано сегодня: ${usedVideoToday} из ${menderPlus.dailyVideoStoryLimit} (Бесплатно: ${FREE_DAILY_VIDEO_STORIES}, Mender+: ${PLUS_DAILY_VIDEO_STORIES})`,
              badge: `${usedVideoToday}/${menderPlus.dailyVideoStoryLimit}`,
            },
            {
              icon: Radio,
              title: 'Истории каналов и сообществ',
              desc: 'Публикация от имени канала/сообщества проверяется по подписке текущего владельца',
              badge: menderPlus.isActive ? 'Доступно' : 'Нужен Mender+',
            },
            {
              icon: Bookmark,
              title: 'Актуальное (Highlights)',
              desc: 'Подборки историй для профиля, каналов и сообществ (после окончания доступны для чтения)',
              badge: menderPlus.isActive ? 'Редактирование' : 'Только просмотр',
            },
            {
              icon: Gift,
              title: 'Подарки и розыгрыши',
              desc: 'Подарки на 7, 30, 90 дней в ЛС и честные серверные розыгрыши в группах и каналах',
              badge: 'Доступно',
            },
          ].map(item => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="p-3 rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] flex items-start gap-2.5"
              >
                <div className="w-8 h-8 rounded-lg bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[#19191A] truncate">{item.title}</div>
                    <span className="text-[10px] font-bold text-[#0077FF] shrink-0">
                      {item.badge}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#656565] mt-0.5 leading-snug">{item.desc}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Выбор оформления звёздочки ⭐ */}
      <div className="bg-white border border-[#E1E3E6] rounded-2xl p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h4 className="text-sm font-bold text-[#19191A] flex items-center gap-2">
              <span>Значок звёздочки возле имени</span>
              {profile && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#F5F6F8] text-xs font-semibold">
                  <span>{profile.displayName}</span>
                  <MenderPlusBadge
                    active={menderPlus.isActive}
                    badgeStyle={menderPlus.badgeStyle}
                    user={{ ...profile, menderPlusShowBadge: menderPlus.showBadge }}
                  />
                </span>
              )}
            </h4>
            <p className="text-xs text-[#818C99] mt-0.5">
              Отображается в профиле, списке чатов, сообщениях и новостях.
            </p>
          </div>
          {menderPlus.isActive && (
            <button
              type="button"
              disabled={busyAction === 'toggle_badge'}
              onClick={handleToggleBadgeVisibility}
              className="px-3 py-1.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] flex items-center gap-1.5 cursor-pointer"
            >
              {menderPlus.showBadge ? (
                <>
                  <Eye className="w-3.5 h-3.5 text-[#0077FF]" />
                  <span>Показывать</span>
                </>
              ) : (
                <>
                  <EyeOff className="w-3.5 h-3.5 text-[#818C99]" />
                  <span>Скрыт</span>
                </>
              )}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {MENDER_PLUS_BADGE_STYLES.map(opt => {
            const isSelected = menderPlus.badgeStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={!menderPlus.isActive || busyAction === `badge_${opt.id}`}
                onClick={() => handleSelectBadge(opt.id)}
                className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer disabled:opacity-55 ${
                  isSelected
                    ? 'border-[#0077FF] bg-[#EBF3FF]/60'
                    : 'border-[#E1E3E6] hover:bg-[#F5F6F8]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-full bg-gradient-to-br ${opt.gradientClass} text-white flex items-center justify-center shrink-0`}
                  >
                    <Star className="w-3.5 h-3.5 fill-current" />
                  </span>
                  <span className="text-xs font-semibold text-[#19191A] truncate">
                    {opt.label}
                  </span>
                </div>
                {isSelected && <Check className="w-4 h-4 text-[#0077FF] shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Моё Актуальное (Highlights) */}
      {profile?.uid && (
        <div className="bg-white border border-[#E1E3E6] rounded-2xl p-5 shadow-xs">
          <HighlightsStrip
            ownerType="user"
            ownerId={profile.uid}
            ownerName={profile.displayName}
            canEdit={menderPlus.isActive}
          />
        </div>
      )}

      {/* Подключение и оформление оплаты */}
      <div className="bg-white border border-[#E1E3E6] rounded-2xl p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-[#0077FF]" />
            <h4 className="text-sm font-bold text-[#19191A]">Оплата подписки</h4>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#656565]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#2EA043]" />
            <span>Проверка и активация на сервере</span>
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {[
            { days: 30 as const, label: '1 месяц', price: '299 ₽' },
            { days: 90 as const, label: '3 месяца', price: '799 ₽' },
            { days: 365 as const, label: '1 год', price: '2 490 ₽' },
          ].map(plan => (
            <button
              key={plan.days}
              type="button"
              onClick={() => setSelectedPlanDays(plan.days)}
              className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                selectedPlanDays === plan.days
                  ? 'border-[#0077FF] bg-[#EBF3FF]/70'
                  : 'border-[#E1E3E6] hover:bg-[#F5F6F8]'
              }`}
            >
              <div className="text-xs font-bold text-[#19191A]">{plan.label}</div>
              <div className="text-sm font-extrabold text-[#0077FF] mt-0.5">{plan.price}</div>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction === 'pay_yookassa'}
            onClick={() => handleStartCheckout('yookassa')}
            className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066DB] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
          >
            {busyAction === 'pay_yookassa' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              Оплатить через ЮKassa{billing && !billing.yookassaConfigured ? ' (ключ не задан)' : ''}
            </span>
          </button>
          <button
            type="button"
            disabled={busyAction === 'pay_stripe'}
            onClick={() => handleStartCheckout('stripe')}
            className="px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#19191A] text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
          >
            {busyAction === 'pay_stripe' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              Оплатить через Stripe{billing && !billing.stripeConfigured ? ' (ключ не задан)' : ''}
            </span>
          </button>
        </div>

        {(!billing || !billing.anyConfigured) && (
          <p className="text-[11px] text-[#818C99] leading-relaxed">
            Платёжная интеграция подготовлена (`POST /api/mender-plus/billing/checkout` и webhook с проверкой подписи), но ключи кассы (`YOOKASSA_SHOP_ID`/`YOOKASSA_SECRET_KEY` или `STRIPE_SECRET_KEY`) не заданы на сервере — фиктивное списание не имитируется.
          </p>
        )}
      </div>
    </div>
  );
};

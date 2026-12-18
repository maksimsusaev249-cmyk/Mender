import React, { useState } from 'react';
import {
  Star,
  Check,
  Sparkles,
  Clock,
  CreditCard,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { resolveApiUrl } from '../../utils/api';
import {
  MENDER_PLUS_BADGE_STYLES,
  MENDER_PLUS_PLAN_OPTIONS,
  MENDER_PLUS_DEFAULT_TRIAL_DAYS,
  FREE_DAILY_VIDEO_STORIES,
  PLUS_DAILY_VIDEO_STORIES,
  FREE_REACTION_LIMIT_PER_MSG,
  PLUS_REACTION_LIMIT_PER_MSG,
  formatMenderPlusRemaining,
  type MenderPlusBadgeStyle,
  type MenderPlusPlanDays,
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
  const [selectedPlanDays, setSelectedPlanDays] = useState<MenderPlusPlanDays>(
    MENDER_PLUS_DEFAULT_TRIAL_DAYS
  );

  const selectedPlan =
    MENDER_PLUS_PLAN_OPTIONS.find(p => p.days === selectedPlanDays) || MENDER_PLUS_PLAN_OPTIONS[0];

  const handleClaimTrial = async () => {
    setNotice(null);
    setBusyAction('trial');
    try {
      await claimMenderPlusTrial(selectedPlan.days);
      setNotice({
        type: 'ok',
        text: `Пробный период Mender+ на ${selectedPlan.label} активирован! Банковская карта не требуется.`,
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
      setNotice({ type: 'ok', text: 'Оформление звёздочки сохранено.' });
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
        body: JSON.stringify({ provider, planDays: selectedPlan.days }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        checkoutUrl?: string;
        error?: string;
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
      {/* Главная карточка подписки: статус + выбор 3 / 6 / 12 месяцев */}
      <div className="bg-white border border-[#E1E3E6] rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center text-white shadow-sm shrink-0 ${
                menderPlus.isActive
                  ? 'bg-gradient-to-br from-amber-400 via-orange-500 to-fuchsia-500'
                  : 'bg-[#F0F2F5] text-[#818C99]'
              }`}
            >
              <Star className={`w-5 h-5 ${menderPlus.isActive ? 'fill-white' : ''}`} />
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
                    ? 'Пробный период'
                    : menderPlus.isActive
                    ? 'Активна'
                    : menderPlus.status === 'expired'
                    ? 'Завершена'
                    : 'Бесплатный тариф'}
                </span>
              </div>
              <div className="text-xs text-[#656565] mt-0.5 flex items-center gap-1.5 flex-wrap">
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
                      ? 'Пробный период использован · действуют базовые лимиты'
                      : 'Выберите срок бесплатного пробного периода (1 раз, без карты)'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void refreshMenderPlusStatus()}
            className="px-3 py-1.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] cursor-pointer"
          >
            Обновить
          </button>
        </div>

        {/* Единый выбор срока: 3, 6 или 12 месяцев */}
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#19191A]">
            <span>{menderPlus.canClaimTrial ? 'Срок пробного периода' : 'Срок подписки'}</span>
            <span className="text-[11px] font-medium text-[#818C99]">3, 6 или 12 месяцев</span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {MENDER_PLUS_PLAN_OPTIONS.map(plan => {
              const selected = selectedPlanDays === plan.days;
              return (
                <button
                  key={plan.days}
                  type="button"
                  onClick={() => setSelectedPlanDays(plan.days)}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                    selected
                      ? menderPlus.canClaimTrial
                        ? 'border-amber-400 bg-amber-50/70'
                        : 'border-[#0077FF] bg-[#EBF3FF]/70'
                      : 'border-[#E1E3E6] hover:bg-[#F5F6F8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-[#19191A]">{plan.label}</span>
                    {plan.badge && !menderPlus.canClaimTrial && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#0077FF]/10 text-[#0077FF]">
                        {plan.badge}
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-sm font-extrabold mt-1 ${
                      menderPlus.canClaimTrial ? 'text-amber-600' : 'text-[#0077FF]'
                    }`}
                  >
                    {menderPlus.canClaimTrial ? '0 ₽ (пробный)' : plan.priceRubLabel}
                  </div>
                </button>
              );
            })}
          </div>

          {menderPlus.canClaimTrial ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-[#656565]">
                Карта не нужна · после окончания срока аккаунт просто вернётся на бесплатный тариф.
              </div>
              <button
                type="button"
                disabled={busyAction === 'trial'}
                onClick={handleClaimTrial}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
              >
                {busyAction === 'trial' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Активировать бесплатно ({selectedPlan.label})</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busyAction === 'pay_yookassa'}
                onClick={() => handleStartCheckout('yookassa')}
                className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066DB] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
              >
                {busyAction === 'pay_yookassa' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CreditCard className="w-3.5 h-3.5" />
                )}
                <span>
                  Оплатить через ЮKassa ({selectedPlan.priceRubLabel})
                  {billing && !billing.yookassaConfigured ? ' · не настроено' : ''}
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
                  Stripe{billing && !billing.stripeConfigured ? ' · не настроено' : ''}
                </span>
              </button>
              <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-[#656565]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#2EA043]" />
                <span>Проверка на сервере</span>
              </span>
            </div>
          )}

          {!menderPlus.canClaimTrial && (!billing || !billing.anyConfigured) && (
            <p className="text-[11px] text-[#818C99]">
              Для приёма реальной оплаты задайте на сервере ключи ЮKassa или Stripe — без них списание не имитируется.
            </p>
          )}
        </div>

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

        {/* Короткий список отличий Бесплатно / Mender+ */}
        <div className="border-t border-[#ECEEF2] pt-3 space-y-2">
          <div className="text-xs font-bold text-[#19191A]">Что даёт Mender+</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#FAFBFD] border border-[#ECEEF2]">
              <span className="text-[#4B5563]">⭐ Значок у имени</span>
              <span className="font-bold text-[#0077FF]">
                {menderPlus.isActive ? 'Активен' : 'В подписке'}
              </span>
            </div>
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#FAFBFD] border border-[#ECEEF2]">
              <span className="text-[#4B5563]">Реакции на сообщение</span>
              <span className="font-bold text-[#19191A]">
                {FREE_REACTION_LIMIT_PER_MSG} → {PLUS_REACTION_LIMIT_PER_MSG}
              </span>
            </div>
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#FAFBFD] border border-[#ECEEF2]">
              <span className="text-[#4B5563]">Видео в «Новостях» / день</span>
              <span className="font-bold text-[#19191A]">
                {usedVideoToday}/{menderPlus.dailyVideoStoryLimit} ({FREE_DAILY_VIDEO_STORIES} → {PLUS_DAILY_VIDEO_STORIES})
              </span>
            </div>
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#FAFBFD] border border-[#ECEEF2]">
              <span className="text-[#4B5563]">Истории каналов и Актуальное</span>
              <span className="font-bold text-[#0077FF]">
                {menderPlus.isActive ? 'Открыто' : 'Чтение всем'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Значок звёздочки ⭐ */}
      <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="text-sm font-bold text-[#19191A]">Звёздочка профиля</h4>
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
                  <span>Видна всем</span>
                </>
              ) : (
                <>
                  <EyeOff className="w-3.5 h-3.5 text-[#818C99]" />
                  <span>Скрыта</span>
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
                className={`p-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer disabled:opacity-55 ${
                  isSelected
                    ? 'border-[#0077FF] bg-[#EBF3FF]/60'
                    : 'border-[#E1E3E6] hover:bg-[#F5F6F8]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-5 h-5 rounded-full bg-gradient-to-br ${opt.gradientClass} text-white flex items-center justify-center shrink-0`}
                  >
                    <Star className="w-3 h-3 fill-current" />
                  </span>
                  <span className="text-xs font-semibold text-[#19191A] truncate">
                    {opt.label}
                  </span>
                </div>
                {isSelected && <Check className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Моё Актуальное */}
      {profile?.uid && (
        <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 shadow-xs">
          <HighlightsStrip
            ownerType="user"
            ownerId={profile.uid}
            ownerName={profile.displayName}
            canEdit={menderPlus.isActive}
          />
        </div>
      )}
    </div>
  );
};

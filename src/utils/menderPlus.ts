import type { UserPrivate, UserPublic } from '../types';

export type MenderPlusBadgeStyle =
  | 'gold'
  | 'blue'
  | 'violet'
  | 'emerald'
  | 'ruby'
  | 'cosmic';

export type MenderPlusSource = 'trial' | 'gift' | 'giveaway' | 'paid' | 'none';
export type MenderPlusTierStatus = 'free' | 'trial' | 'active' | 'expired';

export type MenderPlusPlanDays = 90 | 180 | 365;

export interface MenderPlusPlanOption {
  days: MenderPlusPlanDays;
  months: 3 | 6 | 12;
  label: string;
  priceRubLabel: string;
  badge?: string;
}

export const MENDER_PLUS_PLAN_OPTIONS: MenderPlusPlanOption[] = [
  { days: 90, months: 3, label: '3 месяца', priceRubLabel: '799 ₽' },
  { days: 180, months: 6, label: '6 месяцев', priceRubLabel: '1 390 ₽', badge: 'Выгодно' },
  { days: 365, months: 12, label: '12 месяцев', priceRubLabel: '2 490 ₽', badge: 'Макс. выгода' },
];

export const MENDER_PLUS_DEFAULT_TRIAL_DAYS: MenderPlusPlanDays = 90;
export const MENDER_PLUS_TRIAL_DAYS = 90;
export const MENDER_PLUS_TRIAL_MS = MENDER_PLUS_TRIAL_DAYS * 24 * 60 * 60 * 1000;
export const FREE_DAILY_VIDEO_STORIES = 3;
export const PLUS_DAILY_VIDEO_STORIES = 20;
export const FREE_REACTION_LIMIT_PER_MSG = 1;
export const PLUS_REACTION_LIMIT_PER_MSG = 3;
export const STORY_TTL_MS = 24 * 60 * 60 * 1000;
export const GIFT_DURATION_OPTIONS = [7, 30, 90] as const;
export type GiftDurationDays = (typeof GIFT_DURATION_OPTIONS)[number];

export interface BadgeStyleOption {
  id: MenderPlusBadgeStyle;
  label: string;
  gradientClass: string;
  bgSoftClass: string;
  textClass: string;
  ringClass: string;
  previewHex: string;
}

export const MENDER_PLUS_BADGE_STYLES: BadgeStyleOption[] = [
  {
    id: 'gold',
    label: 'Золотая звезда',
    gradientClass: 'from-amber-400 via-yellow-400 to-orange-500',
    bgSoftClass: 'bg-amber-500/15',
    textClass: 'text-amber-500',
    ringClass: 'ring-amber-400/40',
    previewHex: '#F59E0B',
  },
  {
    id: 'blue',
    label: 'Небесный сапфир',
    gradientClass: 'from-sky-400 via-blue-500 to-indigo-600',
    bgSoftClass: 'bg-sky-500/15',
    textClass: 'text-sky-500',
    ringClass: 'ring-sky-400/40',
    previewHex: '#0EA5E9',
  },
  {
    id: 'violet',
    label: 'Фиолетовая аврора',
    gradientClass: 'from-violet-400 via-purple-500 to-fuchsia-600',
    bgSoftClass: 'bg-violet-500/15',
    textClass: 'text-violet-500',
    ringClass: 'ring-violet-400/40',
    previewHex: '#8B5CF6',
  },
  {
    id: 'emerald',
    label: 'Изумрудный неон',
    gradientClass: 'from-emerald-400 via-teal-500 to-cyan-600',
    bgSoftClass: 'bg-emerald-500/15',
    textClass: 'text-emerald-500',
    ringClass: 'ring-emerald-400/40',
    previewHex: '#10B981',
  },
  {
    id: 'ruby',
    label: 'Рубиновая искра',
    gradientClass: 'from-rose-400 via-pink-500 to-red-500',
    bgSoftClass: 'bg-rose-500/15',
    textClass: 'text-rose-500',
    ringClass: 'ring-rose-400/40',
    previewHex: '#F43F5E',
  },
  {
    id: 'cosmic',
    label: 'Космический спектр',
    gradientClass: 'from-indigo-400 via-fuchsia-500 to-amber-400',
    bgSoftClass: 'bg-indigo-500/15',
    textClass: 'text-indigo-500',
    ringClass: 'ring-indigo-400/40',
    previewHex: '#6366F1',
  },
];

export function getBadgeStyleOption(style?: string | null): BadgeStyleOption {
  const found = MENDER_PLUS_BADGE_STYLES.find(item => item.id === style);
  return found || MENDER_PLUS_BADGE_STYLES[0];
}

export interface MenderPlusComputedState {
  isActive: boolean;
  isTrial: boolean;
  status: MenderPlusTierStatus;
  source: MenderPlusSource;
  expiresAtMs: number;
  remainingMs: number;
  daysLeft: number;
  hoursLeft: number;
  trialUsed: boolean;
  canClaimTrial: boolean;
  badgeStyle: MenderPlusBadgeStyle;
  showBadge: boolean;
  reactionLimit: number;
  dailyVideoStoryLimit: number;
}

export function getMenderPlusState(
  user?: Partial<UserPublic> | null,
  privateData?: Partial<UserPrivate> | null,
  nowMs: number = Date.now()
): MenderPlusComputedState {
  const rawExpiresMs = Number(
    privateData?.menderPlusExpiresAtMs || user?.menderPlusExpiresAtMs || 0
  );
  const trialUsed = Boolean(
    privateData?.menderPlusTrialUsed ?? user?.menderPlusTrialUsed ?? false
  );
  const rawSource = (privateData?.menderPlusSource ||
    user?.menderPlusSource ||
    'none') as MenderPlusSource;

  const isActive = Number.isFinite(rawExpiresMs) && rawExpiresMs > nowMs;
  const remainingMs = isActive ? Math.max(0, rawExpiresMs - nowMs) : 0;
  const daysLeft = isActive ? Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000))) : 0;
  const hoursLeft = isActive ? Math.max(1, Math.ceil(remainingMs / (60 * 60 * 1000))) : 0;
  const isTrial = isActive && rawSource === 'trial';

  let status: MenderPlusTierStatus = 'free';
  if (isActive) {
    status = isTrial ? 'trial' : 'active';
  } else if (rawExpiresMs > 0 || trialUsed) {
    status = 'expired';
  }

  const badgeStyle = getBadgeStyleOption(user?.menderPlusBadgeStyle).id;
  const showBadge = isActive && user?.menderPlusShowBadge !== false;

  return {
    isActive,
    isTrial,
    status,
    source: isActive ? rawSource : rawExpiresMs > 0 ? rawSource : 'none',
    expiresAtMs: rawExpiresMs > 0 ? rawExpiresMs : 0,
    remainingMs,
    daysLeft,
    hoursLeft,
    trialUsed,
    canClaimTrial: !trialUsed && !isActive,
    badgeStyle,
    showBadge,
    reactionLimit: isActive ? PLUS_REACTION_LIMIT_PER_MSG : FREE_REACTION_LIMIT_PER_MSG,
    dailyVideoStoryLimit: isActive ? PLUS_DAILY_VIDEO_STORIES : FREE_DAILY_VIDEO_STORIES,
  };
}

export function formatMenderPlusRemaining(state: MenderPlusComputedState): string {
  if (!state.isActive) {
    return state.status === 'expired' ? 'Истекла' : 'Не активна';
  }
  if (state.remainingMs < 24 * 60 * 60 * 1000) {
    return `${state.hoursLeft} ч.`;
  }
  const d = state.daysLeft;
  const mod10 = d % 10;
  const mod100 = d % 100;
  let word = 'дней';
  if (mod10 === 1 && mod100 !== 11) word = 'день';
  else if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) word = 'дня';
  return `${d} ${word}`;
}

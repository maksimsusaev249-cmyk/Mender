import React from 'react';
import { Star } from 'lucide-react';
import type { UserPublic } from '../../types';
import {
  getBadgeStyleOption,
  getMenderPlusState,
  type MenderPlusBadgeStyle,
} from '../../utils/menderPlus';

interface MenderPlusBadgeProps {
  user?: Partial<UserPublic> | null;
  active?: boolean;
  badgeStyle?: MenderPlusBadgeStyle | string;
  size?: 'xs' | 'sm' | 'md';
  showLabel?: boolean;
  className?: string;
}

export const MenderPlusBadge: React.FC<MenderPlusBadgeProps> = ({
  user,
  active,
  badgeStyle,
  size = 'sm',
  showLabel = false,
  className = '',
}) => {
  const computed = user ? getMenderPlusState(user) : null;
  const isVisible =
    typeof active === 'boolean'
      ? active && user?.menderPlusShowBadge !== false
      : Boolean(computed?.showBadge);

  if (!isVisible) return null;

  const opt = getBadgeStyleOption(badgeStyle || computed?.badgeStyle || user?.menderPlusBadgeStyle);

  const iconWrapSize =
    size === 'xs'
      ? 'w-3.5 h-3.5'
      : size === 'md'
      ? 'w-5 h-5'
      : 'w-4 h-4';

  const starSize =
    size === 'xs'
      ? 'w-2 h-2'
      : size === 'md'
      ? 'w-3 h-3'
      : 'w-2.5 h-2.5';

  return (
    <span
      title={`Mender+ (${opt.label})`}
      className={`inline-flex items-center gap-1 align-middle shrink-0 ${className}`}
    >
      <span
        className={`inline-flex items-center justify-center rounded-full bg-gradient-to-br ${opt.gradientClass} text-white shadow-xs ring-1 ${opt.ringClass} ${iconWrapSize}`}
      >
        <Star className={`${starSize} fill-current`} />
      </span>
      {showLabel && (
        <span className={`text-[10px] font-bold ${opt.textClass}`}>Mender+</span>
      )}
    </span>
  );
};

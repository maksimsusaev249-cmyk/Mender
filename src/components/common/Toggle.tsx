import React from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  loading?: boolean;
  size?: 'sm' | 'md';
  dark?: boolean;
  ariaLabel?: string;
  title?: string;
  id?: string;
}

export const Toggle: React.FC<ToggleProps> = ({
  checked,
  onChange,
  disabled = false,
  loading = false,
  size = 'md',
  dark,
  ariaLabel,
  title,
  id,
}) => {
  const { themeMode, privateData, customThemeCardTone } = useAuth();
  const isDark =
    dark !== undefined
      ? dark
      : themeMode === 'dark' ||
        Boolean(privateData?.darkMode) ||
        (themeMode === 'custom' && customThemeCardTone === 'dark');

  const isDisabled = disabled || loading;

  const trackDimensions =
    size === 'sm' ? 'w-11 h-6 p-[3px]' : 'w-12 h-7 p-[3px]';
  const thumbDimensions =
    size === 'sm' ? 'w-[18px] h-[18px]' : 'w-[22px] h-[22px]';
  const thumbTranslate = checked ? 'translate-x-5' : 'translate-x-0';

  const trackStateClass = checked
    ? 'bg-[#0077FF] hover:bg-[#0066DB] shadow-[0_2px_8px_rgba(0,119,255,0.28)]'
    : isDark
    ? 'bg-[#334155] hover:bg-[#475569]'
    : 'bg-[#CBD5E1] hover:bg-[#94A3B8]';

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      disabled={isDisabled}
      title={title}
      onClick={() => {
        if (!isDisabled) {
          onChange(!checked);
        }
      }}
      className={`relative inline-flex items-center shrink-0 rounded-full transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0077FF]/45 focus-visible:ring-offset-2 ${
        isDark ? 'focus-visible:ring-offset-[#191B1F]' : 'focus-visible:ring-offset-white'
      } ${trackDimensions} ${trackStateClass} ${
        isDisabled ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer active:scale-[0.97]'
      }`}
    >
      <span
        className={`pointer-events-none flex items-center justify-center rounded-full bg-[#FFFFFF] shadow-[0_1px_3px_rgba(15,23,42,0.28)] transition-transform duration-200 ease-out ${thumbDimensions} ${thumbTranslate}`}
      >
        {loading && (
          <Loader2
            className={`animate-spin text-[#0077FF] ${
              size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3'
            }`}
          />
        )}
      </span>
    </button>
  );
};

export interface ToggleRowProps extends ToggleProps {
  label: string;
  description?: string;
  icon?: React.ReactNode;
  badge?: string;
  className?: string;
}

export const ToggleRow: React.FC<ToggleRowProps> = ({
  label,
  description,
  icon,
  badge,
  className = '',
  checked,
  onChange,
  disabled = false,
  loading = false,
  size = 'md',
  dark,
  title,
  id,
}) => {
  const { themeMode, privateData, customThemeCardTone } = useAuth();
  const isDark =
    dark !== undefined
      ? dark
      : themeMode === 'dark' ||
        Boolean(privateData?.darkMode) ||
        (themeMode === 'custom' && customThemeCardTone === 'dark');

  const isDisabled = disabled || loading;

  return (
    <div
      onClick={() => {
        if (!isDisabled) {
          onChange(!checked);
        }
      }}
      className={`flex items-center justify-between gap-3 select-none transition-colors ${
        isDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
    >
      <div className="min-w-0 flex-1">
        <div
          className={`text-xs sm:text-[13px] font-semibold flex items-center gap-2 ${
            isDark ? 'text-[#F2F4F8]' : 'text-[#19191A]'
          }`}
        >
          {icon && <span className="shrink-0 flex items-center">{icon}</span>}
          <span className="truncate">{label}</span>
          {badge && (
            <span className="px-1.5 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold shrink-0">
              {badge}
            </span>
          )}
        </div>
        {description && (
          <p
            className={`text-[11px] mt-0.5 leading-relaxed ${
              isDark ? 'text-[#949CA8]' : 'text-[#717B8C]'
            }`}
          >
            {description}
          </p>
        )}
      </div>

      <div
        onClick={e => e.stopPropagation()}
        className="shrink-0 flex items-center"
      >
        <Toggle
          id={id}
          checked={checked}
          onChange={onChange}
          disabled={disabled}
          loading={loading}
          size={size}
          dark={dark}
          ariaLabel={label}
          title={title}
        />
      </div>
    </div>
  );
};

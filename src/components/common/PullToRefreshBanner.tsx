import React from 'react';
import { RefreshCw, Check } from 'lucide-react';

interface PullToRefreshBannerProps {
  pullDistance: number;
  isPullRefreshing: boolean;
  pullJustUpdated: boolean;
  label?: string;
  dark?: boolean;
  className?: string;
}

export const PullToRefreshBanner: React.FC<PullToRefreshBannerProps> = ({
  pullDistance,
  isPullRefreshing,
  pullJustUpdated,
  label = 'Обновляем страницу…',
  dark = false,
  className = '',
}) => {
  const showPullStatus = pullDistance > 8 || isPullRefreshing || pullJustUpdated;
  if (!showPullStatus) return null;

  return (
    <div
      className={`w-full flex items-center justify-center transition-all duration-150 shrink-0 ${className} ${
        isPullRefreshing || pullJustUpdated
          ? 'h-9'
          : pullDistance >= 52
          ? 'h-12'
          : 'h-8'
      }`}
    >
      <div
        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border shadow-xs text-[11px] font-semibold ${
          dark
            ? 'bg-[#1A2130] border-[#2A3346] text-[#52A8FF]'
            : 'bg-white border-[#ECEFF4] text-[#0077FF]'
        }`}
      >
        {isPullRefreshing ? (
          <>
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            <span>{label}</span>
          </>
        ) : pullJustUpdated ? (
          <>
            <Check className="w-3.5 h-3.5 text-[#2EA043]" />
            <span className="text-[#2EA043]">Обновлено</span>
          </>
        ) : (
          <>
            <RefreshCw
              className={`w-3.5 h-3.5 transition-transform ${
                pullDistance >= 52 ? 'rotate-180' : ''
              }`}
            />
            <span>
              {pullDistance >= 52 ? 'Отпустите для обновления' : 'Потяните для обновления'}
            </span>
          </>
        )}
      </div>
    </div>
  );
};

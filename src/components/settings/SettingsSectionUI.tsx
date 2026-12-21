import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronRight, X } from 'lucide-react';

interface SettingsMenuRowProps {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  value?: React.ReactNode;
  tone?: 'default' | 'danger' | 'accent';
  onClick: () => void;
}

/**
 * Компактная строка-кнопка настроек в едином стиле раздела «Приватность и ЧС».
 * Используются только сплошные цветовые классы для корректной читаемости в тёмной теме.
 */
export const SettingsMenuRow: React.FC<SettingsMenuRowProps> = ({
  icon,
  title,
  subtitle,
  value,
  tone = 'default',
  onClick,
}) => {
  const iconWrapClass =
    tone === 'danger'
      ? 'bg-[#FFEAEA] text-[#E64646]'
      : tone === 'accent'
      ? 'bg-[#0077FF] text-white'
      : 'bg-[#EBF3FF] text-[#0077FF]';

  const titleClass =
    tone === 'danger' ? 'text-[#E64646]' : 'text-[#19191A]';

  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full px-3.5 py-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconWrapClass}`}
        >
          {icon}
        </div>
        <div className="min-w-0">
          <div className={`text-xs sm:text-sm font-bold truncate ${titleClass}`}>
            {title}
          </div>
          {subtitle && (
            <div className="text-[11px] text-[#818C99] truncate">{subtitle}</div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {value !== undefined && value !== null && value !== '' && (
          <span className="text-xs font-semibold text-[#818C99] max-w-[140px] truncate">
            {value}
          </span>
        )}
        <ChevronRight
          className={`w-4 h-4 shrink-0 ${
            tone === 'danger' ? 'text-[#E64646]' : 'text-[#0077FF]'
          }`}
        />
      </div>
    </button>
  );
};

interface SettingsSubModalProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  size?: 'md' | 'lg' | 'xl' | '2xl';
  fullHeightOnDesktop?: boolean;
  children: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<SettingsSubModalProps['size']>, string> = {
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-xl',
  '2xl': 'sm:max-w-2xl',
};

/**
 * Полноэкранное (на мобильных) / центрированное (на ПК) под-окно настроек.
 * Рендерится через createPortal в document.body поверх верхней панели и всех контейнеров.
 */
export const SettingsSubModal: React.FC<SettingsSubModalProps> = ({
  title,
  subtitle,
  onClose,
  size = 'lg',
  fullHeightOnDesktop = false,
  children,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[245] bg-black/55 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-6"
      onClick={e => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className={`w-full h-full ${SIZE_CLASSES[size]} ${
          fullHeightOnDesktop
            ? 'sm:h-[calc(100dvh-3rem)]'
            : 'sm:h-auto sm:max-h-[calc(100dvh-3rem)]'
        } bg-white sm:border sm:border-[#E1E3E6] rounded-none sm:rounded-2xl shadow-2xl text-[#19191A] flex flex-col overflow-hidden`}
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-2.5 rounded-xl bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#19191A] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4 text-[#0077FF]" />
              <span>Назад</span>
            </button>
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-[#19191A] truncate">{title}</h4>
              {subtitle && (
                <p className="text-[11px] text-[#818C99] truncate">{subtitle}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer shrink-0"
            title="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
};

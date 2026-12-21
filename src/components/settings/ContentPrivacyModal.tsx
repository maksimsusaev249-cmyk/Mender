import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Check, Shield, X } from 'lucide-react';
import type { ContentPrivacyLevel } from '../../types';
import { CONTENT_PRIVACY_OPTIONS } from '../../utils/contentPrivacy';

interface ContentPrivacyModalProps {
  open: boolean;
  title: string;
  subtitle: string;
  value: ContentPrivacyLevel;
  onSelect: (next: ContentPrivacyLevel) => void;
  onClose: () => void;
}

export const ContentPrivacyModal: React.FC<ContentPrivacyModalProps> = ({
  open,
  title,
  subtitle,
  value,
  onSelect,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[250] bg-black/55 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-6"
      onClick={e => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full h-full sm:max-w-md sm:h-auto sm:max-h-[calc(100dvh-3rem)] bg-white sm:border sm:border-[#E1E3E6] rounded-none sm:rounded-2xl shadow-2xl text-[#19191A] flex flex-col overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
              <Shield className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-[#19191A] truncate">{title}</h4>
              <p className="text-[11px] text-[#818C99] truncate">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer shrink-0"
            title="Закрыть"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-2">
          {CONTENT_PRIVACY_OPTIONS.map(opt => {
            const active = value === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onSelect(opt.id);
                  onClose();
                }}
                className={`w-full p-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                    : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold">{opt.label}</div>
                  <div className={`text-[11px] mt-0.5 ${active ? 'text-[#0077FF]/80' : 'text-[#818C99]'}`}>
                    {opt.description}
                  </div>
                </div>
                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${
                    active
                      ? 'bg-[#0077FF] border-[#0077FF] text-white'
                      : 'bg-white border-[#DCE1E6] text-transparent'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
};

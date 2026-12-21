import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Folder, FolderPlus, Search, X, Trash2 } from 'lucide-react';

export interface FolderPickerItem {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  count?: number;
}

interface FolderPickerModalProps {
  open: boolean;
  title: string;
  folders: FolderPickerItem[];
  activeId: string;
  allOption?: {
    id: string;
    label: string;
    count?: number;
  };
  extraOption?: {
    id: string;
    label: string;
    count?: number;
  };
  onSelect: (id: string) => void;
  onClose: () => void;
  onCreateNew?: () => void;
  createLabel?: string;
  onDelete?: (id: string) => void;
  emptyText?: string;
}

export const FolderPickerModal: React.FC<FolderPickerModalProps> = ({
  open,
  title,
  folders,
  activeId,
  allOption,
  extraOption,
  onSelect,
  onClose,
  onCreateNew,
  createLabel = 'Создать папку',
  onDelete,
  emptyText = 'Папок пока нет',
}) => {
  const [query, setQuery] = useState('');
  const onCloseRef = React.useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter(
      f =>
        f.name.toLowerCase().includes(q) ||
        (f.description ? f.description.toLowerCase().includes(q) : false)
    );
  }, [folders, query]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[240] bg-black/55 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-6"
      onClick={e => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full h-full sm:max-w-lg sm:h-[calc(100dvh-3rem)] bg-white sm:border sm:border-[#E1E3E6] rounded-none sm:rounded-2xl shadow-2xl text-[#19191A] flex flex-col overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Folder className="w-4 h-4 text-[#0077FF] shrink-0" />
            <h4 className="text-sm font-bold text-[#19191A] truncate">
              {title} ({folders.length})
            </h4>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onCreateNew && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCreateNew();
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{createLabel}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
              title="Закрыть"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>

        <div className="px-4 sm:px-5 pt-3 pb-2 shrink-0">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#818C99] absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Найти папку по названию..."
              autoFocus
              className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] focus:border-[#0077FF] text-xs text-[#19191A] placeholder-[#818C99] outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="p-1 rounded-md text-[#818C99] hover:text-[#19191A] absolute right-2 cursor-pointer"
                title="Очистить"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 pb-5 pt-1">
          {folders.length === 0 && !allOption ? (
            <div className="py-10 text-center text-xs text-[#818C99]">{emptyText}</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {allOption && !query.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    onSelect(allOption.id);
                    onClose();
                  }}
                  className={`px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    activeId === allOption.id
                      ? 'bg-[#0077FF] border-[#0077FF] text-white'
                      : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Folder className="w-4 h-4 shrink-0" />
                    <span className="text-xs font-semibold truncate">{allOption.label}</span>
                  </div>
                  {typeof allOption.count === 'number' && (
                    <span
                      className={`text-[11px] font-bold tabular-nums shrink-0 ${
                        activeId === allOption.id ? 'text-white/85' : 'text-[#818C99]'
                      }`}
                    >
                      {allOption.count}
                    </span>
                  )}
                </button>
              )}

              {extraOption && !query.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    onSelect(extraOption.id);
                    onClose();
                  }}
                  className={`px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    activeId === extraOption.id
                      ? 'bg-[#0077FF] border-[#0077FF] text-white'
                      : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#626D7A] hover:border-[#0077FF]/45 hover:text-[#19191A]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Folder className="w-4 h-4 shrink-0" />
                    <span className="text-xs font-semibold truncate">{extraOption.label}</span>
                  </div>
                  {typeof extraOption.count === 'number' && (
                    <span
                      className={`text-[11px] font-bold tabular-nums shrink-0 ${
                        activeId === extraOption.id ? 'text-white/85' : 'text-[#818C99]'
                      }`}
                    >
                      {extraOption.count}
                    </span>
                  )}
                </button>
              )}

              {filtered.map(item => {
                const isActive = activeId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border flex items-center gap-1 transition-colors ${
                      isActive
                        ? 'bg-[#0077FF] border-[#0077FF] text-white'
                        : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(item.id);
                        onClose();
                      }}
                      className="flex-1 min-w-0 px-3 py-2.5 text-left flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {item.icon ? (
                          <span className="text-sm leading-none shrink-0">{item.icon}</span>
                        ) : (
                          <Folder
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-white' : 'text-[#0077FF]'
                            }`}
                          />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{item.name}</div>
                          {item.description && (
                            <div
                              className={`text-[10px] truncate ${
                                isActive ? 'text-white/80' : 'text-[#818C99]'
                              }`}
                            >
                              {item.description}
                            </div>
                          )}
                        </div>
                      </div>
                      {typeof item.count === 'number' && (
                        <span
                          className={`text-[11px] font-bold tabular-nums shrink-0 ${
                            isActive ? 'text-white/85' : 'text-[#818C99]'
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                    {onDelete && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onDelete(item.id);
                        }}
                        title={`Удалить папку «${item.name}»`}
                        className={`p-2 mr-1 rounded-lg cursor-pointer shrink-0 ${
                          isActive
                            ? 'text-white/80 hover:text-white hover:bg-white/15'
                            : 'text-[#818C99] hover:text-[#E64646] hover:bg-[#FFEAEA]'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}

              {query.trim() && filtered.length === 0 && (
                <div className="col-span-full py-8 text-center text-xs text-[#818C99]">
                  По запросу «{query.trim()}» папок не найдено
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

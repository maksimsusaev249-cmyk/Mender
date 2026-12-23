import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, FolderPlus, Check, Trash2, Search, Loader2 } from 'lucide-react';
import { Chat, ChatFolder, ChatType } from '../../types';
import { Avatar } from '../common/Avatar';

const FOLDER_ICONS = ['📁', '💬', '👥', '📢', '💼', '⭐', '🔥', '🎮', '📚'];

const CHAT_TYPE_LABELS: { id: ChatType; label: string }[] = [
  { id: 'direct', label: 'Личные' },
  { id: 'group', label: 'Беседы' },
  { id: 'channel', label: 'Каналы' },
];

interface ChatFolderModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingFolder?: ChatFolder | null;
  initialChatId?: string | null;
  chats: Chat[];
  onSave: (data: {
    name: string;
    icon: string;
    chatIds: string[];
    includeTypes: ChatType[];
  }) => Promise<void>;
  onDelete?: (folderId: string) => Promise<void>;
}

export const ChatFolderModal: React.FC<ChatFolderModalProps> = ({
  isOpen,
  onClose,
  editingFolder,
  initialChatId,
  chats,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('📁');
  const [includeTypes, setIncludeTypes] = useState<ChatType[]>([]);
  const [chatIds, setChatIds] = useState<string[]>([]);
  const [chatSearch, setChatSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setChatSearch('');
    if (editingFolder) {
      setName(editingFolder.name || '');
      setIcon(editingFolder.icon || '📁');
      setIncludeTypes(Array.isArray(editingFolder.includeTypes) ? editingFolder.includeTypes : []);
      setChatIds(Array.isArray(editingFolder.chatIds) ? editingFolder.chatIds : []);
    } else {
      setName('');
      setIcon('📁');
      setIncludeTypes([]);
      setChatIds(initialChatId ? [initialChatId] : []);
    }
  }, [isOpen, editingFolder, initialChatId]);

  const filteredChats = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    return chats.filter(c => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.description && c.description.toLowerCase().includes(q))
      );
    });
  }, [chats, chatSearch]);

  if (!isOpen || typeof document === 'undefined') return null;

  const toggleType = (type: ChatType) => {
    setIncludeTypes(prev =>
      prev.includes(type) ? prev.filter(t => t !== type) : [...prev, type]
    );
  };

  const toggleChat = (chatId: string) => {
    setChatIds(prev =>
      prev.includes(chatId) ? prev.filter(id => id !== chatId) : [...prev, chatId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Введите название папки (например: Работа, Учёба, Избранное)');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({
        name: cleanName.slice(0, 40),
        icon,
        chatIds,
        includeTypes,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить папку с чатами');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!editingFolder || !onDelete || busy) return;
    setBusy(true);
    setError('');
    try {
      await onDelete(editingFolder.folderId);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Не удалось удалить папку');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/55 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full h-[100dvh] sm:h-auto sm:max-w-md sm:max-h-[92dvh] bg-white dark:bg-[#191B1F] text-[#18191C] dark:text-[#F2F4F8] rounded-none sm:rounded-2xl border-0 sm:border border-[#ECEFF4] dark:border-[#262930] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 pt-[max(14px,env(safe-area-inset-top))] pb-3.5 sm:py-3.5 border-b border-[#ECEFF4] dark:border-[#262930] bg-[#F7F9FC] dark:bg-[#15171B] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] dark:bg-[#0077FF]/18 text-[#0077FF] dark:text-[#4DA3FF] flex items-center justify-center shrink-0">
              <FolderPlus className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[15px] sm:text-sm font-bold text-[#18191C] dark:text-[#F2F4F8] truncate">
                {editingFolder ? 'Настройка папки чатов' : 'Создать папку с чатами'}
              </h3>
              <p className="text-[11.5px] text-[#717B8C] dark:text-[#8E96A4] truncate">
                Группируйте диалоги, беседы и каналы во вкладку
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white dark:bg-[#22252A] border border-[#ECEFF4] dark:border-[#2C303A] text-[#717B8C] dark:text-[#949CA8] hover:text-[#18191C] dark:hover:text-white flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body + Sticky Footer */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4">
            <div className="space-y-1.5 shrink-0">
              <label className="text-xs font-semibold text-[#5C6470] dark:text-[#949CA8]">
                Название папки
              </label>
              <input
                type="text"
                maxLength={40}
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Например: Работа, Друзья, Новости..."
                className="v7-input rounded-xl"
                disabled={busy}
              />
            </div>

            <div className="space-y-1.5 shrink-0">
              <label className="text-xs font-semibold text-[#5C6470] dark:text-[#949CA8]">
                Иконка папки
              </label>
              <div className="flex flex-wrap gap-1.5">
                {FOLDER_ICONS.map(ic => (
                  <button
                    key={ic}
                    type="button"
                    disabled={busy}
                    onClick={() => setIcon(ic)}
                    className={`w-10 h-10 sm:w-9 sm:h-9 rounded-xl border text-base flex items-center justify-center cursor-pointer transition-all ${
                      icon === ic
                        ? 'bg-[#EBF3FF] dark:bg-[#0077FF]/20 border-[#0077FF] ring-2 ring-[#0077FF]/25'
                        : 'bg-[#F7F8FA] dark:bg-[#22252A] border-[#E1E3E6] dark:border-[#2C303A] hover:border-[#0077FF]/45'
                    }`}
                  >
                    {ic}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 shrink-0">
              <label className="text-xs font-semibold text-[#5C6470] dark:text-[#949CA8]">
                Автоматически включать типы чатов
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {CHAT_TYPE_LABELS.map(t => {
                  const selected = includeTypes.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      disabled={busy}
                      onClick={() => toggleType(t.id)}
                      className={`min-h-[40px] sm:min-h-[36px] py-2 px-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        selected
                          ? 'bg-[#0077FF] text-white border-[#0077FF]'
                          : 'bg-[#F7F8FA] dark:bg-[#22252A] text-[#2C3138] dark:text-[#E2E8F0] border-[#E1E3E6] dark:border-[#2C303A] hover:border-[#0077FF]/45'
                      }`}
                    >
                      {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 min-h-0 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 shrink-0">
                <label className="text-xs font-semibold text-[#5C6470] dark:text-[#949CA8]">
                  Выбранные чаты ({chatIds.length})
                </label>
                {chatIds.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setChatIds([])}
                    className="text-[11px] font-semibold text-[#0077FF] dark:text-[#4DA3FF] hover:underline cursor-pointer"
                  >
                    Снять все
                  </button>
                )}
              </div>

              <div className="relative flex items-center shrink-0">
                <Search className="w-4 h-4 text-[#818C99] absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={chatSearch}
                  onChange={e => setChatSearch(e.target.value)}
                  placeholder="Поиск чата..."
                  className="v7-input v7-input-search py-2 text-[14px] sm:text-xs rounded-xl"
                  disabled={busy}
                />
              </div>

              <div className="flex-1 min-h-[160px] sm:max-h-56 overflow-y-auto rounded-xl border border-[#ECEFF4] dark:border-[#262930] divide-y divide-[#F0F2F5] dark:divide-[#23262E]">
                {filteredChats.length === 0 ? (
                  <div className="p-4 text-center text-xs text-[#818C99]">
                    Чаты не найдены
                  </div>
                ) : (
                  filteredChats.map(c => {
                    const checked = chatIds.includes(c.chatId);
                    return (
                      <button
                        key={c.chatId}
                        type="button"
                        disabled={busy}
                        onClick={() => toggleChat(c.chatId)}
                        className={`w-full px-3 py-2.5 flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer ${
                          checked
                            ? 'bg-[#EBF3FF]/70 dark:bg-[#0077FF]/16'
                            : 'hover:bg-[#F7F8FA] dark:hover:bg-[#22252A]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            src={c.avatarUrl}
                            name={c.name}
                            className="w-9 h-9 sm:w-8 sm:h-8 rounded-full shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-[13.5px] sm:text-xs font-semibold text-[#18191C] dark:text-[#F2F4F8] truncate">
                              {c.name}
                            </div>
                            <div className="text-[11px] sm:text-[10px] text-[#717B8C] dark:text-[#8E96A4]">
                              {c.type === 'direct'
                                ? 'Личный чат'
                                : c.type === 'group'
                                ? 'Беседа'
                                : 'Канал'}
                            </div>
                          </div>
                        </div>
                        <div
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            checked
                              ? 'bg-[#0077FF] border-[#0077FF] text-white'
                              : 'bg-white dark:bg-[#22252A] border-[#CBD5E1] dark:border-[#3A414E]'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {error && (
              <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/30 text-xs font-medium text-rose-600 dark:text-rose-400 shrink-0">
                {error}
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="px-4 sm:px-5 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] sm:py-3.5 border-t border-[#ECEFF4] dark:border-[#262930] bg-[#F7F9FC] dark:bg-[#15171B] flex items-center justify-between gap-2 shrink-0">
            {editingFolder && onDelete ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleDelete}
                className="min-h-[40px] sm:min-h-[36px] px-3 py-2 rounded-xl bg-[#FFEAEA] dark:bg-rose-500/15 hover:bg-[#FFD6D6] dark:hover:bg-rose-500/25 text-xs font-bold text-[#E64646] dark:text-rose-400 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Удалить</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="min-h-[40px] sm:min-h-[36px] px-4 py-2 rounded-xl bg-white dark:bg-[#22252A] border border-[#ECEFF4] dark:border-[#2C303A] hover:bg-[#F0F2F5] dark:hover:bg-[#2E333D] text-xs font-semibold text-[#18191C] dark:text-[#F2F4F8] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={busy || !name.trim()}
                className="min-h-[40px] sm:min-h-[36px] px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Сохранение...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>{editingFolder ? 'Сохранить' : 'Создать папку'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};

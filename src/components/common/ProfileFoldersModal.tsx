import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Folder,
  FolderPlus,
  Search,
  X,
  Trash2,
  ArrowLeft,
  Shield,
  Image as ImageIcon,
  FileText,
  Check,
} from 'lucide-react';
import type { Post, ProfileFolder } from '../../types';

interface ProfileFoldersModalProps {
  open: boolean;
  title?: string;
  folders: ProfileFolder[];
  posts: Post[];
  activeFolderId: string;
  canEdit?: boolean;
  privacyLabel?: string;
  onOpenPrivacy?: () => void;
  onSelectFolder: (folderId: string) => void;
  onCreateFolder?: (name: string) => Promise<string> | void;
  onDeleteFolder?: (folderId: string) => void;
  onClose: () => void;
}

function getPostThumb(post: Post): string | null {
  if (Array.isArray(post.mediaItems) && post.mediaItems.length > 0) {
    const firstImg = post.mediaItems.find(m => m.type === 'image' && m.url);
    if (firstImg?.url) return firstImg.url;
  }
  if (post.mediaType === 'image' && post.mediaUrl) return post.mediaUrl;
  return null;
}

function formatPostDate(ts: any): string {
  if (!ts) return '';
  const seconds = typeof ts.seconds === 'number' ? ts.seconds : null;
  const date = seconds ? new Date(seconds * 1000) : new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

export const ProfileFoldersModal: React.FC<ProfileFoldersModalProps> = ({
  open,
  title = 'Папки публикаций',
  folders,
  posts,
  activeFolderId,
  canEdit = false,
  privacyLabel,
  onOpenPrivacy,
  onSelectFolder,
  onCreateFolder,
  onDeleteFolder,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [inspectFolderId, setInspectFolderId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const onCloseRef = React.useRef(onClose);
  const inspectFolderIdRef = React.useRef(inspectFolderId);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    inspectFolderIdRef.current = inspectFolderId;
  }, [inspectFolderId]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setInspectFolderId(null);
    setShowCreateForm(false);
    setNewName('');
    setCreateError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (inspectFolderIdRef.current) {
          setInspectFolderId(null);
        } else {
          onCloseRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  const filteredFolders = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter(f => f.name.toLowerCase().includes(q));
  }, [folders, query]);

  const inspectedFolder = useMemo(
    () => (inspectFolderId && inspectFolderId !== 'all' ? folders.find(f => f.folderId === inspectFolderId) || null : null),
    [inspectFolderId, folders]
  );

  useEffect(() => {
    if (inspectFolderId && inspectFolderId !== 'all' && !inspectedFolder) {
      setInspectFolderId(null);
    }
  }, [inspectFolderId, inspectedFolder]);

  const inspectedPosts = useMemo(() => {
    if (!inspectFolderId) return [];
    if (inspectFolderId === 'all') return posts;
    if (!inspectedFolder) return [];
    const ids = new Set(inspectedFolder.postIds || []);
    return posts.filter(p => ids.has(p.postId));
  }, [inspectFolderId, inspectedFolder, posts]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateFolder) return;
    const clean = newName.trim();
    if (!clean || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      await onCreateFolder(clean);
      setNewName('');
      setShowCreateForm(false);
    } catch (err: any) {
      setCreateError(err?.message || 'Не удалось создать папку');
    } finally {
      setCreating(false);
    }
  };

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
        className="w-full h-full sm:max-w-2xl sm:h-[calc(100dvh-3rem)] bg-white sm:border sm:border-[#E1E3E6] rounded-none sm:rounded-2xl shadow-2xl text-[#19191A] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {inspectFolderId ? (
              <button
                type="button"
                onClick={() => setInspectFolderId(null)}
                className="p-2 rounded-xl bg-white border border-[#E1E3E6] hover:bg-[#EDEFEF] text-[#19191A] cursor-pointer shrink-0"
                title="Назад к списку папок"
              >
                <ArrowLeft className="w-4 h-4 text-[#0077FF]" />
              </button>
            ) : (
              <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                <Folder className="w-4.5 h-4.5" />
              </div>
            )}
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-[#19191A] truncate">
                {inspectFolderId === 'all'
                  ? 'Все записи'
                  : inspectedFolder
                  ? inspectedFolder.name
                  : `${title} (${folders.length})`}
              </h4>
              <p className="text-[11px] text-[#818C99] truncate">
                {inspectFolderId
                  ? `Публикаций: ${inspectedPosts.length}`
                  : `Всего записей: ${posts.length}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!inspectFolderId && canEdit && onCreateFolder && (
              <button
                type="button"
                onClick={() => setShowCreateForm(prev => !prev)}
                className="px-2.5 py-1.5 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Создать</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
              title="Закрыть"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>

        {/* Privacy bar for owner */}
        {!inspectFolderId && canEdit && privacyLabel && (
          <div className="px-4 sm:px-5 py-2 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 text-[11px] shrink-0">
            <div className="flex items-center gap-1.5 text-[#818C99] min-w-0">
              <Shield className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
              <span className="truncate">
                Кто видит папки: <strong className="text-[#19191A]">{privacyLabel}</strong>
              </span>
            </div>
            {onOpenPrivacy && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPrivacy();
                }}
                className="text-[#0077FF] font-semibold hover:underline cursor-pointer shrink-0"
              >
                Изменить
              </button>
            )}
          </div>
        )}

        {/* Content */}
        {inspectFolderId ? (
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-3">
            {inspectedPosts.length === 0 ? (
              <div className="py-12 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] text-center space-y-2">
                <FileText className="w-8 h-8 text-[#818C99] mx-auto opacity-70" />
                <div className="text-xs font-bold text-[#19191A]">В этой папке пока нет записей</div>
                <p className="text-[11px] text-[#818C99] max-w-xs mx-auto">
                  {canEdit
                    ? 'Выбирайте эту папку при публикации новой записи в профиле.'
                    : 'Автор ещё не добавил публикации в эту папку.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {inspectedPosts.map(post => {
                  const thumb = getPostThumb(post);
                  return (
                    <div
                      key={post.postId}
                      className="p-3 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-start gap-3"
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt=""
                          className="w-16 h-16 rounded-xl object-cover border border-[#E1E3E6] shrink-0"
                        />
                      ) : (
                        <div className="w-16 h-16 rounded-xl bg-white border border-[#E1E3E6] flex items-center justify-center text-[#818C99] shrink-0">
                          {post.mediaType === 'video' || post.mediaItems?.some(m => m.type === 'video') ? (
                            <ImageIcon className="w-5 h-5 text-[#0077FF]" />
                          ) : (
                            <FileText className="w-5 h-5" />
                          )}
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#19191A] truncate">
                            {post.authorName}
                          </span>
                          <span className="text-[10px] text-[#818C99] shrink-0">
                            {formatPostDate(post.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs text-[#656565] line-clamp-2 break-words">
                          {post.content || (thumb ? 'Медиапубликация' : 'Запись без текста')}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="px-4 sm:px-5 pt-3 pb-2 shrink-0 space-y-2.5">
              {showCreateForm && canEdit && onCreateFolder && (
                <form
                  onSubmit={handleCreateSubmit}
                  className="space-y-2 bg-[#F7F8FA] p-2.5 rounded-xl border border-[#E1E3E6]"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newName}
                      onChange={e => {
                        setNewName(e.target.value);
                        if (createError) setCreateError(null);
                      }}
                      placeholder="Название новой папки..."
                      className="v7-input flex-1 text-xs py-2"
                      autoFocus
                      required
                    />
                    <button
                      type="submit"
                      disabled={creating}
                      className="px-3.5 py-2 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-60"
                    >
                      Создать
                    </button>
                  </div>
                  {createError && (
                    <div className="text-[11px] font-medium text-[#E64646]">{createError}</div>
                  )}
                </form>
              )}

              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-[#818C99] absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Найти папку по названию..."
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {!query.trim() && (
                  <button
                    type="button"
                    onClick={() => setInspectFolderId('all')}
                    className={`p-3 rounded-2xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                      activeFolderId === 'all'
                        ? 'bg-[#0077FF] border-[#0077FF] text-white'
                        : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        activeFolderId === 'all'
                          ? 'bg-white/20 text-white'
                          : 'bg-[#EBF3FF] text-[#0077FF]'
                      }`}
                    >
                      <Folder className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold truncate">Все записи</div>
                      <div
                        className={`text-[11px] ${
                          activeFolderId === 'all' ? 'text-white/80' : 'text-[#818C99]'
                        }`}
                      >
                        {posts.length} публикаций
                      </div>
                    </div>
                    {activeFolderId === 'all' && <Check className="w-4 h-4 shrink-0" />}
                  </button>
                )}

                {filteredFolders.map(folder => {
                  const folderPosts = posts.filter(p => folder.postIds?.includes(p.postId));
                  const thumb = folderPosts.map(getPostThumb).find(Boolean) || null;
                  const isActive = activeFolderId === folder.folderId;
                  return (
                    <div
                      key={folder.folderId}
                      className={`rounded-2xl border flex items-center gap-1 transition-colors overflow-hidden ${
                        isActive
                          ? 'bg-[#0077FF] border-[#0077FF] text-white'
                          : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setInspectFolderId(folder.folderId)}
                        className="flex-1 min-w-0 p-3 text-left flex items-center gap-3 cursor-pointer"
                      >
                        {thumb ? (
                          <img
                            src={thumb}
                            alt=""
                            className="w-10 h-10 rounded-xl object-cover shrink-0 border border-black/10"
                          />
                        ) : (
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                              isActive ? 'bg-white/20 text-white' : 'bg-white text-[#0077FF] border border-[#E1E3E6]'
                            }`}
                          >
                            <Folder className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold truncate">{folder.name}</div>
                          <div
                            className={`text-[11px] ${
                              isActive ? 'text-white/80' : 'text-[#818C99]'
                            }`}
                          >
                            {folderPosts.length} публикаций
                          </div>
                        </div>
                      </button>

                      {canEdit && onDeleteFolder && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onDeleteFolder(folder.folderId);
                          }}
                          title={`Удалить папку «${folder.name}»`}
                          className={`p-2 mr-1.5 rounded-lg cursor-pointer shrink-0 ${
                            isActive
                              ? 'text-white/80 hover:text-white hover:bg-white/15'
                              : 'text-[#818C99] hover:text-[#E64646] hover:bg-[#FFEAEA]'
                          }`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {folders.length === 0 && (
                <div className="mt-4 p-6 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] text-center space-y-2">
                  <FolderPlus className="w-8 h-8 text-[#0077FF] mx-auto opacity-80" />
                  <div className="text-xs font-bold text-[#19191A]">Папок пока нет</div>
                  <p className="text-[11px] text-[#818C99] max-w-xs mx-auto">
                    {canEdit
                      ? 'Создайте папки (например: «Фото», «Путешествия», «Работа»), чтобы аккуратно раскладывать записи.'
                      : 'У пользователя пока нет созданных папок.'}
                  </p>
                </div>
              )}

              {query.trim() && filteredFolders.length === 0 && folders.length > 0 && (
                <div className="py-8 text-center text-xs text-[#818C99]">
                  По запросу «{query.trim()}» папок не найдено
                </div>
              )}
            </div>
          </>
        )}

        {/* Footer for inspected folder */}
        {inspectFolderId && (
          <div className="px-4 sm:px-5 py-3 border-t border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onSelectFolder(inspectFolderId);
                onClose();
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
            >
              Показать эту папку на стене
            </button>
            <button
              type="button"
              onClick={() => setInspectFolderId(null)}
              className="py-2.5 px-4 rounded-xl bg-white border border-[#E1E3E6] hover:bg-[#EDEFEF] text-[#19191A] text-xs font-semibold cursor-pointer"
            >
              Назад
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

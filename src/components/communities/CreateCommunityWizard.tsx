import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ArrowLeft,
  ArrowRight,
  Check,
  ImagePlus,
  Loader2,
  ShieldAlert,
  Globe,
  Lock,
  Sparkles,
  Users,
} from 'lucide-react';
import { useCommunities } from '../../context/CommunityContext';
import {
  CommunityPostingPolicy,
  CommunityInvitePolicy,
  CommunityClientMessagingPolicy,
  CommunityVisibility,
} from '../../types';
import {
  normalizeCommunityHandle,
  validateCommunityHandleAndName,
} from '../../data/communityCategories';
import { CategoryIcon } from './CategoryIcon';
import { Toggle } from '../common/Toggle';

interface CreateCommunityWizardProps {
  onClose: () => void;
  onCreated?: (communityId: string) => void;
}

export const CreateCommunityWizard: React.FC<CreateCommunityWizardProps> = ({
  onClose,
  onCreated,
}) => {
  const { categories, checkHandleAvailable, createCommunity } = useCommunities();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [description, setDescription] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState('');
  const [coverPreview, setCoverPreview] = useState('');

  const [categoryId, setCategoryId] = useState(categories[0]?.id || 'cat_tech');
  const [visibility, setVisibility] = useState<CommunityVisibility>('public');
  const [postingPolicy, setPostingPolicy] = useState<CommunityPostingPolicy>('owner_admins');
  const [invitePolicy, setInvitePolicy] = useState<CommunityInvitePolicy>('members');
  const [clientMessagingPolicy, setClientMessagingPolicy] =
    useState<CommunityClientMessagingPolicy>('all');
  const [preModerationEnabled, setPreModerationEnabled] = useState(false);
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [reactionsEnabled, setReactionsEnabled] = useState(true);
  const [rulesText, setRulesText] = useState(
    '1. Уважайте участников сообщества.\n2. Публикуйте материалы по теме.\n3. Запрещён спам и реклама без согласования.'
  );

  const [handleCheckState, setHandleCheckState] = useState<{
    checking: boolean;
    available: boolean | null;
    reason?: string;
  }>({ checking: false, available: null });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const normalizedHandle = normalizeCommunityHandle(handle);
  const selectedCategory = categories.find((c) => c.id === categoryId) || categories[0];

  useEffect(() => {
    if (!normalizedHandle) {
      setHandleCheckState({ checking: false, available: null });
      return;
    }

    const validation = validateCommunityHandleAndName(name || 'Сообщество', normalizedHandle);
    if (!validation.ok) {
      setHandleCheckState({
        checking: false,
        available: false,
        reason: validation.error,
      });
      return;
    }

    let active = true;
    setHandleCheckState({ checking: true, available: null });
    const timer = window.setTimeout(async () => {
      const res = await checkHandleAvailable(normalizedHandle);
      if (active) {
        setHandleCheckState({
          checking: false,
          available: res.available,
          reason: res.reason,
        });
      }
    }, 350);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [normalizedHandle, name, checkHandleAvailable]);

  useEffect(() => {
    return () => {
      if (avatarPreview.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
      if (coverPreview.startsWith('blob:')) URL.revokeObjectURL(coverPreview);
    };
  }, [avatarPreview, coverPreview]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const handleSelectImage = (file: File | undefined, target: 'avatar' | 'cover') => {
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    if (target === 'avatar') {
      if (avatarPreview.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
      setAvatarFile(file);
      setAvatarPreview(objUrl);
    } else {
      if (coverPreview.startsWith('blob:')) URL.revokeObjectURL(coverPreview);
      setCoverFile(file);
      setCoverPreview(objUrl);
    }
  };

  const step1Validation = validateCommunityHandleAndName(name, handle);
  const canProceedStep1 =
    step1Validation.ok && !handleCheckState.checking && handleCheckState.available !== false;

  const handleCreate = async () => {
    if (submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      const created = await createCommunity({
        name,
        handle: normalizedHandle,
        description,
        categoryId,
        avatarFile,
        coverFile,
        visibility,
        postingPolicy,
        invitePolicy,
        clientMessagingPolicy,
        preModerationEnabled,
        commentsEnabled,
        reactionsEnabled,
        rulesText,
      });
      onCreated?.(created.communityId);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Не удалось создать сообщество. Попробуйте ещё раз.');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[260] w-full h-full bg-white flex flex-col overflow-hidden text-[#18191C]"
      role="dialog"
      aria-modal="true"
      aria-label="Создание сообщества Mender"
    >
      {/* Header */}
      <div className="shrink-0 border-b border-[#ECEFF4] bg-[#F7F9FC] pt-[env(safe-area-inset-top,0px)]">
        <div className="w-full max-w-2xl mx-auto px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[#18191C] truncate">
              Создание сообщества Mender
            </h2>
            <p className="text-[11px] text-[#717B8C]">
              Шаг {step} из 4 ·{' '}
              {step === 1
                ? 'Основная информация'
                : step === 2
                ? 'Категория сообщества'
                : step === 3
                ? 'Доступ и правила'
                : 'Предпросмотр и запуск'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#717B8C] hover:bg-[#EDEFEF] hover:text-[#18191C] cursor-pointer shrink-0 transition-colors"
            aria-label="Закрыть мастер"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Progress Strip */}
        <div className="w-full max-w-2xl mx-auto px-4 sm:px-5 pb-2.5 grid grid-cols-4 gap-1.5">
          {[1, 2, 3, 4].map((s) => (
            <div
              key={s}
              className={`h-1.5 rounded-full transition-colors ${
                s <= step ? 'bg-[#0077FF]' : 'bg-[#EDEFEF]'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div className="w-full max-w-2xl mx-auto p-4 sm:p-5 space-y-4">
          {step === 1 && (
            <>
              <div className="space-y-3">
                {/* Cover + Avatar Pickers */}
                <div className="rounded-xl border border-[#ECEFF4] overflow-hidden bg-[#F7F9FC]">
                  <label className="relative block h-24 sm:h-32 w-full bg-[#EBF3FF] cursor-pointer group">
                    {coverPreview ? (
                      <img
                        src={coverPreview}
                        alt="Обложка сообщества"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-[#717B8C] text-xs">
                        <ImagePlus className="w-5 h-5 text-[#0077FF]" />
                        <span>Загрузить обложку (необязательно)</span>
                      </div>
                    )}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => handleSelectImage(e.target.files?.[0], 'cover')}
                    />
                  </label>

                  <div className="px-4 pb-3 -mt-7 flex items-end gap-3">
                    <label className="relative w-16 h-16 rounded-2xl bg-white border-2 border-[var(--panel)] shadow-sm flex items-center justify-center overflow-hidden cursor-pointer shrink-0">
                      {avatarPreview ? (
                        <img
                          src={avatarPreview}
                          alt="Аватар сообщества"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-[#EBF3FF] flex flex-col items-center justify-center text-[#0077FF]">
                          <ImagePlus className="w-5 h-5" />
                        </div>
                      )}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => handleSelectImage(e.target.files?.[0], 'avatar')}
                      />
                    </label>
                    <div className="pb-1 text-[11px] text-[#717B8C]">
                      Нажмите на иконку, чтобы выбрать аватар (JPEG, PNG, WebP)
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#18191C] mb-1">
                    Название сообщества *
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                    placeholder="Например: Алматы Тех и Дизайн"
                    className="v7-input"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#18191C] mb-1">
                    Уникальный адрес (@handle) *
                  </label>
                  <div className="relative flex items-center">
                    <span className="pointer-events-none select-none absolute left-3.5 text-sm font-semibold text-[#717B8C]">
                      @
                    </span>
                    <input
                      type="text"
                      value={handle}
                      onChange={(e) => setHandle(e.target.value.replace(/^@+/, ''))}
                      maxLength={32}
                      placeholder="almaty_tech"
                      className="v7-input pl-8!"
                    />
                  </div>
                  <div className="mt-1.5 min-h-[18px] text-[11px]">
                    {handleCheckState.checking ? (
                      <span className="text-[#717B8C] flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" /> Проверка доступности адреса…
                      </span>
                    ) : handleCheckState.available === true ? (
                      <span className="text-emerald-600 font-medium flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Адрес @{normalizedHandle} свободен
                      </span>
                    ) : handleCheckState.reason ? (
                      <span className="text-red-600 font-medium flex items-start gap-1">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{handleCheckState.reason}</span>
                      </span>
                    ) : name.trim().length > 0 && !step1Validation.ok ? (
                      <span className="text-amber-600 font-medium">{step1Validation.error}</span>
                    ) : (
                      <span className="text-[#717B8C]">
                        Только латиница, цифры и «_» (от 3 до 32 символов).
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#18191C] mb-1">
                    Краткое описание
                  </label>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={600}
                    rows={3}
                    placeholder="О чём это сообщество и что здесь обсуждают…"
                    className="v7-input resize-none"
                  />
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <p className="text-xs text-[#717B8C]">
                Выберите основную тематику сообщества — по ней пользователи смогут находить вас в каталоге.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {categories.map((cat) => {
                  const selected = cat.id === categoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategoryId(cat.id)}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex flex-col gap-1.5 min-h-[76px] ${
                        selected
                          ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                          : 'bg-[#F7F9FC] border-[#ECEFF4] text-[#18191C] hover:bg-[#F3F5F8]'
                      }`}
                    >
                      <CategoryIcon name={cat.icon} className="w-4 h-4 shrink-0" />
                      <span className="text-xs font-semibold leading-tight">{cat.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#18191C] mb-2">
                  Тип доступа
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setVisibility('public')}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                      visibility === 'public'
                        ? 'bg-[#EBF3FF] border-[#0077FF]'
                        : 'bg-[#F7F9FC] border-[#ECEFF4]'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-[#18191C]">
                      <Globe className="w-4 h-4 text-[#0077FF]" />
                      <span>Публичное</span>
                    </div>
                    <p className="text-[11px] text-[#717B8C] mt-1">
                      Видно в каталоге, каждый может вступить сразу.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setVisibility('private')}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                      visibility === 'private'
                        ? 'bg-[#EBF3FF] border-[#0077FF]'
                        : 'bg-[#F7F9FC] border-[#ECEFF4]'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-[#18191C]">
                      <Lock className="w-4 h-4 text-[#0077FF]" />
                      <span>Закрытое</span>
                    </div>
                    <p className="text-[11px] text-[#717B8C] mt-1">
                      Вступление только по приглашению или одобренной заявке.
                    </p>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#18191C] mb-1">
                    Кто может публиковать записи
                  </label>
                  <select
                    value={postingPolicy}
                    onChange={(e) => setPostingPolicy(e.target.value as CommunityPostingPolicy)}
                    className="v7-input text-xs"
                  >
                    <option value="owner_admins">Только владелец и администраторы</option>
                    <option value="members">Участники сообщества</option>
                    <option value="all">Все пользователи</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#18191C] mb-1">
                    Кто может приглашать участников
                  </label>
                  <select
                    value={invitePolicy}
                    onChange={(e) => setInvitePolicy(e.target.value as CommunityInvitePolicy)}
                    className="v7-input text-xs"
                  >
                    <option value="owner_admins">Только администраторы</option>
                    <option value="members">Все участники</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#18191C] mb-1.5">
                  Кто может писать в сообщество (личные сообщения)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'all', label: 'Все', desc: 'Любой пользователь' },
                      { id: 'subscribers', label: 'Подписчики', desc: 'Только участники' },
                      { id: 'nobody', label: 'Никто', desc: 'Сообщения отключены' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setClientMessagingPolicy(opt.id)}
                      className={`p-2.5 rounded-xl border text-left cursor-pointer transition-colors ${
                        clientMessagingPolicy === opt.id
                          ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                          : 'bg-[#F7F9FC] border-[#ECEFF4] text-[#18191C] hover:bg-[#F3F5F8]'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="text-[10.5px] text-[#717B8C] mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 p-3 rounded-xl bg-[#F7F9FC] border border-[#ECEFF4]">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-[#18191C]">
                      Предмодерация публикаций
                    </div>
                    <div className="text-[11px] text-[#717B8C]">
                      Посты обычных участников попадают на проверку модераторам
                    </div>
                  </div>
                  <Toggle
                    size="sm"
                    checked={preModerationEnabled}
                    ariaLabel="Предмодерация публикаций"
                    onChange={setPreModerationEnabled}
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#ECEFF4]">
                  <div>
                    <div className="text-xs font-semibold text-[#18191C]">Комментарии</div>
                    <div className="text-[11px] text-[#717B8C]">
                      Разрешить обсуждения под записями
                    </div>
                  </div>
                  <Toggle
                    size="sm"
                    checked={commentsEnabled}
                    ariaLabel="Комментарии"
                    onChange={setCommentsEnabled}
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#ECEFF4]">
                  <div>
                    <div className="text-xs font-semibold text-[#18191C]">Реакции</div>
                    <div className="text-[11px] text-[#717B8C]">
                      Эмодзи-реакции на посты сообщества
                    </div>
                  </div>
                  <Toggle
                    size="sm"
                    checked={reactionsEnabled}
                    ariaLabel="Реакции"
                    onChange={setReactionsEnabled}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#18191C] mb-1">
                  Правила сообщества
                </label>
                <textarea
                  value={rulesText}
                  onChange={(e) => setRulesText(e.target.value)}
                  maxLength={4000}
                  rows={3}
                  className="v7-input text-xs resize-none"
                />
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#ECEFF4] overflow-hidden bg-white">
                <div className="h-28 bg-[#0077FF]/15 relative overflow-hidden">
                  {coverPreview ? (
                    <img src={coverPreview} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-r from-[#0077FF]/20 to-[#0077FF]/5" />
                  )}
                </div>
                <div className="p-4 pt-0">
                  <div className="flex items-end gap-3 -mt-7">
                    <div className="w-14 h-14 rounded-2xl bg-[#0077FF] text-white font-bold text-xl flex items-center justify-center border-2 border-[var(--panel)] shadow-sm overflow-hidden shrink-0">
                      {avatarPreview ? (
                        <img src={avatarPreview} alt="" className="w-full h-full object-cover" />
                      ) : (
                        name.trim().slice(0, 1).toUpperCase() || 'M'
                      )}
                    </div>
                    <div className="pt-8 min-w-0">
                      <h3 className="text-sm font-bold text-[#18191C] truncate">
                        {step1Validation.cleanName}
                      </h3>
                      <p className="text-xs text-[#717B8C] truncate">
                        @{normalizedHandle} · {selectedCategory?.name}
                      </p>
                    </div>
                  </div>

                  {description.trim() && (
                    <p className="text-xs text-[#18191C] mt-3 leading-relaxed">
                      {description.trim()}
                    </p>
                  )}

                  <div className="mt-3 pt-3 border-t border-[#ECEFF4] grid grid-cols-2 gap-2 text-[11px] text-[#717B8C]">
                    <div className="flex items-center gap-1.5">
                      {visibility === 'public' ? (
                        <Globe className="w-3.5 h-3.5 text-[#0077FF]" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-[#0077FF]" />
                      )}
                      <span>{visibility === 'public' ? 'Публичное' : 'Закрытое'}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#0077FF]" />
                      <span>1 участник (Вы — владелец)</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#EBF3FF] text-xs text-[#18191C] flex items-start gap-2">
                <Sparkles className="w-4 h-4 text-[#0077FF] shrink-0 mt-0.5" />
                <span>
                  Сообщество создаётся сразу после подтверждения. Для публичных сообществ автоматически проверяются уникальность @адреса и защита от подделки официальных страниц.
                </span>
              </div>

              {submitError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {submitError}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="shrink-0 border-t border-[#ECEFF4] bg-[#F7F9FC] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
        <div className="w-full max-w-2xl mx-auto px-4 sm:px-5 pt-3 flex items-center justify-between gap-2">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
              className="px-4 py-2.5 rounded-xl bg-[#F3F5F8] hover:bg-[#EDEFEF] text-xs font-semibold text-[#18191C] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Назад</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-[#F3F5F8] hover:bg-[#EDEFEF] text-xs font-semibold text-[#18191C] cursor-pointer transition-colors"
            >
              Отмена
            </button>
          )}

          {step < 4 ? (
            <button
              type="button"
              disabled={step === 1 && !canProceedStep1}
              onClick={() => setStep((s) => (s < 4 ? ((s + 1) as 1 | 2 | 3 | 4) : s))}
              className="px-5 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <span>Далее</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleCreate}
              className="px-5 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>{submitting ? 'Создание…' : 'Создать сообщество'}</span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

import React, { useState } from 'react';
import {
  X,
  RotateCcw,
  Plus,
  ArrowLeft,
  ArrowRight,
  Check,
  Sparkles,
  Sun,
  Moon,
  SlidersHorizontal,
  Layers,
  Eye,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import {
  DEFAULT_NAV_ORDER,
  MAX_NAV_ITEMS,
  MIN_NAV_ITEMS,
  NAV_ACCENT_CLASSES,
  NAV_BUTTON_CATALOG,
  NAV_GRID_COLS_CLASS,
  NAV_ITEM_META,
  NavAccentColor,
  NavAppearanceConfig,
  NavBarStyle,
  NavButtonShape,
  NavItemKey,
  NavPlusStyle,
  getNavButtonShapeClass,
  getNavPlusStyles,
  parseNavAppearance,
  sanitizeNavOrder,
  serializeNavAppearance,
} from './MobileNav';

interface MobileNavCustomizerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHAPE_OPTIONS: { id: NavButtonShape; label: string }[] = [
  { id: 'rounded', label: 'Закругл.' },
  { id: 'pill', label: 'Капсула' },
  { id: 'squircle', label: 'Сквиркл' },
  { id: 'square', label: 'Строгая' },
  { id: 'soft', label: 'Рамка' },
];

const BAR_STYLE_OPTIONS: { id: NavBarStyle; label: string; hint: string }[] = [
  { id: 'glass', label: 'Стекло', hint: 'Полупрозрачная' },
  { id: 'liquid', label: 'Liquid Glass', hint: 'Жидкое стекло' },
  { id: 'solid', label: 'Сплошная', hint: 'Плотный фон' },
  { id: 'float', label: 'Парящая', hint: 'С отступами' },
];

const PLUS_STYLE_OPTIONS: { id: NavPlusStyle; label: string }[] = [
  { id: 'circle', label: 'Круг' },
  { id: 'squircle', label: 'Сквиркл' },
  { id: 'pill', label: 'Капсула' },
  { id: 'gradient', label: 'Градиент' },
  { id: 'neon', label: 'Неон' },
  { id: 'square', label: 'Квадрат' },
  { id: 'diamond', label: 'Ромб' },
];

const ACCENT_OPTIONS: NavAccentColor[] = ['blue', 'violet', 'emerald', 'rose', 'amber'];

const QUICK_PRESETS: {
  id: string;
  label: string;
  description: string;
  order: NavItemKey[];
  appearance: Partial<NavAppearanceConfig>;
  plusStyle?: NavPlusStyle;
}[] = [
  {
    id: 'standard',
    label: 'Стандарт Mender',
    description: 'Чаты, Люди, «+», Новости, Меню',
    order: ['chats', 'people', 'create', 'feed', 'menu'],
    appearance: { shape: 'rounded', showLabels: true, barStyle: 'glass', accent: 'blue' },
    plusStyle: 'circle',
  },
  {
    id: 'communication',
    label: 'Фокус на общение',
    description: 'Чаты, Звонки, «+», Люди, Меню',
    order: ['chats', 'calls', 'create', 'people', 'menu'],
    appearance: { shape: 'pill', showLabels: true, barStyle: 'glass', accent: 'blue' },
    plusStyle: 'gradient',
  },
  {
    id: 'media',
    label: 'Медиа и сообщества',
    description: 'Чаты, Новости, Видео, Музыка, Меню',
    order: ['chats', 'feed', 'video', 'music', 'menu'],
    appearance: { shape: 'squircle', showLabels: true, barStyle: 'solid', accent: 'violet' },
  },
  {
    id: 'liquid',
    label: 'Liquid Glass',
    description: 'Жидкое стекло, капсулы и градиент «+»',
    order: ['chats', 'people', 'create', 'feed', 'menu'],
    appearance: { shape: 'pill', showLabels: true, barStyle: 'liquid', accent: 'blue' },
    plusStyle: 'gradient',
  },
  {
    id: 'minimal',
    label: 'Парящий минимализм',
    description: '4 кнопки без текста и парящая панель',
    order: ['chats', 'create', 'feed', 'menu'],
    appearance: { shape: 'pill', showLabels: false, barStyle: 'float', accent: 'emerald' },
    plusStyle: 'neon',
  },
];

export const MobileNavCustomizerModal: React.FC<MobileNavCustomizerModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { privateData, themeMode, updatePrivatePreferences } = useAuth();
  const { chats } = useChat();

  const appIsDark = themeMode === 'dark' || Boolean(privateData?.darkMode);
  const [activeSubTab, setActiveSubTab] = useState<'buttons' | 'style'>('buttons');
  const [previewDark, setPreviewDark] = useState<boolean>(appIsDark);
  const [previewActiveKey, setPreviewActiveKey] = useState<NavItemKey>('chats');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  if (!isOpen) return null;

  const currentOrder = sanitizeNavOrder(privateData?.navOrder);
  const appearance = parseNavAppearance(privateData?.navButtonShape);
  const currentPlusStyle = (privateData?.navPlusStyle || 'circle') as NavPlusStyle;
  const activeChatsCount = chats.filter(c => !c.isArchived).length;
  const availableOtherButtons = NAV_BUTTON_CATALOG.filter(
    item => !currentOrder.includes(item.id)
  );
  const acc = NAV_ACCENT_CLASSES[appearance.accent];

  const notifySaved = (msg: string) => {
    setSavedNotice(msg);
    window.setTimeout(() => {
      setSavedNotice(prev => (prev === msg ? null : prev));
    }, 2200);
  };

  const handleSaveOrder = async (nextOrder: NavItemKey[], msg: string) => {
    await updatePrivatePreferences({ navOrder: nextOrder });
    if (!nextOrder.includes(previewActiveKey) && nextOrder.length > 0) {
      setPreviewActiveKey(nextOrder[0]);
    }
    notifySaved(msg);
  };

  const handleSaveAppearance = async (
    patch: Partial<NavAppearanceConfig>,
    msg: string
  ) => {
    const next: NavAppearanceConfig = { ...appearance, ...patch };
    await updatePrivatePreferences({ navButtonShape: serializeNavAppearance(next) });
    notifySaved(msg);
  };

  const moveNavButton = async (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= currentOrder.length) return;
    const next = [...currentOrder];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    await handleSaveOrder(next, 'Порядок кнопок обновлён');
  };

  const addButtonToBar = async (key: NavItemKey) => {
    if (currentOrder.includes(key)) return;
    if (currentOrder.length >= MAX_NAV_ITEMS) {
      notifySaved(`Максимум ${MAX_NAV_ITEMS} кнопок — уберите одну, чтобы добавить новую`);
      return;
    }
    const next = [...currentOrder, key];
    setPreviewActiveKey(key === 'create' ? previewActiveKey : key);
    await handleSaveOrder(next, `Кнопка «${NAV_ITEM_META[key].label}» добавлена на панель`);
  };

  const removeButtonFromBar = async (key: NavItemKey) => {
    if (currentOrder.length <= MIN_NAV_ITEMS) {
      notifySaved(`На панели должно оставаться минимум ${MIN_NAV_ITEMS} кнопки`);
      return;
    }
    const next = currentOrder.filter(k => k !== key);
    await handleSaveOrder(next, `Кнопка «${NAV_ITEM_META[key].label}» убрана с панели`);
  };

  const applyPreset = async (preset: (typeof QUICK_PRESETS)[number]) => {
    const nextAppearance: NavAppearanceConfig = {
      ...appearance,
      ...preset.appearance,
    };
    await updatePrivatePreferences({
      navOrder: [...preset.order],
      navButtonShape: serializeNavAppearance(nextAppearance),
      ...(preset.plusStyle ? { navPlusStyle: preset.plusStyle } : {}),
    });
    setPreviewActiveKey(preset.order[0]);
    notifySaved(`Шаблон «${preset.label}» применён`);
  };

  const handleResetAll = async () => {
    await updatePrivatePreferences({
      navOrder: [...DEFAULT_NAV_ORDER],
      navButtonShape: serializeNavAppearance({
        shape: 'rounded',
        showLabels: true,
        barStyle: 'glass',
        accent: 'blue',
      }),
      navPlusStyle: 'circle',
    });
    setPreviewActiveKey('chats');
    notifySaved('Сброшено к стандартному виду');
  };

  const gridColsClass = NAV_GRID_COLS_CLASS[currentOrder.length] || 'grid-cols-5';
  const isDense = currentOrder.length >= 6;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full sm:max-w-xl max-h-[92dvh] bg-white text-[#19191A] rounded-t-3xl sm:rounded-3xl shadow-2xl border border-[#E1E3E6] flex flex-col overflow-hidden"
      >
        {/* Шапка меню */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between gap-3 bg-[#F7F8FA] shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-[#19191A] truncate">
                Кнопки нижней панели
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold shrink-0">
                {currentOrder.length}/{MAX_NAV_ITEMS}
              </span>
            </div>
            <p className="text-[11px] text-[#626D7A] truncate">
              Живой предпросмотр, порядок, выбор других разделов и свой стиль
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white border border-[#E1E3E6] text-[#626D7A] hover:text-[#19191A] cursor-pointer shrink-0"
            aria-label="Закрыть меню"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Блок 1: Живой интерактивный ПРЕДПРОСМОТР */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#F2F4F8] border-b border-[#E1E3E6] space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#19191A]">
              <Eye className="w-3.5 h-3.5 text-[#0077FF]" />
              <span>Предпросмотр нижней панели</span>
              <span className="text-[11px] font-normal text-[#626D7A] hidden sm:inline">
                (нажмите на кнопку в макете)
              </span>
            </div>
            <div className="flex items-center gap-1 bg-white border border-[#E1E3E6] rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setPreviewDark(false)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  !previewDark ? 'bg-[#0077FF] text-white' : 'text-[#626D7A]'
                }`}
              >
                <Sun className="w-3 h-3" />
                <span>Светлая</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewDark(true)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  previewDark ? 'bg-[#191B1F] text-white' : 'text-[#626D7A]'
                }`}
              >
                <Moon className="w-3 h-3" />
                <span>Тёмная</span>
              </button>
            </div>
          </div>

          {/* Макет экрана телефона снизу */}
          <div
            className={`rounded-2xl border overflow-hidden transition-colors ${
              previewDark
                ? 'bg-gradient-to-br from-[#162138] via-[#111318] to-[#1D1830] border-[#262930]'
                : 'bg-gradient-to-br from-[#DCEAFF] via-[#E9EFF8] to-[#EAE6FF] border-[#D7DFEB]'
            }`}
          >
            <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between text-[10px] opacity-75">
              <span className={previewDark ? 'text-[#A5B1C4]' : 'text-[#4B5563]'}>
                Экран телефона
              </span>
              <span className={previewDark ? 'text-[#A5B1C4]' : 'text-[#4B5563]'}>
                {appearance.barStyle === 'liquid'
                  ? 'Liquid Glass'
                  : appearance.barStyle === 'float'
                  ? 'Парящая панель'
                  : appearance.barStyle === 'solid'
                  ? 'Сплошная панель'
                  : 'Стеклянная панель'}
              </span>
            </div>

            <div
              className={
                appearance.barStyle === 'float' || appearance.barStyle === 'liquid'
                  ? 'px-2.5 pb-2.5'
                  : ''
              }
            >
              <div
                className={`min-h-[54px] grid ${gridColsClass} items-center px-1 py-1 transition-all ${
                  appearance.barStyle === 'liquid'
                    ? `rounded-[22px] border backdrop-blur-2xl backdrop-saturate-150 ${
                        previewDark
                          ? 'bg-[#191D26]/65 border-white/15 text-[#F2F4F8] shadow-[0_10px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]'
                          : 'bg-white/62 border-white/85 text-[#18191C] shadow-[0_8px_24px_rgba(15,23,42,0.12),inset_0_1px_1px_rgba(255,255,255,0.95)]'
                      }`
                    : appearance.barStyle === 'float'
                    ? `rounded-2xl border shadow-md ${
                        previewDark
                          ? 'bg-[#191B1F]/95 border-[#323640] text-[#F2F4F8]'
                          : 'bg-white/95 border-[#DCE2EC] text-[#18191C]'
                      }`
                    : appearance.barStyle === 'solid'
                    ? `border-t ${
                        previewDark
                          ? 'bg-[#191B1F] border-[#262930] text-[#F2F4F8]'
                          : 'bg-white border-[#E1E3E6] text-[#18191C]'
                      }`
                    : `border-t backdrop-blur-md ${
                        previewDark
                          ? 'bg-[#191B1F]/90 border-[#262930] text-[#F2F4F8]'
                          : 'bg-white/90 border-[#ECEFF4] text-[#18191C]'
                      }`
                }`}
              >
                {currentOrder.map(key => {
                  if (key === 'create') {
                    const { containerClass, iconClass } = getNavPlusStyles(
                      currentPlusStyle,
                      previewDark,
                      appearance.accent,
                      true
                    );
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => notifySaved('Кнопка «+» открывает меню быстрого создания')}
                        className={`flex items-center justify-center min-h-[44px] cursor-pointer ${acc.text}`}
                        title="Создать"
                      >
                        <div className={containerClass}>
                          <Plus className={iconClass} />
                        </div>
                      </button>
                    );
                  }

                  const meta = NAV_ITEM_META[key];
                  if (!meta) return null;
                  const Icon = meta.icon;
                  const isActiveSample = previewActiveKey === key;

                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPreviewActiveKey(key)}
                      className={`flex flex-col items-center justify-center min-h-[44px] cursor-pointer transition-colors ${
                        isActiveSample
                          ? `${acc.text} font-semibold`
                          : previewDark
                          ? 'text-[#8C95A6]'
                          : 'text-[#717B8C]'
                      }`}
                    >
                      <div
                        className={`flex flex-col items-center transition-all ${getNavButtonShapeClass(
                          appearance.shape,
                          isActiveSample,
                          appearance.accent,
                          true
                        )}`}
                      >
                        <div className="relative flex items-center justify-center">
                          <Icon
                            className={`${
                              appearance.showLabels ? 'w-4 h-4 mb-0.5' : 'w-5 h-5'
                            } shrink-0`}
                          />
                          {key === 'menu' && appearance.showLabels && (
                            <span
                              className={`absolute -top-1 -right-2.5 px-1 rounded-full ${acc.badgeBg} text-white text-[7px] font-bold leading-[10px]`}
                            >
                              8.0
                            </span>
                          )}
                          {key === 'chats' &&
                            activeChatsCount > 0 &&
                            (!appearance.showLabels || isDense) && (
                              <span
                                className={`absolute -top-1.5 -right-2.5 min-w-[14px] h-[14px] px-1 rounded-full ${acc.badgeBg} text-white text-[8px] font-bold leading-[14px] text-center tabular-nums`}
                              >
                                {activeChatsCount > 99 ? '99+' : activeChatsCount}
                              </span>
                            )}
                        </div>
                        {appearance.showLabels && (
                          <span
                            className={`${
                              isDense ? 'text-[9px]' : 'text-[10px]'
                            } leading-tight whitespace-nowrap`}
                          >
                            {meta.label}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Переключатель вкладок внутри меню */}
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setActiveSubTab('buttons')}
              className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer transition-colors ${
                activeSubTab === 'buttons'
                  ? 'bg-[#0077FF] text-white border-[#0077FF]'
                  : 'bg-white text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>Порядок и другие кнопки</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('style')}
              className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer transition-colors ${
                activeSubTab === 'style'
                  ? 'bg-[#0077FF] text-white border-[#0077FF]'
                  : 'bg-white text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>Настроить под себя</span>
            </button>
          </div>
        </div>

        {/* Прокручиваемое содержимое выбранной вкладки */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {activeSubTab === 'buttons' && (
            <>
              {/* Блок 2: Порядок активных кнопок */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-[#19191A]">
                      Порядок кнопок на панели (слева направо)
                    </h3>
                    <p className="text-[11px] text-[#626D7A]">
                      От {MIN_NAV_ITEMS} до {MAX_NAV_ITEMS} кнопок · двигайте стрелками или убирайте лишние
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {currentOrder.map((key, idx) => {
                    const meta = NAV_ITEM_META[key];
                    if (!meta) return null;
                    const Icon = meta.icon;
                    const canRemove = currentOrder.length > MIN_NAV_ITEMS;
                    return (
                      <div
                        key={key}
                        className="px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-5 h-5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[11px] font-bold flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <Icon className="w-4 h-4 text-[#0077FF] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#19191A] truncate">
                              {meta.label}
                            </div>
                            <div className="text-[10px] text-[#818C99] truncate">
                              {meta.description}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void moveNavButton(idx, -1)}
                            className="p-1.5 rounded-lg bg-white border border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF] disabled:opacity-35 cursor-pointer"
                            title="Сдвинуть влево"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === currentOrder.length - 1}
                            onClick={() => void moveNavButton(idx, 1)}
                            className="p-1.5 rounded-lg bg-white border border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF] disabled:opacity-35 cursor-pointer"
                            title="Сдвинуть вправо"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!canRemove}
                            onClick={() => void removeButtonFromBar(key)}
                            className="p-1.5 rounded-lg bg-white border border-[#E1E3E6] text-[#E64646] hover:bg-[#FFEAEA] disabled:opacity-30 cursor-pointer"
                            title={
                              canRemove
                                ? 'Убрать с нижней панели'
                                : `Минимум ${MIN_NAV_ITEMS} кнопки`
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Блок 3: Другие кнопки (можно выбрать) */}
              <div className="pt-3 border-t border-[#E1E3E6] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-[#19191A]">
                      Другие кнопки (можно выбрать)
                    </h3>
                    <p className="text-[11px] text-[#626D7A]">
                      {currentOrder.length >= MAX_NAV_ITEMS
                        ? `Достигнут лимит (${MAX_NAV_ITEMS}). Уберите любую кнопку выше, чтобы добавить другую.`
                        : 'Нажмите «Добавить», чтобы вынести нужный раздел прямо в нижнюю панель'}
                    </p>
                  </div>
                </div>

                {availableOtherButtons.length === 0 ? (
                  <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] text-xs text-[#626D7A] text-center">
                    Все доступные кнопки уже вынесены или выбраны!
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {availableOtherButtons.map(item => {
                      const Icon = item.icon;
                      const isFull = currentOrder.length >= MAX_NAV_ITEMS;
                      return (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-white border border-[#E1E3E6] text-[#0077FF] flex items-center justify-center shrink-0">
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#19191A] truncate">
                                {item.label}
                              </div>
                              <div className="text-[10px] text-[#818C99] truncate">
                                {item.description}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isFull}
                            onClick={() => void addButtonToBar(item.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-[11px] font-bold cursor-pointer shrink-0 disabled:opacity-40"
                          >
                            + Добавить
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {activeSubTab === 'style' && (
            <div className="space-y-4">
              {/* Быстрые шаблоны под себя */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#19191A]">
                  <Sparkles className="w-3.5 h-3.5 text-[#0077FF]" />
                  <span>Готовые наборы под себя</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {QUICK_PRESETS.map(preset => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => void applyPreset(preset)}
                      className="p-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#EBF3FF]/70 border border-[#E1E3E6] hover:border-[#0077FF]/50 text-left transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-bold text-[#19191A]">{preset.label}</div>
                      <div className="text-[10px] text-[#626D7A] mt-0.5 truncate">
                        {preset.description}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Подписи под иконками */}
              <div className="space-y-2 pt-2 border-t border-[#ECEFF4]">
                <div className="text-xs font-bold text-[#19191A]">Подписи под иконками</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleSaveAppearance({ showLabels: true }, 'Подписи кнопок включены')
                    }
                    className={`py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                      appearance.showLabels
                        ? 'bg-[#0077FF] text-white border-[#0077FF]'
                        : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6]'
                    }`}
                  >
                    Иконка + текст
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleSaveAppearance(
                        { showLabels: false },
                        'Включён компактный режим без подписей'
                      )
                    }
                    className={`py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                      !appearance.showLabels
                        ? 'bg-[#0077FF] text-white border-[#0077FF]'
                        : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6]'
                    }`}
                  >
                    Только иконки
                  </button>
                </div>
              </div>

              {/* Вид панели */}
              <div className="space-y-2 pt-2 border-t border-[#ECEFF4]">
                <div className="text-xs font-bold text-[#19191A]">Оформление панели</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {BAR_STYLE_OPTIONS.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        void handleSaveAppearance(
                          { barStyle: opt.id },
                          `Стиль панели «${opt.label}» применён`
                        )
                      }
                      className={`py-2 px-2.5 rounded-xl border text-center cursor-pointer transition-colors ${
                        appearance.barStyle === opt.id
                          ? 'bg-[#0077FF] text-white border-[#0077FF]'
                          : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div
                        className={`text-[10px] ${
                          appearance.barStyle === opt.id ? 'text-white/80' : 'text-[#818C99]'
                        }`}
                      >
                        {opt.hint}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Цвет акцента */}
              <div className="space-y-2 pt-2 border-t border-[#ECEFF4]">
                <div className="text-xs font-bold text-[#19191A]">Цвет выделения активной кнопки</div>
                <div className="flex flex-wrap gap-2">
                  {ACCENT_OPTIONS.map(colorKey => {
                    const meta = NAV_ACCENT_CLASSES[colorKey];
                    const selected = appearance.accent === colorKey;
                    return (
                      <button
                        key={colorKey}
                        type="button"
                        onClick={() =>
                          void handleSaveAppearance(
                            { accent: colorKey },
                            `Акцент «${meta.name}» применён`
                          )
                        }
                        className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer transition-all ${
                          selected
                            ? 'bg-[#19191A] text-white border-[#19191A]'
                            : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/40"
                          style={{ backgroundColor: meta.hex }}
                        />
                        <span>{meta.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Форма кнопок */}
              <div className="space-y-2 pt-2 border-t border-[#ECEFF4]">
                <div className="text-xs font-bold text-[#19191A]">Форма подсветки кнопок</div>
                <div className="flex flex-wrap gap-1.5">
                  {SHAPE_OPTIONS.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        void handleSaveAppearance(
                          { shape: opt.id },
                          `Форма «${opt.label}» применена`
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                        appearance.shape === opt.id
                          ? 'bg-[#0077FF] text-white border-[#0077FF]'
                          : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Стиль кнопки + */}
              <div className="space-y-2 pt-2 border-t border-[#ECEFF4]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#19191A]">Стиль кнопки «+»</span>
                  {!currentOrder.includes('create') && (
                    <span className="text-[10px] text-[#818C99]">
                      Добавьте «+» во вкладке «Порядок и другие кнопки»
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PLUS_STYLE_OPTIONS.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={async () => {
                        await updatePrivatePreferences({ navPlusStyle: opt.id });
                        notifySaved(`Стиль «+» (${opt.label}) сохранён`);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                        currentPlusStyle === opt.id
                          ? 'bg-[#0077FF] text-white border-[#0077FF]'
                          : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Нижняя строка действий */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => void handleResetAll()}
            className="px-3 py-2 rounded-xl bg-white hover:bg-[#EAECEF] border border-[#E1E3E6] text-xs font-semibold text-[#5C6470] flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Сбросить</span>
          </button>

          <div className="flex items-center gap-2 ml-auto">
            {savedNotice && (
              <span className="text-[11px] font-semibold text-[#2E7D32] bg-[#E8F9E8] border border-[#C8E6C9] rounded-lg px-2.5 py-1">
                {savedNotice}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Готово</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

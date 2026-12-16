import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Globe,
  Loader2,
  Menu,
  Plus,
  Radio,
  RotateCcw,
  Server,
  Shield,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import {
  NetworkCategory,
  NetworkOption,
  addCustomNetworkOption,
  applySingleNetworkSelection,
  getNetworkOptionsCatalog,
  getSavedNetworkSelection,
  removeCustomNetworkOption,
  testNetworkOptionConnectivity,
} from '../../utils/networkConfig';

interface NetworkMenuModalProps {
  onClose: () => void;
  onApplied?: (message: string) => Promise<void> | void;
}

const CATEGORY_TABS: Array<{ id: 'all' | NetworkCategory; label: string }> = [
  { id: 'all', label: 'Весь список' },
  { id: 'server', label: 'Серверы' },
  { id: 'proxy', label: 'Прокси' },
  { id: 'dns', label: 'DNS-серверы' },
];

export const NetworkMenuModal: React.FC<NetworkMenuModalProps> = ({ onClose, onApplied }) => {
  const [catalogVersion, setCatalogVersion] = useState(0);
  const catalog = useMemo(() => getNetworkOptionsCatalog(), [catalogVersion]);
  const saved = useMemo(() => getSavedNetworkSelection(), []);

  const [categoryFilter, setCategoryFilter] = useState<'all' | NetworkCategory>('all');
  const [selectedId, setSelectedId] = useState<string>(saved.selectedId);
  const [customValues, setCustomValues] = useState<Record<string, string>>(saved.customValues);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addCategory, setAddCategory] = useState<NetworkCategory>('server');
  const [addTitle, setAddTitle] = useState('');
  const [addAddress, setAddAddress] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const selectedOption: NetworkOption =
    catalog.find(o => o.id === selectedId) || catalog[0];

  const allSections: Array<{
    category: NetworkCategory;
    title: string;
    subtitle: string;
    items: NetworkOption[];
  }> = [
    {
      category: 'server',
      title: 'Серверы Mender',
      subtitle: 'Основной, локальный или собственный API-сервер',
      items: catalog.filter(i => i.category === 'server'),
    },
    {
      category: 'proxy',
      title: 'Прокси-серверы',
      subtitle: 'Mender Relay шлюз, SOCKS5 или HTTP/HTTPS прокси',
      items: catalog.filter(i => i.category === 'proxy'),
    },
    {
      category: 'dns',
      title: 'DNS-серверы (DoH)',
      subtitle: 'Системный или защищённый DNS поверх HTTPS',
      items: catalog.filter(i => i.category === 'dns'),
    },
  ];
  const groupedSections = allSections.filter(
    sec => categoryFilter === 'all' || sec.category === categoryFilter
  );

  const handleTestCurrent = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await testNetworkOptionConnectivity(
        selectedOption,
        customValues[selectedOption.id]
      );
      setFeedback({ ok: res.ok, text: res.detail });
    } finally {
      setTesting(false);
    }
  };

  const handleApply = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await applySingleNetworkSelection({
        selectedId,
        customValues,
      });
      setFeedback({ ok: res.ok, text: res.message });
      if (res.ok) {
        await onApplied?.(res.message);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResetDefault = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      setSelectedId('server_main');
      const res = await applySingleNetworkSelection({
        selectedId: 'server_main',
        customValues,
      });
      setFeedback({ ok: res.ok, text: res.message });
      if (res.ok) {
        await onApplied?.(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const renderCategoryIcon = (category: NetworkCategory, active: boolean) => {
    const cls = `w-4 h-4 shrink-0 ${active ? 'text-[#0077FF]' : 'text-[#626D7A]'}`;
    if (category === 'server') return <Server className={cls} />;
    if (category === 'proxy') return <Shield className={cls} />;
    return <Globe className={cls} />;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-xl bg-white border border-[#E1E3E6] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[88dvh] text-[#19191A]"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
              <Menu className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-[#19191A] truncate">
                Меню подключения: Сервер, Прокси и DNS
              </h3>
              <p className="text-[11px] text-[#818C99] truncate">
                Выберите один активный вариант из общего списка
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="w-8 h-8 rounded-lg text-[#818C99] hover:text-[#19191A] hover:bg-[#F2F3F5] flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Закрыть меню подключения"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category quick filter + add custom button */}
        <div className="px-4 sm:px-5 pt-3 pb-2 border-b border-[#F0F2F5] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {CATEGORY_TABS.map(tab => {
              const active = categoryFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-[#F2F3F5] hover:bg-[#E7E9ED] text-[#5C6470]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              if (categoryFilter !== 'all') setAddCategory(categoryFilter);
              setShowAddForm(v => !v);
              setFeedback(null);
            }}
            className="px-2.5 py-1.5 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Добавить свой</span>
          </button>
        </div>

        {showAddForm && (
          <div className="px-4 sm:px-5 py-3 bg-[#F7F8FA] border-b border-[#E1E3E6] space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#19191A]">
                Добавить свой сервер, прокси или DNS в список
              </span>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="text-[11px] text-[#818C99] hover:text-[#19191A] cursor-pointer"
              >
                Свернуть
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {([
                { id: 'server', label: 'Сервер' },
                { id: 'proxy', label: 'Прокси' },
                { id: 'dns', label: 'DNS' },
              ] as Array<{ id: NetworkCategory; label: string }>).map(cat => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setAddCategory(cat.id)}
                  className={`py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                    addCategory === cat.id
                      ? 'bg-[#0077FF] text-white border-[#0077FF]'
                      : 'bg-white text-[#5C6470] border-[#E1E3E6] hover:bg-[#F2F3F5]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={addTitle}
                onChange={e => setAddTitle(e.target.value)}
                placeholder="Название (необязательно, напр. Мой VPS)"
                className="v7-input text-xs bg-white"
              />
              <input
                type="text"
                value={addAddress}
                onChange={e => setAddAddress(e.target.value)}
                placeholder={
                  addCategory === 'server'
                    ? 'https://my-server.ru или 192.168.1.10:3000'
                    : addCategory === 'proxy'
                    ? 'socks5://127.0.0.1:1080 или http://proxy:8080'
                    : 'https://dns.example.com/dns-query или 1.1.1.1'
                }
                className="v7-input font-mono text-xs bg-white"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  const res = addCustomNetworkOption({
                    category: addCategory,
                    title: addTitle,
                    address: addAddress,
                  });
                  if (!res.ok) {
                    setFeedback({ ok: false, text: res.error });
                    return;
                  }
                  setCatalogVersion(v => v + 1);
                  setSelectedId(res.option.id);
                  setAddTitle('');
                  setAddAddress('');
                  setShowAddForm(false);
                  setFeedback({
                    ok: true,
                    text: `Добавлено «${res.option.title}». Нажмите «Применить» для подключения.`,
                  });
                }}
                className="px-3.5 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold cursor-pointer"
              >
                Сохранить в список
              </button>
            </div>
          </div>
        )}

        {/* Single-select list */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3 space-y-4">
          {groupedSections.map(section => (
            <div key={section.category} className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-1">
                <div>
                  <div className="text-xs font-bold text-[#19191A]">{section.title}</div>
                  <div className="text-[11px] text-[#818C99]">{section.subtitle}</div>
                </div>
                <span className="text-[10px] font-semibold text-[#818C99] uppercase tracking-wide">
                  Только одно
                </span>
              </div>

              <div className="space-y-1.5">
                {section.items.map(opt => {
                  const isSelected = selectedId === opt.id;
                  const customVal = customValues[opt.id] ?? '';
                  return (
                    <div
                      key={opt.id}
                      onClick={() => {
                        setSelectedId(opt.id);
                        setFeedback(null);
                      }}
                      role="radio"
                      aria-checked={isSelected}
                      tabIndex={0}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedId(opt.id);
                          setFeedback(null);
                        }
                      }}
                      className={`p-3 rounded-xl border transition-all cursor-pointer select-none ${
                        isSelected
                          ? 'bg-[#EBF3FF]/70 border-[#0077FF] ring-1 ring-[#0077FF]/25'
                          : 'bg-[#F7F8FA] hover:bg-[#F0F2F5] border-[#E1E3E6]'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={`mt-0.5 w-4.5 h-4.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'border-[#0077FF] bg-[#0077FF]'
                              : 'border-[#AEB7C2] bg-white'
                          }`}
                        >
                          {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              {renderCategoryIcon(opt.category, isSelected)}
                              <span className="text-xs font-bold text-[#19191A] truncate">
                                {opt.title}
                              </span>
                              {isSelected && (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#0077FF] text-white text-[10px] font-bold flex items-center gap-0.5">
                                  <Check className="w-3 h-3" />
                                  Выбрано
                                </span>
                              )}
                            </div>
                            {opt.isUserAdded && (
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  removeCustomNetworkOption(opt.id);
                                  setCatalogVersion(v => v + 1);
                                  if (selectedId === opt.id) {
                                    setSelectedId('server_main');
                                  }
                                }}
                                title="Удалить из списка"
                                className="p-1 rounded-lg text-[#818C99] hover:text-[#D92D20] hover:bg-[#FFF5F5] cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-[#626D7A] mt-0.5 leading-snug">
                            {opt.subtitle}
                          </div>
                          {!opt.isCustom && (
                            <div className="text-[11px] font-mono text-[#4C75A3] mt-1 truncate">
                              {opt.addressLabel}
                            </div>
                          )}

                          {opt.isCustom && isSelected && (
                            <div
                              className="mt-2.5"
                              onClick={e => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                value={customVal}
                                onChange={e =>
                                  setCustomValues(prev => ({
                                    ...prev,
                                    [opt.id]: e.target.value,
                                  }))
                                }
                                placeholder={opt.customPlaceholder || 'Введите адрес...'}
                                className="v7-input font-mono text-xs w-full bg-white"
                                autoFocus
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {feedback && (
            <div
              className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                feedback.ok
                  ? 'bg-[#E8F9E8] border-[#C8E6C9] text-[#2E7D32]'
                  : 'bg-[#FFF5F5] border-[#FFD6D6] text-[#D92D20]'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{feedback.text}</span>
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#E1E3E6] bg-[#F7F8FA] rounded-b-2xl flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy || testing}
              onClick={handleTestCurrent}
              className="px-3 py-2 rounded-xl bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#19191A] text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {testing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0077FF]" />
              ) : (
                <Wifi className="w-3.5 h-3.5 text-[#0077FF]" />
              )}
              <span>Проверить</span>
            </button>
            <button
              type="button"
              disabled={busy || testing}
              onClick={handleResetDefault}
              className="px-3 py-2 rounded-xl bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#626D7A] hover:text-[#19191A] text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              title="Вернуть Основной сервер Mender"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>По умолчанию</span>
            </button>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#19191A] text-xs font-semibold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleApply}
              className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Radio className="w-3.5 h-3.5" />
              )}
              <span>Применить</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

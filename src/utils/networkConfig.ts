import { getActiveApiOrigin, normalizeApiOrigin, setActiveApiOrigin } from './api';
import { REMOTE_MENDER_ORIGIN, getMenderDesktop, isElectronApp } from './electron';
import { setPreferServerFailover } from './serverFailover';

export type NetworkCategory = 'server' | 'proxy' | 'dns';

export interface NetworkOption {
  id: string;
  category: NetworkCategory;
  title: string;
  subtitle: string;
  addressLabel: string;
  defaultValue: string;
  isCustom?: boolean;
  isUserAdded?: boolean;
  customPlaceholder?: string;
}

export interface NetworkSelectionState {
  selectedId: string;
  customValues: Record<string, string>;
  updatedAt: number;
}

export interface NetworkApplyResult {
  ok: boolean;
  selectedOption: NetworkOption;
  resolvedAddress: string;
  message: string;
  latencyMs?: number;
}

const NETWORK_SELECTION_STORAGE_KEY = 'mender_network_selection_v1';
const CUSTOM_NETWORK_OPTIONS_KEY = 'mender_custom_network_options_v1';

interface StoredCustomNetworkItem {
  id: string;
  category: NetworkCategory;
  title: string;
  address: string;
  createdAt: number;
}

const KNOWN_DNS_IP_TO_DOH: Record<string, string> = {
  '1.1.1.1': 'https://cloudflare-dns.com/dns-query',
  '1.0.0.1': 'https://cloudflare-dns.com/dns-query',
  '8.8.8.8': 'https://dns.google/dns-query',
  '8.8.4.4': 'https://dns.google/dns-query',
  '9.9.9.9': 'https://dns.quad9.net/dns-query',
  '94.140.14.14': 'https://dns.adguard-dns.com/dns-query',
};

export function normalizeServerAddressInput(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || /\s/.test(trimmed)) return null;

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  if (hasScheme) {
    return normalizeApiOrigin(trimmed);
  }

  const hostOnly = trimmed.split('/')[0];
  const looksLocal =
    /^localhost(:\d+)?$/i.test(hostOnly) ||
    /^127\.0\.0\.1(:\d+)?$/.test(hostOnly) ||
    /^10\.\d+\.\d+\.\d+(:\d+)?$/.test(hostOnly) ||
    /^192\.168\.\d+\.\d+(:\d+)?$/.test(hostOnly) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+(:\d+)?$/.test(hostOnly);
  const looksLikeDomainOrIp =
    looksLocal ||
    /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(hostOnly) ||
    /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/i.test(hostOnly);

  if (!looksLikeDomainOrIp) return null;
  return normalizeApiOrigin(`${looksLocal ? 'http' : 'https'}://${trimmed}`);
}

function readStoredCustomNetworkItems(): StoredCustomNetworkItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CUSTOM_NETWORK_OPTIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredCustomNetworkItem =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        (item.category === 'server' || item.category === 'proxy' || item.category === 'dns') &&
        typeof item.title === 'string' &&
        typeof item.address === 'string' &&
        item.address.trim().length > 0
    );
  } catch {
    return [];
  }
}

function writeStoredCustomNetworkItems(items: StoredCustomNetworkItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CUSTOM_NETWORK_OPTIONS_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('mender:network-catalog-changed'));
  } catch {
    // ignore storage errors
  }
}

export function addCustomNetworkOption(params: {
  category: NetworkCategory;
  title?: string;
  address: string;
}): { ok: true; option: NetworkOption } | { ok: false; error: string } {
  const { category, title, address } = params;
  let normalized: string | null = null;
  if (category === 'server') {
    normalized = normalizeServerAddressInput(address);
    if (!normalized) {
      return {
        ok: false,
        error: 'Укажите корректный адрес сервера (например, https://my-server.ru или 192.168.1.10:3000).',
      };
    }
  } else if (category === 'proxy') {
    normalized = normalizeProxyAddress(address);
    if (!normalized) {
      return {
        ok: false,
        error: 'Укажите корректный прокси (socks5://127.0.0.1:1080 или http://127.0.0.1:8080).',
      };
    }
  } else {
    normalized = normalizeDnsAddress(address);
    if (!normalized) {
      return {
        ok: false,
        error: 'Укажите корректный DoH URL (https://...) или IP DNS (1.1.1.1, 8.8.8.8).',
      };
    }
  }

  const defaultTitle =
    category === 'server'
      ? `Мой сервер (${normalized.replace(/^https?:\/\//i, '')})`
      : category === 'proxy'
      ? `Мой прокси (${normalized.replace(/^[a-z0-9]+:\/\//i, '')})`
      : `Мой DNS (${normalized.replace(/^https?:\/\//i, '').split('/')[0]})`;

  const cleanTitle = (title || '').trim().slice(0, 60) || defaultTitle;
  const id = `user_${category}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const existing = readStoredCustomNetworkItems();
  const duplicate = existing.find(
    item => item.category === category && item.address.toLowerCase() === normalized!.toLowerCase()
  );
  if (duplicate) {
    return {
      ok: true,
      option: {
        id: duplicate.id,
        category: duplicate.category,
        title: duplicate.title,
        subtitle:
          duplicate.category === 'server'
            ? 'Добавленный пользователем сервер Mender'
            : duplicate.category === 'proxy'
            ? 'Добавленный пользователем прокси-сервер'
            : 'Добавленный пользователем DNS-сервер',
        addressLabel: duplicate.address,
        defaultValue: duplicate.address,
        isUserAdded: true,
      },
    };
  }

  const nextItem: StoredCustomNetworkItem = {
    id,
    category,
    title: cleanTitle,
    address: normalized,
    createdAt: Date.now(),
  };
  writeStoredCustomNetworkItems([...existing, nextItem]);

  return {
    ok: true,
    option: {
      id: nextItem.id,
      category: nextItem.category,
      title: nextItem.title,
      subtitle:
        nextItem.category === 'server'
          ? 'Добавленный пользователем сервер Mender'
          : nextItem.category === 'proxy'
          ? 'Добавленный пользователем прокси-сервер'
          : 'Добавленный пользователем DNS-сервер',
      addressLabel: nextItem.address,
      defaultValue: nextItem.address,
      isUserAdded: true,
    },
  };
}

export function removeCustomNetworkOption(id: string): void {
  const existing = readStoredCustomNetworkItems();
  const next = existing.filter(item => item.id !== id);
  if (next.length !== existing.length) {
    writeStoredCustomNetworkItems(next);
  }
  const saved = getSavedNetworkSelection();
  if (saved.selectedId === id) {
    saveNetworkSelectionState({
      ...saved,
      selectedId: 'server_main',
      updatedAt: Date.now(),
    });
  }
}

export function getNetworkOptionsCatalog(): NetworkOption[] {
  const currentBrowserOrigin =
    typeof window !== 'undefined' &&
    !isElectronApp() &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:')
      ? window.location.origin
      : '';

  const userItems = readStoredCustomNetworkItems().map<NetworkOption>(item => ({
    id: item.id,
    category: item.category,
    title: item.title,
    subtitle:
      item.category === 'server'
        ? 'Добавленный пользователем сервер Mender'
        : item.category === 'proxy'
        ? 'Добавленный пользователем прокси-сервер'
        : 'Добавленный пользователем DNS-сервер',
    addressLabel: item.address,
    defaultValue: item.address,
    isUserAdded: true,
  }));

  const serverOptions: NetworkOption[] = [
    {
      id: 'server_main',
      category: 'server',
      title: 'Основной сервер Mender',
      subtitle: 'Стандартный облачный сервер синхронизации Web + Desktop',
      addressLabel: REMOTE_MENDER_ORIGIN,
      defaultValue: REMOTE_MENDER_ORIGIN,
    },
    ...(currentBrowserOrigin && currentBrowserOrigin !== REMOTE_MENDER_ORIGIN
      ? [
          {
            id: 'server_current',
            category: 'server' as const,
            title: 'Текущий сервер страницы',
            subtitle: 'Использовать адрес текущего открытого домена',
            addressLabel: currentBrowserOrigin,
            defaultValue: currentBrowserOrigin,
          },
        ]
      : []),
    {
      id: 'server_local',
      category: 'server',
      title: 'Локальный сервер Mender',
      subtitle: 'Собственный локальный узел на порту 3000',
      addressLabel: 'http://localhost:3000',
      defaultValue: 'http://localhost:3000',
    },
    ...userItems.filter(i => i.category === 'server'),
    {
      id: 'server_custom',
      category: 'server',
      title: 'Другой сервер Mender',
      subtitle: 'Указать собственный адрес API-сервера (https://...)',
      addressLabel: 'Пользовательский сервер',
      defaultValue: '',
      isCustom: true,
      customPlaceholder: 'https://my-mender-server.example.com',
    },
  ];

  const proxyOptions: NetworkOption[] = [
    {
      id: 'proxy_mender_relay',
      category: 'proxy',
      title: 'Mender Relay Proxy',
      subtitle: 'Запасной шлюз /api/relay при сбоях или медленной работе прямой БД',
      addressLabel: `${REMOTE_MENDER_ORIGIN}/api/relay`,
      defaultValue: 'mender-relay',
    },
    {
      id: 'proxy_socks5_local',
      category: 'proxy',
      title: 'Локальный SOCKS5 прокси',
      subtitle: 'Туннель SOCKS5 (Clash / Xray / SSH / VPN) на порту 1080',
      addressLabel: 'socks5://127.0.0.1:1080',
      defaultValue: 'socks5://127.0.0.1:1080',
    },
    {
      id: 'proxy_http_local',
      category: 'proxy',
      title: 'Локальный HTTP / HTTPS прокси',
      subtitle: 'Системный или локальный HTTP-прокси на порту 8080',
      addressLabel: 'http://127.0.0.1:8080',
      defaultValue: 'http://127.0.0.1:8080',
    },
    ...userItems.filter(i => i.category === 'proxy'),
    {
      id: 'proxy_custom',
      category: 'proxy',
      title: 'Свой прокси-сервер',
      subtitle: 'HTTP, HTTPS или SOCKS5 адрес прокси',
      addressLabel: 'Пользовательский прокси',
      defaultValue: '',
      isCustom: true,
      customPlaceholder: 'socks5://127.0.0.1:1080 или http://proxy:8080',
    },
  ];

  const dnsOptions: NetworkOption[] = [
    {
      id: 'dns_system',
      category: 'dns',
      title: 'Системный DNS (по умолчанию)',
      subtitle: 'Стандартный DNS операционной системы и роутера',
      addressLabel: 'Автоматический DNS устройства',
      defaultValue: 'system',
    },
    {
      id: 'dns_cloudflare',
      category: 'dns',
      title: 'Cloudflare DNS (1.1.1.1)',
      subtitle: 'Быстрый защищённый DNS-over-HTTPS от Cloudflare',
      addressLabel: '1.1.1.1 · cloudflare-dns.com',
      defaultValue: 'https://cloudflare-dns.com/dns-query',
    },
    {
      id: 'dns_google',
      category: 'dns',
      title: 'Google Public DNS (8.8.8.8)',
      subtitle: 'Глобальный DNS-over-HTTPS от Google',
      addressLabel: '8.8.8.8 · dns.google',
      defaultValue: 'https://dns.google/dns-query',
    },
    {
      id: 'dns_quad9',
      category: 'dns',
      title: 'Quad9 Secure DNS (9.9.9.9)',
      subtitle: 'Защищённый DNS с фильтрацией вредоносных доменов',
      addressLabel: '9.9.9.9 · dns.quad9.net',
      defaultValue: 'https://dns.quad9.net/dns-query',
    },
    {
      id: 'dns_adguard',
      category: 'dns',
      title: 'AdGuard DNS (94.140.14.14)',
      subtitle: 'DNS-over-HTTPS с защитой от трекеров и рекламы',
      addressLabel: '94.140.14.14 · dns.adguard-dns.com',
      defaultValue: 'https://dns.adguard-dns.com/dns-query',
    },
    ...userItems.filter(i => i.category === 'dns'),
    {
      id: 'dns_custom',
      category: 'dns',
      title: 'Свой DNS-сервер',
      subtitle: 'Указать DoH URL (https://...) или публичный IP DNS',
      addressLabel: 'Пользовательский DNS',
      defaultValue: '',
      isCustom: true,
      customPlaceholder: 'https://dns.example.com/dns-query или 1.1.1.1',
    },
  ];

  return [...serverOptions, ...proxyOptions, ...dnsOptions];
}

export function normalizeProxyAddress(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === 'mender-relay') return 'mender-relay';

  const withScheme = /^[a-z0-9+.-]+:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (
      parsed.protocol !== 'http:' &&
      parsed.protocol !== 'https:' &&
      parsed.protocol !== 'socks4:' &&
      parsed.protocol !== 'socks5:'
    ) {
      return null;
    }
    if (!parsed.hostname) return null;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function normalizeDnsAddress(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === 'system') return 'system';
  if (KNOWN_DNS_IP_TO_DOH[trimmed]) {
    return KNOWN_DNS_IP_TO_DOH[trimmed];
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
    const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '/dns-query';
    return `${parsed.origin}${pathPart}`;
  } catch {
    return null;
  }
}

export function getSavedNetworkSelection(): NetworkSelectionState {
  const activeOrigin = getActiveApiOrigin();
  const fallbackSelectedId =
    activeOrigin === 'http://localhost:3000'
      ? 'server_local'
      : activeOrigin !== REMOTE_MENDER_ORIGIN
      ? typeof window !== 'undefined' &&
        !isElectronApp() &&
        activeOrigin === window.location.origin
        ? 'server_current'
        : 'server_custom'
      : 'server_main';

  const defaultState: NetworkSelectionState = {
    selectedId: fallbackSelectedId,
    customValues:
      fallbackSelectedId === 'server_custom' ? { server_custom: activeOrigin } : {},
    updatedAt: 0,
  };

  if (typeof window === 'undefined') return defaultState;
  try {
    const raw = localStorage.getItem(NETWORK_SELECTION_STORAGE_KEY);
    if (!raw) return defaultState;
    const parsed = JSON.parse(raw) as Partial<NetworkSelectionState>;
    const catalog = getNetworkOptionsCatalog();
    const valid = catalog.some((item) => item.id === parsed?.selectedId);
    if (!valid || !parsed.selectedId) return defaultState;
    return {
      selectedId: parsed.selectedId,
      customValues:
        parsed.customValues && typeof parsed.customValues === 'object'
          ? parsed.customValues
          : {},
      updatedAt: Number(parsed.updatedAt || 0),
    };
  } catch {
    return defaultState;
  }
}

export function getNetworkOptionById(id: string): NetworkOption {
  const catalog = getNetworkOptionsCatalog();
  return catalog.find((o) => o.id === id) || catalog[0];
}

export function resolveNetworkOptionAddress(
  option: NetworkOption,
  customValues?: Record<string, string>
): string {
  if (option.isCustom) {
    const val = customValues?.[option.id] || '';
    return val.trim() || option.addressLabel;
  }
  return option.defaultValue === 'system' || option.defaultValue === 'mender-relay'
    ? option.addressLabel
    : option.defaultValue;
}

export function getCategoryLabelRu(category: NetworkCategory): string {
  if (category === 'server') return 'Сервер';
  if (category === 'proxy') return 'Прокси';
  return 'DNS';
}

function saveNetworkSelectionState(state: NetworkSelectionState): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(NETWORK_SELECTION_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(
      new CustomEvent('mender:network-selection-changed', { detail: state })
    );
  } catch {
    // ignore storage errors
  }
}

export async function testNetworkOptionConnectivity(
  option: NetworkOption,
  customValue?: string
): Promise<{ ok: boolean; latencyMs?: number; detail: string }> {
  const started = performance.now();

  if (option.category === 'server') {
    const target = option.isCustom ? normalizeServerAddressInput(customValue) : option.defaultValue;
    if (!target) {
      return { ok: false, detail: 'Укажите корректный адрес сервера (например, https://my-server.ru или 192.168.1.10:3000).' };
    }
    try {
      const res = await fetch(`${target}/api/health`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      const latencyMs = Math.round(performance.now() - started);
      if (res.ok) {
        return { ok: true, latencyMs, detail: `Сервер ${target} отвечает (${latencyMs} мс)` };
      }
      return {
        ok: false,
        latencyMs,
        detail: `Сервер ${target} вернул HTTP ${res.status}`,
      };
    } catch {
      return { ok: false, detail: `Не удалось подключиться к серверу ${target}` };
    }
  }

  if (option.category === 'proxy') {
    if (option.id === 'proxy_mender_relay') {
      const base = getActiveApiOrigin();
      try {
        const res = await fetch(`${base}/api/health`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        });
        const latencyMs = Math.round(performance.now() - started);
        return res.ok
          ? { ok: true, latencyMs, detail: `Mender Relay шлюз доступен (${latencyMs} мс)` }
          : { ok: false, latencyMs, detail: `Шлюз вернул HTTP ${res.status}` };
      } catch {
        return { ok: false, detail: 'Шлюз Mender Relay сейчас недоступен.' };
      }
    }

    const proxyUrl = option.isCustom
      ? normalizeProxyAddress(customValue)
      : option.defaultValue;
    if (!proxyUrl) {
      return {
        ok: false,
        detail: 'Укажите корректный адрес прокси (http://, https:// или socks5://host:port).',
      };
    }

    return {
      ok: true,
      detail: isElectronApp()
        ? `Формат прокси ${proxyUrl} корректен и готов к применению в Desktop.`
        : `Адрес прокси ${proxyUrl} сохранён. Нативный туннель применяется в Mender Desktop.`,
    };
  }

  // DNS
  if (option.id === 'dns_system') {
    return { ok: true, detail: 'Используется системный DNS устройства.' };
  }

  const dohUrl = option.isCustom ? normalizeDnsAddress(customValue) : option.defaultValue;
  if (!dohUrl) {
    return {
      ok: false,
      detail: 'Укажите корректный DoH URL (https://...) или известный DNS IP (1.1.1.1, 8.8.8.8).',
    };
  }

  try {
    const res = await fetch(`${dohUrl}?name=mender-sigma.vercel.app&type=A`, {
      headers: { Accept: 'application/dns-json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Math.round(performance.now() - started);
    if (res.ok) {
      return {
        ok: true,
        latencyMs,
        detail: `DNS-сервер ${dohUrl} доступен (${latencyMs} мс)`,
      };
    }
    return {
      ok: false,
      latencyMs,
      detail: `DNS-сервер ответил кодом HTTP ${res.status}`,
    };
  } catch {
    return {
      ok: false,
      detail: `Не удалось проверить DoH DNS ${dohUrl} (возможно, заблокирован браузером или сетью).`,
    };
  }
}

export async function applySingleNetworkSelection(params: {
  selectedId: string;
  customValues?: Record<string, string>;
}): Promise<NetworkApplyResult> {
  const catalog = getNetworkOptionsCatalog();
  const option = catalog.find((o) => o.id === params.selectedId) || catalog[0];
  const prevState = getSavedNetworkSelection();
  const nextCustomValues: Record<string, string> = {
    ...prevState.customValues,
    ...(params.customValues || {}),
  };

  const desktop = getMenderDesktop();

  if (option.category === 'server') {
    const target = option.isCustom
      ? normalizeServerAddressInput(nextCustomValues[option.id])
      : option.defaultValue;
    if (!target) {
      return {
        ok: false,
        selectedOption: option,
        resolvedAddress: '',
        message: 'Укажите корректный адрес сервера (например, https://my-server.ru или 192.168.1.10:3000).',
      };
    }
    if (option.isCustom) nextCustomValues[option.id] = target;

    setPreferServerFailover(false);
    if (desktop?.applyNetworkProfile) {
      await desktop.applyNetworkProfile({ proxyRules: '', dnsServer: '' }).catch(() => {});
    }
    const applied = await setActiveApiOrigin(target === REMOTE_MENDER_ORIGIN ? null : target);
    saveNetworkSelectionState({
      selectedId: option.id,
      customValues: nextCustomValues,
      updatedAt: Date.now(),
    });

    const probe = await testNetworkOptionConnectivity(option, applied);
    return {
      ok: true,
      selectedOption: option,
      resolvedAddress: applied,
      latencyMs: probe.latencyMs,
      message: probe.ok
        ? `Выбран сервер «${option.title}» (${applied}) · ${probe.latencyMs} мс`
        : `Выбран сервер «${option.title}» (${applied}), но сервер сейчас не отвечает.`,
    };
  }

  if (option.category === 'proxy') {
    if (option.id === 'proxy_mender_relay') {
      setPreferServerFailover(true);
      if (desktop?.applyNetworkProfile) {
        await desktop.applyNetworkProfile({ proxyRules: '', dnsServer: '' }).catch(() => {});
      }
      saveNetworkSelectionState({
        selectedId: option.id,
        customValues: nextCustomValues,
        updatedAt: Date.now(),
      });
      return {
        ok: true,
        selectedOption: option,
        resolvedAddress: `${getActiveApiOrigin()}/api/relay`,
        message: 'Включён Mender Relay Proxy — запросы маршрутизируются через серверный шлюз /api/relay.',
      };
    }

    const proxyAddr = option.isCustom
      ? normalizeProxyAddress(nextCustomValues[option.id])
      : option.defaultValue;
    if (!proxyAddr) {
      return {
        ok: false,
        selectedOption: option,
        resolvedAddress: '',
        message: 'Укажите корректный прокси (например, socks5://127.0.0.1:1080 или http://127.0.0.1:8080).',
      };
    }
    if (option.isCustom) nextCustomValues[option.id] = proxyAddr;

    setPreferServerFailover(false);
    let desktopAppliedMsg = '';
    if (desktop?.applyNetworkProfile) {
      const res = await desktop.applyNetworkProfile({
        proxyRules: proxyAddr,
        dnsServer: '',
      });
      if (!res?.ok) {
        return {
          ok: false,
          selectedOption: option,
          resolvedAddress: proxyAddr,
          message: `Не удалось применить прокси в Mender Desktop: ${res?.error || 'ошибка конфигурации'}`,
        };
      }
      desktopAppliedMsg = ' Прокси применён в сетевом стеке Mender Desktop.';
    } else if (proxyAddr.startsWith('http://') || proxyAddr.startsWith('https://')) {
      desktopAppliedMsg =
        ' Адрес сохранён (в веб-версии прокси браузера управляется ОС/расширением, в Mender Desktop применяется напрямую).';
    } else {
      desktopAppliedMsg =
        ' Профиль SOCKS5 сохранён (полный перехват SOCKS5 работает в Mender Desktop).';
    }

    saveNetworkSelectionState({
      selectedId: option.id,
      customValues: nextCustomValues,
      updatedAt: Date.now(),
    });
    return {
      ok: true,
      selectedOption: option,
      resolvedAddress: proxyAddr,
      message: `Выбран прокси «${option.title}» (${proxyAddr}).${desktopAppliedMsg}`,
    };
  }

  // DNS category
  setPreferServerFailover(false);
  if (option.id === 'dns_system') {
    if (desktop?.applyNetworkProfile) {
      await desktop.applyNetworkProfile({ proxyRules: '', dnsServer: '' }).catch(() => {});
    }
    saveNetworkSelectionState({
      selectedId: option.id,
      customValues: nextCustomValues,
      updatedAt: Date.now(),
    });
    return {
      ok: true,
      selectedOption: option,
      resolvedAddress: 'Системный DNS',
      message: 'Выбран системный DNS устройства по умолчанию.',
    };
  }

  const dohUrl = option.isCustom
    ? normalizeDnsAddress(nextCustomValues[option.id])
    : option.defaultValue;
  if (!dohUrl) {
    return {
      ok: false,
      selectedOption: option,
      resolvedAddress: '',
      message: 'Укажите корректный DoH URL (https://...) или IP DNS (1.1.1.1, 8.8.8.8, 9.9.9.9).',
    };
  }
  if (option.isCustom) nextCustomValues[option.id] = dohUrl;

  if (desktop?.applyNetworkProfile) {
    await desktop
      .applyNetworkProfile({ proxyRules: '', dnsServer: dohUrl })
      .catch(() => {});
  }

  saveNetworkSelectionState({
    selectedId: option.id,
    customValues: nextCustomValues,
    updatedAt: Date.now(),
  });

  const probe = await testNetworkOptionConnectivity(option, dohUrl);
  return {
    ok: true,
    selectedOption: option,
    resolvedAddress: dohUrl,
    latencyMs: probe.latencyMs,
    message: desktop?.applyNetworkProfile
      ? `Выбран DNS «${option.title}» (${dohUrl}) и активирован DNS-over-HTTPS в Desktop.`
      : `Выбран DNS «${option.title}» (${dohUrl}).${
          probe.ok && probe.latencyMs ? ` Отклик DoH: ${probe.latencyMs} мс.` : ''
        }`,
  };
}

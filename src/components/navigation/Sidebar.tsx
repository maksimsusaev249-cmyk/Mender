import React, { useState, useEffect, useMemo } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { useCommunities } from '../../context/CommunityContext';
import {
  MessageSquare,
  Newspaper,
  Users,
  PhoneCall,
  Settings,
  LogOut,
  Lock,
  Film,
  Music,
  LayoutGrid,
  Plus,
  UserCheck,
  Moon,
} from 'lucide-react';
import { APP_VERSION_FULL } from '../../version';
import { CreateActionSheet } from './CreateActionSheet';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { Toggle } from '../common/Toggle';
import {
  SidebarButtonConfig,
  SidebarItemId,
  SIDEBAR_ACCENT_STYLES,
  getSidebarShapeClass,
  loadSidebarConfig,
} from '../../utils/sidebarConfig';

interface SidebarNavItem {
  id: SidebarItemId;
  tab: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  groupLabel: string;
  count?: number;
  badge?: string;
}

export const Sidebar: React.FC = () => {
  const { activeTab, setActiveTab, unreadChatsCount } = useChat();
  const { totalClientUnreadCount } = useCommunities();
  const combinedChatsUnread = unreadChatsCount + totalClientUnreadCount;
  const {
    profile,
    privateData,
    themeMode,
    setThemeMode,
    incomingFriendRequests,
    lockSessionWithPin,
    logout,
  } = useAuth();
  const [showCreateSheet, setShowCreateSheet] = useState(false);
  const [createChatModalType, setCreateChatModalType] = useState<
    'direct' | 'group' | 'channel' | null
  >(null);
  const [sidebarConfig, setSidebarConfig] = useState<SidebarButtonConfig>(() =>
    loadSidebarConfig(profile?.uid)
  );

  useEffect(() => {
    setSidebarConfig(loadSidebarConfig(profile?.uid));
  }, [profile?.uid]);

  useEffect(() => {
    const syncConfig = (e: Event) => {
      const custom = e as CustomEvent<SidebarButtonConfig>;
      if (custom.detail) {
        setSidebarConfig(custom.detail);
      } else {
        setSidebarConfig(loadSidebarConfig(profile?.uid));
      }
    };
    const onStorage = () => setSidebarConfig(loadSidebarConfig(profile?.uid));
    window.addEventListener('mender:sidebar-config-updated', syncConfig);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('mender:sidebar-config-updated', syncConfig);
      window.removeEventListener('storage', onStorage);
    };
  }, [profile?.uid]);

  const isDark = themeMode === 'dark' || Boolean(privateData?.darkMode);
  const accentStyle = SIDEBAR_ACCENT_STYLES[sidebarConfig.accent] || SIDEBAR_ACCENT_STYLES.blue;
  const shapeClass = getSidebarShapeClass(sidebarConfig.shape);

  const itemMap = useMemo<Record<SidebarItemId, SidebarNavItem>>(
    () => ({
      chats: {
        id: 'chats',
        tab: 'chats',
        label: 'Чаты',
        icon: MessageSquare,
        groupLabel: 'Общение',
        count: combinedChatsUnread > 0 ? combinedChatsUnread : undefined,
      },
      people: {
        id: 'people',
        tab: 'people',
        label: 'Люди',
        icon: UserCheck,
        groupLabel: 'Общение',
        count: incomingFriendRequests.length > 0 ? incomingFriendRequests.length : undefined,
      },
      calls: {
        id: 'calls',
        tab: 'calls',
        label: 'Звонки',
        icon: PhoneCall,
        groupLabel: 'Общение',
      },
      feed: {
        id: 'feed',
        tab: 'feed',
        label: 'Новости',
        icon: Newspaper,
        groupLabel: 'Медиа и сообщества',
      },
      channels: {
        id: 'channels',
        tab: 'channels',
        label: 'Сообщества',
        icon: Users,
        groupLabel: 'Медиа и сообщества',
      },
      video: {
        id: 'video',
        tab: 'video',
        label: 'Видео',
        icon: Film,
        groupLabel: 'Медиа и сообщества',
      },
      music: {
        id: 'music',
        tab: 'music',
        label: 'Музыка',
        icon: Music,
        groupLabel: 'Медиа и сообщества',
      },
      menu: {
        id: 'menu',
        tab: 'menu',
        label: 'Все разделы',
        icon: LayoutGrid,
        groupLabel: 'Экосистема',
      },
    }),
    [combinedChatsUnread, incomingFriendRequests.length]
  );

  const visibleItems = useMemo(() => {
    const hiddenSet = new Set(sidebarConfig.hiddenIds);
    return sidebarConfig.order
      .filter(id => id === 'chats' || !hiddenSet.has(id))
      .map(id => itemMap[id])
      .filter(Boolean);
  }, [sidebarConfig.order, sidebarConfig.hiddenIds, itemMap]);

  const navGroups = useMemo(() => {
    const groups: { groupLabel: string; items: SidebarNavItem[] }[] = [];
    for (const item of visibleItems) {
      const last = groups[groups.length - 1];
      if (!last || last.groupLabel !== item.groupLabel) {
        groups.push({ groupLabel: item.groupLabel, items: [item] });
      } else {
        last.items.push(item);
      }
    }
    return groups;
  }, [visibleItems]);

  const handleNavClick = (tab: string, section?: string) => {
    setActiveTab(tab as any);
    if (section) {
      window.dispatchEvent(
        new CustomEvent('mender:profile-section', { detail: section })
      );
    }
  };

  return (
    <>
      <aside
        className={`hidden md:flex w-[208px] lg:w-[228px] xl:w-[240px] flex-col justify-between py-3.5 px-3 shrink-0 select-none h-full border-r transition-colors ${
          isDark
            ? 'bg-[#191B1F]/95 text-[#F2F4F8] border-[#262930]'
            : 'bg-white/95 text-[#18191C] border-[#ECEFF4]'
        }`}
      >
        <div className="space-y-3 overflow-y-auto no-scrollbar">
          {/* Grouped Primary Navigation */}
          <nav aria-label="Разделы Mender" className="space-y-3">
            {navGroups.map((group, groupIdx) => (
              <div key={`${group.groupLabel}_${groupIdx}`} className="space-y-0.5">
                {sidebarConfig.showGroupLabels && (
                  <div className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#818C99]">
                    {group.groupLabel}
                  </div>
                )}
                {group.items.map(item => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.tab;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.tab)}
                      className={`w-full min-h-[40px] flex items-center justify-between px-3 py-2 ${shapeClass} text-[13.5px] transition-colors cursor-pointer text-left ${
                        isActive
                          ? `${isDark ? accentStyle.activeDark : accentStyle.activeLight} font-semibold`
                          : isDark
                          ? 'text-[#D6DAE3] hover:bg-[#24272E] hover:text-white font-medium'
                          : 'text-[#2C3138] hover:bg-[#F3F5F8] hover:text-[#18191C] font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon
                          className={`w-[17px] h-[17px] shrink-0 ${
                            isActive ? accentStyle.activeIcon : 'text-[#717B8C]'
                          }`}
                        />
                        <span className="truncate whitespace-nowrap">{item.label}</span>
                      </span>

                      {typeof item.count === 'number' && item.count > 0 && (
                        <span
                          className={`min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-bold leading-[18px] text-center tabular-nums shrink-0 ${
                            accentStyle.badgeBg
                          }`}
                        >
                          {item.count > 99 ? '99+' : item.count}
                        </span>
                      )}

                      {item.badge && !item.count && (
                        <span className="px-1.5 py-0.5 rounded-md bg-[#0077FF]/12 text-[#0077FF] text-[10px] font-bold shrink-0">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Clean Create Action */}
          {sidebarConfig.showCreateButton && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowCreateSheet(true)}
                className={`w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 ${shapeClass} text-[13.5px] font-semibold transition-colors cursor-pointer ${
                  isDark ? accentStyle.createDark : accentStyle.createLight
                }`}
              >
                <Plus className="w-[17px] h-[17px] shrink-0" />
                <span className="whitespace-nowrap">Создать</span>
              </button>
            </div>
          )}
        </div>

        {/* Quiet Bottom Utility Area */}
        <div
          className={`pt-2.5 border-t space-y-1.5 ${
            isDark ? 'border-[#262930]' : 'border-[#ECEFF4]'
          }`}
        >
          {/* Quick Dark Mode Toggle */}
          <div
            onClick={() => setThemeMode(themeMode === 'dark' ? 'light' : 'dark')}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-[12px] cursor-pointer transition-colors ${
              isDark
                ? 'text-[#D6DAE3] hover:bg-[#24272E]'
                : 'text-[#2C3138] hover:bg-[#F3F5F8]'
            }`}
          >
            <span className="flex items-center gap-2 font-medium truncate">
              <Moon className="w-[16px] h-[16px] text-[#717B8C] shrink-0" />
              <span className="truncate">Тёмная тема</span>
            </span>
            <div onClick={e => e.stopPropagation()} className="shrink-0">
              <Toggle
                size="sm"
                checked={themeMode === 'dark'}
                ariaLabel="Тёмная тема"
                onChange={enabled => setThemeMode(enabled ? 'dark' : 'light')}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleNavClick('settings', 'settings')}
            className={`w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13.5px] transition-colors cursor-pointer text-left ${
              activeTab === 'settings'
                ? 'bg-[#EBF3FF] text-[#0077FF] font-semibold'
                : isDark
                ? 'text-[#D6DAE3] hover:bg-[#24272E] font-medium'
                : 'text-[#2C3138] hover:bg-[#F3F5F8] font-medium'
            }`}
          >
            <Settings
              className={`w-[17px] h-[17px] shrink-0 ${
                activeTab === 'settings' ? 'text-[#0077FF]' : 'text-[#717B8C]'
              }`}
            />
            <span className="whitespace-nowrap">Настройки</span>
          </button>

          <div className="flex items-center justify-between px-3 pt-1">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('mender:open-versions'))}
              className="text-[11px] text-[#717B8C] hover:text-[#0077FF] transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              title="История обновлений Mender"
            >
              {APP_VERSION_FULL}
            </button>

            <div className="flex items-center gap-0.5">
              {privateData?.pinHash && (
                <button
                  type="button"
                  onClick={lockSessionWithPin}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center text-[#717B8C] transition-colors cursor-pointer ${
                    isDark ? 'hover:text-white hover:bg-[#24272E]' : 'hover:text-[#18191C] hover:bg-[#F3F5F8]'
                  }`}
                  title="Заблокировать PIN-кодом"
                  aria-label="Заблокировать PIN-кодом"
                >
                  <Lock className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={logout}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#717B8C] hover:text-[#E64646] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                title="Выйти из аккаунта"
                aria-label="Выйти из аккаунта"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <CreateActionSheet
        isOpen={showCreateSheet}
        onClose={() => setShowCreateSheet(false)}
        onOpenCreateChatModal={type => setCreateChatModalType(type)}
      />

      {createChatModalType && (
        <CreateGroupModal
          defaultType={createChatModalType}
          onClose={() => setCreateChatModalType(null)}
        />
      )}
    </>
  );
};

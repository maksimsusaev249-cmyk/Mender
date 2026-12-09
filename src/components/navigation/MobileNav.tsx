import React, { useState } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { MessageSquare, Plus, Newspaper, UserCheck, LayoutGrid } from 'lucide-react';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { CreateActionSheet } from './CreateActionSheet';

export const DEFAULT_NAV_ORDER = ['chats', 'people', 'create', 'feed', 'menu'];

export type NavItemKey = 'chats' | 'people' | 'create' | 'feed' | 'menu';

export const MobileNav: React.FC = () => {
  const { activeTab, setActiveTab, activeChatId, activeChat, chats } = useChat();
  const { themeMode, privateData } = useAuth();
  const [showCreateSheet, setShowCreateSheet] = useState(false);
  const [createChatModalType, setCreateChatModalType] = useState<
    'direct' | 'group' | 'channel' | null
  >(null);

  const isDarkMode = themeMode === 'dark' || Boolean(privateData?.darkMode);

  // Hide bottom bar when an individual chat is open on mobile so message composer gets full screen
  if (activeTab === 'chats' && activeChatId && activeChat) {
    return null;
  }

  const activeChatsCount = chats.filter(c => !c.isArchived).length;

  const isMenuSectionActive =
    activeTab === 'menu' ||
    activeTab === 'video' ||
    activeTab === 'music' ||
    activeTab === 'calls' ||
    activeTab === 'channels' ||
    activeTab === 'settings';

  // Load user customized order, falling back to default
  const rawOrder = Array.isArray(privateData?.navOrder) && privateData.navOrder.length > 0
    ? privateData.navOrder
    : DEFAULT_NAV_ORDER;

  // Sanitize order to ensure all 5 core keys exist exactly once
  const sanitizedOrder: string[] = [];
  rawOrder.forEach(key => {
    if (DEFAULT_NAV_ORDER.includes(key) && !sanitizedOrder.includes(key)) {
      sanitizedOrder.push(key);
    }
  });
  DEFAULT_NAV_ORDER.forEach(key => {
    if (!sanitizedOrder.includes(key)) {
      sanitizedOrder.push(key);
    }
  });

  const buttonShape = privateData?.navButtonShape || 'rounded';
  const plusStyle = privateData?.navPlusStyle || 'circle';

  // Shape class helper for regular tab buttons
  const getButtonShapeClass = (isActive: boolean) => {
    switch (buttonShape) {
      case 'pill':
        return isActive
          ? 'rounded-full bg-[#0077FF]/15 px-2.5 py-1'
          : 'rounded-full hover:bg-black/5 dark:hover:bg-white/5 px-2 py-1';
      case 'squircle':
        return isActive
          ? 'rounded-2xl bg-[#0077FF]/15 p-1.5'
          : 'rounded-2xl hover:bg-black/5 dark:hover:bg-white/5 p-1.5';
      case 'square':
        return isActive
          ? 'rounded-md bg-[#0077FF]/15 p-1'
          : 'rounded-md hover:bg-black/5 dark:hover:bg-white/5 p-1';
      case 'soft':
        return isActive
          ? 'rounded-xl bg-[#0077FF]/15 border border-[#0077FF]/30 p-1 shadow-xs'
          : 'rounded-xl border border-transparent hover:bg-black/5 dark:hover:bg-white/5 p-1';
      case 'rounded':
      default:
        return isActive
          ? 'rounded-xl bg-[#0077FF]/10 p-1'
          : 'rounded-xl hover:bg-black/5 dark:hover:bg-white/5 p-1';
    }
  };

  // Plus button shape and style helper
  const renderPlusButton = () => {
    let containerClass = 'flex items-center justify-center transition-transform active:scale-90';
    let iconClass = 'w-4.5 h-4.5 stroke-[2.25]';

    switch (plusStyle) {
      case 'squircle':
        containerClass += isDarkMode
          ? ' w-9 h-9 rounded-2xl bg-[#0077FF]/25 text-[#4DA3FF] shadow-sm'
          : ' w-9 h-9 rounded-2xl bg-[#EBF3FF] text-[#0077FF] shadow-xs';
        break;
      case 'pill':
        containerClass += isDarkMode
          ? ' w-12 h-8 rounded-full bg-[#0077FF]/25 text-[#4DA3FF] shadow-sm'
          : ' w-12 h-8 rounded-full bg-[#EBF3FF] text-[#0077FF] shadow-xs';
        break;
      case 'gradient':
        containerClass +=
          ' w-9 h-9 rounded-2xl bg-gradient-to-tr from-[#0077FF] to-[#8B5CF6] text-white shadow-md shadow-blue-500/30';
        break;
      case 'neon':
        containerClass +=
          ' w-9 h-9 rounded-full bg-[#0077FF] text-white ring-2 ring-[#0077FF]/50 shadow-lg shadow-blue-500/40';
        break;
      case 'square':
        containerClass += isDarkMode
          ? ' w-9 h-9 rounded-lg bg-[#0077FF]/25 text-[#4DA3FF] border border-[#0077FF]/40'
          : ' w-9 h-9 rounded-lg bg-[#EBF3FF] text-[#0077FF] border border-[#0077FF]/30';
        break;
      case 'diamond':
        containerClass +=
          ' w-8.5 h-8.5 rotate-45 rounded-lg bg-[#0077FF] text-white shadow-sm';
        iconClass += ' -rotate-45';
        break;
      case 'circle':
      default:
        containerClass += isDarkMode
          ? ' w-9 h-9 rounded-full bg-[#0077FF]/20 text-[#4DA3FF]'
          : ' w-9 h-9 rounded-full bg-[#EBF3FF] text-[#0077FF]';
        break;
    }

    return (
      <button
        key="create"
        type="button"
        onClick={() => setShowCreateSheet(true)}
        aria-label="Создать"
        className="flex flex-col items-center justify-center min-h-[48px] text-[#0077FF] font-semibold cursor-pointer"
      >
        <div className={containerClass}>
          <Plus className={iconClass} />
        </div>
      </button>
    );
  };

  const renderNavItem = (key: string) => {
    switch (key) {
      case 'chats': {
        const isActive = activeTab === 'chats';
        return (
          <button
            key="chats"
            type="button"
            onClick={() => setActiveTab('chats')}
            className={`flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
              isActive
                ? 'text-[#0077FF] font-semibold'
                : isDarkMode
                ? 'text-[#8C95A6] hover:text-white'
                : 'text-[#717B8C] hover:text-[#18191C]'
            }`}
          >
            <div className={`flex flex-col items-center transition-all ${getButtonShapeClass(isActive)}`}>
              <MessageSquare className="w-5 h-5 mb-0.5 shrink-0" />
              <span className="text-[11px] leading-tight whitespace-nowrap tabular-nums">
                Чаты{activeChatsCount > 0 ? ` · ${activeChatsCount}` : ''}
              </span>
            </div>
          </button>
        );
      }
      case 'people': {
        const isActive = activeTab === 'people';
        return (
          <button
            key="people"
            type="button"
            onClick={() => setActiveTab('people')}
            className={`flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
              isActive
                ? 'text-[#0077FF] font-semibold'
                : isDarkMode
                ? 'text-[#8C95A6] hover:text-white'
                : 'text-[#717B8C] hover:text-[#18191C]'
            }`}
          >
            <div className={`flex flex-col items-center transition-all ${getButtonShapeClass(isActive)}`}>
              <UserCheck className="w-5 h-5 mb-0.5 shrink-0" />
              <span className="text-[11px] leading-tight whitespace-nowrap">Люди</span>
            </div>
          </button>
        );
      }
      case 'create':
        return renderPlusButton();
      case 'feed': {
        const isActive = activeTab === 'feed';
        return (
          <button
            key="feed"
            type="button"
            onClick={() => setActiveTab('feed')}
            className={`flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
              isActive
                ? 'text-[#0077FF] font-semibold'
                : isDarkMode
                ? 'text-[#8C95A6] hover:text-white'
                : 'text-[#717B8C] hover:text-[#18191C]'
            }`}
          >
            <div className={`flex flex-col items-center transition-all ${getButtonShapeClass(isActive)}`}>
              <Newspaper className="w-5 h-5 mb-0.5 shrink-0" />
              <span className="text-[11px] leading-tight whitespace-nowrap">Новости</span>
            </div>
          </button>
        );
      }
      case 'menu': {
        const isActive = isMenuSectionActive;
        return (
          <button
            key="menu"
            type="button"
            onClick={() => setActiveTab('menu')}
            className={`relative flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
              isActive
                ? 'text-[#0077FF] font-semibold'
                : isDarkMode
                ? 'text-[#8C95A6] hover:text-white'
                : 'text-[#717B8C] hover:text-[#18191C]'
            }`}
          >
            <div className={`flex flex-col items-center transition-all ${getButtonShapeClass(isActive)}`}>
              <div className="relative">
                <LayoutGrid className="w-5 h-5 mb-0.5 shrink-0" />
                <span className="absolute -top-1 -right-3 px-1 rounded-full bg-[#0077FF] text-[#FFFFFF] text-[8px] font-bold leading-[12px]">
                  8.0
                </span>
              </div>
              <span className="text-[11px] leading-tight whitespace-nowrap">Меню</span>
            </div>
          </button>
        );
      }
      default:
        return null;
    }
  };

  return (
    <>
      <nav
        aria-label="Основная нижняя панель навигации"
        className={`md:hidden fixed bottom-0 left-0 right-0 min-h-[56px] pb-safe border-t grid grid-cols-5 items-center px-1 z-40 select-none transition-colors ${
          isDarkMode
            ? 'bg-[#191B1F]/90 backdrop-blur-lg border-[#262930] text-[#F2F4F8]'
            : 'bg-white/90 backdrop-blur-lg border-[#ECEFF4] text-[#18191C]'
        }`}
      >
        {sanitizedOrder.map(key => renderNavItem(key))}
      </nav>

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

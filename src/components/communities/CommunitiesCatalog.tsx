import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Users,
  CheckCircle2,
  Globe,
  Lock,
  Check,
  Clock,
  ArrowRight,
  Flame,
  Sparkles,
  Compass,
  RotateCcw,
} from 'lucide-react';
import { useCommunities } from '../../context/CommunityContext';
import { useAuth } from '../../context/AuthContext';
import { Community } from '../../types';
import { OFFICIAL_MENDER_COMMUNITY_ID } from '../../version';
import { CategoryIcon } from './CategoryIcon';

interface CommunitiesCatalogProps {
  onOpenWizard: () => void;
  onSelectCommunity: (communityId: string) => void;
  onOpenOfficial?: () => void;
}

type CatalogTab = 'popular' | 'new' | 'recommended' | 'mine';

function toEpochMs(ts: any): number {
  if (!ts) return 0;
  if (typeof ts?.toMillis === 'function') return ts.toMillis();
  if (typeof ts?.seconds === 'number') return ts.seconds * 1000;
  return 0;
}

export const CommunitiesCatalog: React.FC<CommunitiesCatalogProps> = ({
  onOpenWizard,
  onSelectCommunity,
  onOpenOfficial,
}) => {
  const { firebaseUser, isSubscribed } = useAuth();
  const {
    categories,
    communities,
    officialCommunity,
    myRolesByCommunity,
    myPendingRequestsByCommunity,
    loadingCatalog,
    joinCommunity,
    requestJoinCommunity,
  } = useCommunities();

  const [tab, setTab] = useState<CatalogTab>('popular');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'public' | 'private'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const uid = firebaseUser?.uid || '';

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    let list = communities.filter((c) => {
      if (selectedCategoryId !== 'all' && c.categoryId !== selectedCategoryId) return false;
      if (visibilityFilter !== 'all' && c.visibility !== visibilityFilter) return false;
      if (tab === 'mine') {
        const isMemberOrOwner = Boolean(myRolesByCommunity[c.communityId]) || c.ownerId === uid;
        if (!isMemberOrOwner) return false;
      }
      if (q) {
        const hay = `${c.name} @${c.handle} ${c.description} ${c.categoryName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (tab === 'popular') {
      list = [...list].sort((a, b) => (b.membersCount || 0) - (a.membersCount || 0));
    } else if (tab === 'new') {
      list = [...list].sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
    } else if (tab === 'recommended') {
      list = [...list].sort((a, b) => {
        const scoreA = (a.isVerified ? 50 : 0) + (a.postsCount || 0) * 3 + (a.membersCount || 0);
        const scoreB = (b.isVerified ? 50 : 0) + (b.postsCount || 0) * 3 + (b.membersCount || 0);
        return scoreB - scoreA;
      });
    } else {
      list = [...list].sort((a, b) => toEpochMs(b.updatedAt) - toEpochMs(a.updatedAt));
    }

    return list;
  }, [communities, selectedCategoryId, visibilityFilter, tab, searchQuery, myRolesByCommunity, uid]);

  const hasActiveFilters =
    selectedCategoryId !== 'all' || visibilityFilter !== 'all' || searchQuery.trim().length > 0;

  const hasOfficialInFiltered = filtered.some(
    (c) => c.communityId === OFFICIAL_MENDER_COMMUNITY_ID || c.handle === 'mender_official'
  );
  const showOfficialShortcut =
    Boolean(onOpenOfficial) &&
    !hasOfficialInFiltered &&
    !hasActiveFilters &&
    tab !== 'mine';
  const officialCount =
    officialCommunity?.membersCount ?? (isSubscribed(OFFICIAL_MENDER_COMMUNITY_ID) ? 1 : 0);

  const handleJoinAction = async (community: Community) => {
    setActionError(null);
    setBusyId(community.communityId);
    try {
      if (community.visibility === 'private') {
        await requestJoinCommunity(community.communityId);
      } else {
        await joinCommunity(community.communityId);
      }
    } catch (err: any) {
      setActionError(err?.message || 'Не удалось выполнить действие');
    } finally {
      setBusyId(null);
    }
  };

  const resetFilters = () => {
    setSelectedCategoryId('all');
    setVisibilityFilter('all');
    setSearchQuery('');
  };

  const handleHorizontalWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
    }
  };

  return (
    <div className="space-y-3 min-w-0 w-full">
      {/* Compact Header & Controls */}
      <div className="bg-white border border-[#ECEFF4] rounded-2xl p-3.5 space-y-2.5 min-w-0 w-full">
        {/* Title + Single-Line Create CTA */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <h1 className="text-base font-bold text-[#18191C] truncate">Сообщества</h1>
            <p className="text-[11px] text-[#717B8C] truncate">
              Каталог тематических пространств Mender
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenWizard}
            className="px-3 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Создать</span>
          </button>
        </div>

        {/* Search + Visibility Filter in One Compact Row */}
        <div className="flex items-center gap-2 min-w-0 w-full">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#717B8C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск или @адрес…"
              className="v7-input v7-input-search py-2 text-xs"
            />
          </div>

          <select
            value={visibilityFilter}
            onChange={(e) => setVisibilityFilter(e.target.value as 'all' | 'public' | 'private')}
            className="v7-input py-2 px-2.5 !w-[116px] sm:!w-[148px] text-xs shrink-0"
            aria-label="Фильтр видимости"
          >
            <option value="all">Все типы</option>
            <option value="public">Открытые</option>
            <option value="private">Закрытые</option>
          </select>
        </div>

        {/* Single-Row Sort Tabs */}
        <div
          onWheel={handleHorizontalWheel}
          className="flex items-center gap-1 w-full min-w-0 overflow-x-auto touch-pan-x overscroll-x-contain p-1 pb-1.5 bg-[#F3F5F8] rounded-xl"
        >
          {[
            { id: 'popular', label: 'Популярные', icon: Flame },
            { id: 'new', label: 'Новые', icon: Sparkles },
            { id: 'recommended', label: 'Подборка', icon: Compass },
            { id: 'mine', label: 'Мои', icon: Users },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as CatalogTab)}
                className={`flex-1 min-w-fit py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#0077FF] shadow-xs'
                    : 'text-[#717B8C] hover:text-[#18191C]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Categories Horizontal Strip */}
        <div
          onWheel={handleHorizontalWheel}
          className="flex items-center gap-1.5 w-full min-w-0 overflow-x-auto touch-pan-x overscroll-x-contain pt-0.5 pb-1.5"
        >
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
              selectedCategoryId === 'all'
                ? 'bg-[#0077FF] text-white'
                : 'bg-[#F3F5F8] text-[#18191C] hover:bg-[#E9EDF3]'
            }`}
          >
            Все
          </button>
          {categories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F3F5F8] text-[#18191C] hover:bg-[#E9EDF3]'
                }`}
              >
                <CategoryIcon name={cat.icon} className="w-3.5 h-3.5 shrink-0" />
                <span>{cat.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {actionError && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {actionError}
        </div>
      )}

      {/* Official Mender Community Card (when viewing default feed) */}
      {showOfficialShortcut && (
        <button
          type="button"
          onClick={onOpenOfficial}
          className="w-full text-left bg-white border border-[#0077FF]/30 hover:border-[#0077FF] rounded-2xl p-3.5 flex items-center justify-between gap-3 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#0077FF] text-white font-black text-lg flex items-center justify-center shrink-0">
              M
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold text-[#18191C] truncate">Mender</span>
                <CheckCircle2 className="w-4 h-4 text-[#0077FF] shrink-0" />
                <span className="px-2 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold shrink-0">
                  Официальное
                </span>
              </div>
              <div className="text-[11px] text-[#717B8C] truncate">
                @mender_official · Новости, релизы и обновления{officialCount > 0 ? ` · ${officialCount} уч.` : ''}
              </div>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#0077FF] shrink-0" />
        </button>
      )}

      {/* Community Cards */}
      {loadingCatalog && filtered.length === 0 ? (
        <div className="bg-white border border-[#ECEFF4] rounded-2xl p-5 text-center text-xs text-[#717B8C]">
          Загрузка каталога сообществ…
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#ECEFF4] rounded-2xl p-5 text-center space-y-3">
          <p className="text-sm font-semibold text-[#18191C]">
            {tab === 'mine'
              ? 'Вы пока не состоите в сообществах'
              : hasActiveFilters
              ? 'В этой выборке пока пусто'
              : 'Пользовательских сообществ пока нет'}
          </p>
          <p className="text-xs text-[#717B8C]">
            {hasActiveFilters
              ? 'Попробуйте сбросить фильтры или создайте новое сообщество в этой категории.'
              : 'Создайте собственное сообщество с папками, правилами и командой модераторов.'}
          </p>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#18191C] text-xs font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Сбросить фильтры</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenWizard}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Создать сообщество</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5">
          {filtered.map((community) => {
            const role = myRolesByCommunity[community.communityId];
            const isMember = Boolean(role) || community.ownerId === uid;
            const isPending = Boolean(myPendingRequestsByCommunity[community.communityId]);

            return (
              <div
                key={community.communityId}
                className="bg-white border border-[#ECEFF4] rounded-2xl p-3.5 flex flex-col gap-2.5 transition-colors hover:border-[#0077FF]/35"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => onSelectCommunity(community.communityId)}
                    className="flex items-center gap-3 text-left min-w-0 cursor-pointer group"
                  >
                    <div className="w-11 h-11 rounded-2xl bg-[#0077FF] text-white font-bold text-base flex items-center justify-center shrink-0 overflow-hidden">
                      {community.avatarUrl ? (
                        <img
                          src={community.avatarUrl}
                          alt={community.name}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        community.name.slice(0, 1).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-sm font-bold text-[#18191C] group-hover:text-[#0077FF] truncate">
                          {community.name}
                        </h3>
                        {community.isVerified && (
                          <CheckCircle2
                            className="w-4 h-4 text-[#0077FF] shrink-0"
                            aria-label="Официальное сообщество"
                          />
                        )}
                      </div>
                      <div className="text-[11px] text-[#717B8C] flex items-center gap-1.5 flex-wrap">
                        <span>@{community.handle}</span>
                        <span>·</span>
                        <span>{community.categoryName}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          {community.visibility === 'public' ? (
                            <Globe className="w-3 h-3" />
                          ) : (
                            <Lock className="w-3 h-3" />
                          )}
                          {community.membersCount} уч.
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isMember ? (
                      <button
                        type="button"
                        onClick={() => onSelectCommunity(community.communityId)}
                        className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-xs font-semibold text-[#18191C] flex items-center gap-1 cursor-pointer min-h-[34px]"
                      >
                        <Check className="w-3.5 h-3.5 text-[#0077FF]" />
                        <span>Открыть</span>
                      </button>
                    ) : isPending ? (
                      <span className="px-2.5 py-1.5 rounded-xl bg-[#F3F5F8] text-xs font-medium text-[#717B8C] flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Заявка</span>
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busyId === community.communityId}
                          onClick={() => handleJoinAction(community)}
                          className="px-3 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer min-h-[34px]"
                        >
                          {community.visibility === 'private' ? 'Заявка' : 'Вступить'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectCommunity(community.communityId)}
                          className="w-8 h-8 rounded-xl bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#18191C] flex items-center justify-center cursor-pointer"
                          aria-label="Открыть страницу сообщества"
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {community.description && (
                  <p className="text-xs text-[#18191C]/85 leading-relaxed line-clamp-2">
                    {community.description}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

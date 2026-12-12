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
  SlidersHorizontal,
  X,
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

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'public' | 'private'>('all');
  const [showFiltersModal, setShowFiltersModal] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const uid = firebaseUser?.uid || '';

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return communities
      .filter((c) => {
        if (selectedCategoryId !== 'all' && c.categoryId !== selectedCategoryId) return false;
        if (visibilityFilter !== 'all' && c.visibility !== visibilityFilter) return false;
        if (q) {
          const hay = `${c.name} @${c.handle} ${c.description} ${c.categoryName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.membersCount || 0) - (a.membersCount || 0));
  }, [communities, selectedCategoryId, visibilityFilter, searchQuery]);

  const hasActiveFilters =
    selectedCategoryId !== 'all' || visibilityFilter !== 'all' || searchQuery.trim().length > 0;

  const hasOfficialInFiltered = filtered.some(
    (c) => c.communityId === OFFICIAL_MENDER_COMMUNITY_ID || c.handle === 'mender_official'
  );
  const showOfficialShortcut =
    Boolean(onOpenOfficial) && !hasOfficialInFiltered && !hasActiveFilters;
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

  const activeCategoryName =
    selectedCategoryId === 'all'
      ? 'Все категории'
      : categories.find(c => c.id === selectedCategoryId)?.name || 'Категория';

  const activeVisibilityName =
    visibilityFilter === 'all'
      ? 'Все типы'
      : visibilityFilter === 'public'
      ? 'Открытые'
      : 'Закрытые';

  return (
    <div className="space-y-4 min-w-0 w-full max-w-4xl mx-auto pb-8 select-none">
      {/* Clean Uncluttered Header & Search Bar */}
      <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-xs min-w-0 w-full">
        <div className="flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-[#19191A] tracking-tight truncate">Сообщества</h1>
            <p className="text-xs text-[#818C99] truncate">
              Поиск пространств, каналов и тематических клубов
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenWizard}
            className="px-4 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-2 cursor-pointer shadow-xs shrink-0 transition-colors"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Создать</span>
          </button>
        </div>

        {/* Search Bar + Filter Trigger Button */}
        <div className="flex items-center gap-2.5 min-w-0 w-full">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#818C99] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по названию, @адресу или описанию…"
              className="v7-input v7-input-search py-3 pl-10 pr-9 text-xs rounded-xl"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-[#818C99] hover:text-[#19191A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowFiltersModal(true)}
            className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
              hasActiveFilters
                ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                : 'bg-[#F0F2F5] hover:bg-[#E4E6EB] border-[#E1E3E6] text-[#19191A]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4 shrink-0" />
            <span>Фильтры</span>
            {hasActiveFilters && (
              <span className="w-2 h-2 rounded-full bg-[#0077FF]" />
            )}
          </button>
        </div>

        {/* Active Filters Pill Bar (if any active) */}
        {hasActiveFilters && (
          <div className="flex items-center gap-2 pt-1 flex-wrap text-xs">
            <span className="text-[#818C99]">Активные фильтры:</span>
            {selectedCategoryId !== 'all' && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EBF3FF] text-[#0077FF] font-medium">
                {activeCategoryName}
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId('all')}
                  className="hover:opacity-75"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {visibilityFilter !== 'all' && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EBF3FF] text-[#0077FF] font-medium">
                {activeVisibilityName}
                <button
                  type="button"
                  onClick={() => setVisibilityFilter('all')}
                  className="hover:opacity-75"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {searchQuery && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EBF3FF] text-[#0077FF] font-medium">
                «{searchQuery}»
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="hover:opacity-75"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            <button
              type="button"
              onClick={resetFilters}
              className="text-[#818C99] hover:text-[#19191A] underline text-[11px] ml-1 cursor-pointer"
            >
              Сбросить всё
            </button>
          </div>
        )}
      </div>

      {actionError && (
        <div className="p-3.5 rounded-xl bg-[#FFEAEA] border border-[#FFCCCC] text-xs text-[#E64646] font-medium">
          {actionError}
        </div>
      )}

      {/* Official Mender Community Card */}
      {showOfficialShortcut && (
        <button
          type="button"
          onClick={onOpenOfficial}
          className="w-full text-left bg-white border border-[#0077FF]/40 hover:border-[#0077FF] rounded-2xl p-4 flex items-center justify-between gap-3.5 cursor-pointer transition-all shadow-xs group"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[#0077FF] text-white font-black text-xl flex items-center justify-center shrink-0 shadow-xs">
              M
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[#19191A] group-hover:text-[#0077FF] truncate">
                  Mender
                </span>
                <CheckCircle2 className="w-4 h-4 text-[#0077FF] shrink-0" />
                <span className="px-2 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold shrink-0">
                  Официальное
                </span>
              </div>
              <div className="text-xs text-[#818C99] truncate mt-0.5">
                @mender_official · Новости, релизы и обновления{officialCount > 0 ? ` · ${officialCount} уч.` : ''}
              </div>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#0077FF] shrink-0 group-hover:translate-x-0.5 transition-transform" />
        </button>
      )}

      {/* Community Cards List */}
      {loadingCatalog && filtered.length === 0 ? (
        <div className="bg-white border border-[#E1E3E6] rounded-2xl p-8 text-center text-xs text-[#818C99]">
          Загрузка каталога сообществ…
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E1E3E6] rounded-2xl p-8 text-center space-y-3 shadow-xs">
          <p className="text-sm font-bold text-[#19191A]">Сообществ не найдено</p>
          <p className="text-xs text-[#818C99] max-w-sm mx-auto leading-relaxed">
            По вашему запросу или выбранным фильтрам ничего не найдено. Попробуйте изменить параметры или сбросить фильтры.
          </p>
          <div className="flex items-center justify-center gap-2.5 flex-wrap pt-1">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#19191A] text-xs font-semibold cursor-pointer transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Сбросить фильтры</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenWizard}
              className="inline-flex items-center gap-1.5 px-4.5 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Создать сообщество</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filtered.map((community) => {
            const role = myRolesByCommunity[community.communityId];
            const isMember = Boolean(role) || community.ownerId === uid;
            const isPending = Boolean(myPendingRequestsByCommunity[community.communityId]);

            return (
              <div
                key={community.communityId}
                className="bg-white border border-[#E1E3E6] rounded-2xl p-4 flex flex-col gap-3 transition-all hover:border-[#0077FF]/40 shadow-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectCommunity(community.communityId)}
                    className="flex items-center gap-3.5 text-left min-w-0 cursor-pointer group flex-1"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-[#0077FF] text-white font-bold text-base flex items-center justify-center shrink-0 overflow-hidden shadow-2xs">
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
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-[#19191A] group-hover:text-[#0077FF] truncate">
                          {community.name}
                        </h3>
                        {community.isVerified && (
                          <CheckCircle2
                            className="w-4 h-4 text-[#0077FF] shrink-0"
                            aria-label="Официальное сообщество"
                          />
                        )}
                      </div>
                      <div className="text-xs text-[#818C99] flex items-center gap-1.5 flex-wrap mt-0.5">
                        <span className="font-medium text-[#0077FF]">@{community.handle}</span>
                        <span>·</span>
                        <span>{community.categoryName}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 font-medium">
                          {community.visibility === 'public' ? (
                            <Globe className="w-3.5 h-3.5 text-[#818C99]" />
                          ) : (
                            <Lock className="w-3.5 h-3.5 text-amber-500" />
                          )}
                          {community.membersCount} участников
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    {isMember ? (
                      <button
                        type="button"
                        onClick={() => onSelectCommunity(community.communityId)}
                        className="px-3.5 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] text-xs font-semibold text-[#19191A] flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Check className="w-4 h-4 text-[#0077FF]" />
                        <span>Открыть</span>
                      </button>
                    ) : isPending ? (
                      <span className="px-3 py-2 rounded-xl bg-[#F0F2F5] text-xs font-medium text-[#818C99] flex items-center gap-1.5">
                        <Clock className="w-4 h-4" />
                        <span>Заявка отправлена</span>
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busyId === community.communityId}
                          onClick={() => handleJoinAction(community)}
                          className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer transition-colors shadow-xs"
                        >
                          {community.visibility === 'private' ? 'Подать заявку' : 'Вступить'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectCommunity(community.communityId)}
                          className="w-9 h-9 rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#19191A] flex items-center justify-center cursor-pointer transition-colors"
                          aria-label="Открыть страницу сообщества"
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {community.description && (
                  <p className="text-xs text-[#19191A] leading-relaxed line-clamp-2 pl-1">
                    {community.description}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Filter Modal / Dialog */}
      {showFiltersModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowFiltersModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-hidden flex flex-col text-[#19191A]"
          >
            <div className="px-5 py-4 border-b border-[#E1E3E6] flex items-center justify-between bg-[#F7F8FA]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center">
                  <SlidersHorizontal className="w-4.5 h-4.5" />
                </div>
                <h3 className="text-sm font-bold text-[#19191A]">Фильтры поиска сообществ</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFiltersModal(false)}
                className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto max-h-[75vh]">
              {/* Type / Visibility Filter */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-[#818C99]">Тип сообщества</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'all', label: 'Все типы' },
                    { id: 'public', label: 'Открытые' },
                    { id: 'private', label: 'Закрытые' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setVisibilityFilter(item.id as any)}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                        visibilityFilter === item.id
                          ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                          : 'bg-white border-[#E1E3E6] text-[#656565] hover:border-[#818C99]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Category Filter */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-[#818C99]">Категория</label>
                <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryId('all')}
                    className={`p-2.5 rounded-xl text-xs font-semibold border text-left transition-all cursor-pointer ${
                      selectedCategoryId === 'all'
                        ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                        : 'bg-white border-[#E1E3E6] text-[#656565] hover:border-[#818C99]'
                    }`}
                  >
                    Все категории
                  </button>
                  {categories.map((cat) => {
                    const active = selectedCategoryId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategoryId(cat.id)}
                        className={`p-2.5 rounded-xl text-xs font-semibold border text-left flex items-center gap-2 transition-all cursor-pointer ${
                          active
                            ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                            : 'bg-white border-[#E1E3E6] text-[#656565] hover:border-[#818C99]'
                        }`}
                      >
                        <CategoryIcon name={cat.icon} className="w-4 h-4 shrink-0 text-[#0077FF]" />
                        <span className="truncate">{cat.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  resetFilters();
                  setShowFiltersModal(false);
                }}
                className="text-xs font-semibold text-[#818C99] hover:text-[#19191A] cursor-pointer"
              >
                Сбросить
              </button>
              <button
                type="button"
                onClick={() => setShowFiltersModal(false)}
                className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
              >
                Применить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

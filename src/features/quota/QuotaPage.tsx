/**
 * 额度查询页：提供商 tabs + 统一卡网格。
 *
 * 保留的行为契约（重设计不改）：
 * - 现有提供商保持点击加载；Devin 首次可见时主动查询一次，不轮询；
 * - cacheGeneration 会话隔离 + request-id 去重（见 useQuotaBatchLoader）；
 * - 文件列表变化后按 provider 剪枝额度缓存（已删文件不残留）；
 * - useHeaderRefresh 单槽位：本页唯一注册者，全局刷新 = 重取文件列表。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authFilesApi } from '@/services/api';
import { analyticsApi } from '@/services/api/analytics';
import { Button } from '@/components/ui/Button';
import { CardLayoutSwitch } from '@/components/ui/CardLayoutSwitch';
import { EmptyState } from '@/components/ui/EmptyState';
import { IconSearch, IconX } from '@/components/ui/icons';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { StackedColumns } from '@/components/ui/StackedColumns';
import { readCardLayout, writeCardLayout, type CardLayout } from '@/components/ui/cardLayout';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { useRevealGroup } from '@/hooks/motion';
import { useAuthStore, useQuotaStore, useThemeStore } from '@/stores';
import type { AuthFileItem, ResolvedTheme } from '@/types';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { ProviderTabs } from '@/features/authFiles/components/ProviderTabs';
import { QuotaHeader } from './components/QuotaHeader';
import { QuotaCard } from './components/QuotaCard';
import { QuotaLedger } from './components/QuotaLedger';
import { QuotaLedgerSummary } from './components/QuotaLedgerSummary';
import { QuotaOverview } from './components/QuotaOverview';
import { QuotaTimeline } from './components/QuotaTimeline';
import {
  CARD_ENTRANCE_BUDGET_MS,
  QUOTA_CARD_LAYOUT_KEY,
  QUOTA_COMPACT_COLUMNS,
  QUOTA_PAGE_SIZE,
  QUOTA_SHOW_EMAILS_KEY,
  QUOTA_STACKED_COLUMNS,
  QUOTA_SORT_MODES,
  QUOTA_TAB_ORDER,
  QUOTA_VIEW_MODES,
  QUOTA_VIEW_MODE_KEY,
  type QuotaSortMode,
  type QuotaTabId,
  type QuotaViewMode,
} from './constants';
import { buildProviderLedgerSummaries, type LedgerSeat } from './ledgerModel';
import {
  buildTabCounts,
  canRefreshQuotaAfterList,
  classifyQuotaFiles,
  filterEntriesByTab,
  filterEntriesBySearch,
  paginate,
  sortQuotaEntries,
  type QuotaFileEntry,
} from './logic';
import { nextRecoveryMs } from './resetSchedule';
import { evaluateSmartQuota } from './smartSort';
import { QUOTA_ADAPTERS, getQuotaSetter, type QuotaCardState } from './providers';
import {
  codexCreditOverageKey,
  countCodexCreditOverageKeys,
} from './providers/codex/creditOverage';
import type { QuotaProviderType } from './providers/types';
import { useDevinQuotaAutoLoad } from './providers/devin/useDevinQuotaAutoLoad';
import { useQuotaActions } from './hooks/useQuotaActions';
import { useQuotaBatchLoader } from './hooks/useQuotaBatchLoader';
import { readQuotaUiState, writeQuotaUiState } from './uiState';
import styles from './QuotaPage.module.scss';

const SKELETON_CARD_COUNT = 6;

/**
 * Existing providers display filenames; Devin's card and timeline share an
 * identity-aware display label. Keep the filename fallback stable for memoization.
 */
const displayNameFor = (name: string) => name;

const isViewMode = (value: string | null): value is QuotaViewMode =>
  (QUOTA_VIEW_MODES as readonly (string | null)[]).includes(value);

const readStoredViewMode = (): QuotaViewMode => {
  if (typeof window === 'undefined') return 'overview';
  try {
    const raw = window.localStorage.getItem(QUOTA_VIEW_MODE_KEY);
    if (isViewMode(raw)) return raw;
  } catch {
    // ignore storage failures
  }
  return 'overview';
};

const readStoredShowEmails = (): boolean => {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(QUOTA_SHOW_EMAILS_KEY);
    if (raw === 'false') return false;
    if (raw === 'true') return true;
  } catch {
    // ignore storage failures
  }
  return true;
};

export function QuotaPage() {
  const { t } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const resolvedTheme: ResolvedTheme = useThemeStore((state) => state.resolvedTheme);

  const [files, setFiles] = useState<AuthFileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<QuotaTabId>(() => readQuotaUiState()?.tab ?? 'all');
  const [sortMode, setSortMode] = useState<QuotaSortMode>(
    () => readQuotaUiState()?.sortMode ?? 'smart'
  );
  const [viewMode, setViewMode] = useState<QuotaViewMode>(readStoredViewMode);
  // Overview and Ledger list every account and read the usage collector; Cards does neither.
  const listsAll = viewMode !== 'cards';
  const [showEmails, setShowEmails] = useState<boolean>(readStoredShowEmails);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [layout, setLayout] = useState<CardLayout>(() => readCardLayout(QUOTA_CARD_LAYOUT_KEY));
  // Compact cards the user opened to full size; not persisted.
  const [expandedCards, setExpandedCards] = useState<ReadonlySet<string>>(() => new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);
  // 页头 + tabs 的入场级联（标题 → meta → 动作 → tabs，级差 70ms）
  const revealRef = useRevealGroup<HTMLDivElement>();

  const disableControls = connectionStatus !== 'connected';

  /* ---------- 文件列表 ---------- */

  const sessionGeneration = useQuotaStore((state) => state.cacheGeneration);
  const [filesGeneration, setFilesGeneration] = useState<number | null>(null);
  const listRequestRef = useRef(0);
  const loadFiles = useCallback(async () => {
    const requestId = ++listRequestRef.current;
    if (connectionStatus !== 'connected') {
      setFiles([]);
      setFilesGeneration(null);
      setLoading(false);
      return;
    }
    const isCurrent = () =>
      requestId === listRequestRef.current &&
      sessionGeneration === useQuotaStore.getState().cacheGeneration;
    setLoading(true);
    setError('');
    try {
      const data = await authFilesApi.list();
      if (!isCurrent()) return;
      setFiles(data?.files || []);
      setFilesGeneration(sessionGeneration);
    } catch (err: unknown) {
      if (!isCurrent()) return;
      const message = err instanceof Error ? err.message : t('notification.refresh_failed');
      setError(message);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [connectionStatus, sessionGeneration, t]);

  useHeaderRefresh(loadFiles);

  // Seat sizes and recent usage from the usage collector. Optional: without it the ledger falls
  // back to plan ratios and shows percentages only.
  const [seats, setSeats] = useState<ReadonlyMap<string, LedgerSeat>>(() => new Map());
  const [ultraStandby, setUltraStandby] = useState(false);
  // Overview waits for the first answer, so it does not draw plain bars and then swap them.
  const [seatsSettled, setSeatsSettled] = useState(false);
  const [seatsRevision, setSeatsRevision] = useState(0);
  const minute = useNow(listsAll);
  useEffect(() => {
    if (connectionStatus !== 'connected' || !listsAll || files.length === 0) return;
    const controller = new AbortController();
    analyticsApi
      .getBalancerStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        setSeats(new Map(status.accounts.map((account) => [account.name, account])));
        setUltraStandby(status.config.claudeUltraStandby === true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSeats(new Map());
      })
      .finally(() => {
        if (!controller.signal.aborted) setSeatsSettled(true);
      });
    return () => controller.abort();
  }, [connectionStatus, files, minute, listsAll, seatsRevision]);

  // The collector keeps its own readings; without this a refresh or reset shows up there late.
  const rereadSeats = useCallback(async () => {
    if (!listsAll) return;
    try {
      await analyticsApi.syncBalancerNow();
    } catch {
      // The collector is optional; the next poll picks up whatever it has.
    }
    setSeatsRevision((revision) => revision + 1);
  }, [listsAll]);

  useEffect(() => {
    void loadFiles();
    return () => {
      listRequestRef.current += 1;
    };
  }, [loadFiles]);

  /* ---------- 额度缓存 ----------
   * 排在归类/排序之前：「最快恢复优先」要读它算排序键。 */

  const antigravityQuota = useQuotaStore((state) => state.antigravityQuota);
  const claudeQuota = useQuotaStore((state) => state.claudeQuota);
  const codexQuota = useQuotaStore((state) => state.codexQuota);
  const devinQuota = useQuotaStore((state) => state.devinQuota);
  const kimiQuota = useQuotaStore((state) => state.kimiQuota);
  const copilotQuota = useQuotaStore((state) => state.copilotQuota);
  const googleUltraQuota = useQuotaStore((state) => state.googleUltraQuota);
  const metaQuota = useQuotaStore((state) => state.metaQuota);
  const pluginQuota = useQuotaStore((state) => state.pluginQuota);
  const xaiQuota = useQuotaStore((state) => state.xaiQuota);

  const quotaByType = useMemo<Record<QuotaProviderType, Record<string, QuotaCardState>>>(
    () =>
      ({
        antigravity: antigravityQuota,
        claude: claudeQuota,
        codex: codexQuota,
        devin: devinQuota,
        kimi: kimiQuota,
        copilot: copilotQuota,
        'google-ultra': googleUltraQuota,
        meta: metaQuota,
        plugin: pluginQuota,
        xai: xaiQuota,
      }) as unknown as Record<QuotaProviderType, Record<string, QuotaCardState>>,
    [
      antigravityQuota,
      claudeQuota,
      codexQuota,
      devinQuota,
      kimiQuota,
      copilotQuota,
      googleUltraQuota,
      metaQuota,
      pluginQuota,
      xaiQuota,
    ]
  );

  const getQuota = useCallback(
    (entry: QuotaFileEntry): QuotaCardState | undefined =>
      quotaByType[entry.type][getQuotaCacheKey(entry.file)],
    [quotaByType]
  );

  /* ---------- 归类 / 过滤 / 排序 / 分页 ---------- */

  // 只在「最快恢复优先」下订阅分钟时钟。默认序下不门控的话，pageItems 每分钟
  // 换一次身份，会反复空转下面那个「刷新本页额度」的 loading 下降沿 effect。
  const tick = useNow(sortMode !== 'default' || listsAll);
  const sortNow = sortMode === 'default' ? 0 : tick;
  const ledgerNow = tick;

  const entries = useMemo(() => classifyQuotaFiles(files), [files]);
  const tabCounts = useMemo(() => buildTabCounts(entries), [entries]);
  // Only providers that have accounts, plus the open tab in case its last account just went away.
  const tabIds = useMemo(
    () => ['all', ...QUOTA_TAB_ORDER.filter((type) => tabCounts[type] > 0 || type === tab)],
    [tab, tabCounts]
  );
  // Account-level settings span every page and tab, so count over all entries.
  const codexCreditOverageCounts = useMemo(
    () =>
      countCodexCreditOverageKeys(
        entries.filter((entry) => entry.type === 'codex').map((entry) => entry.file)
      ),
    [entries]
  );
  const filteredEntries = useMemo(
    () => filterEntriesBySearch(filterEntriesByTab(entries, tab), search),
    [entries, tab, search]
  );
  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
    setPage(1);
  }, []);

  const resolveNextRecovery = useCallback(
    (entry: QuotaFileEntry) => nextRecoveryMs(entry.type, getQuota(entry), sortNow),
    [getQuota, sortNow]
  );
  const resolveSmartSignal = useCallback(
    (entry: QuotaFileEntry) => evaluateSmartQuota(entry, getQuota(entry), sortNow),
    [getQuota, sortNow]
  );
  // 排序在分页之前：否则「最快恢复 / 智能容量」只在当前页内成立。
  const sortedEntries = useMemo(
    () => sortQuotaEntries(filteredEntries, sortMode, resolveNextRecovery, resolveSmartSignal),
    [filteredEntries, sortMode, resolveNextRecovery, resolveSmartSignal]
  );
  // 汇总条中的分段顺序与 Ledger 保持一致（按组内 Smart / Soonest 排序）。
  const sortedSummaryEntries = useMemo(
    () =>
      listsAll
        ? sortQuotaEntries(entries, sortMode, resolveNextRecovery, resolveSmartSignal)
        : entries,
    [entries, sortMode, resolveNextRecovery, resolveSmartSignal, listsAll]
  );

  const { pageItems, currentPage, totalPages } = useMemo(
    () => paginate(sortedEntries, page, QUOTA_PAGE_SIZE),
    [sortedEntries, page]
  );

  const handleTabChange = useCallback((next: string) => {
    setTab(next as QuotaTabId);
    setPage(1);
    writeQuotaUiState({ tab: next as QuotaTabId });
  }, []);

  const handleSortModeChange = useCallback((next: string) => {
    setSortMode(next as QuotaSortMode);
    setPage(1);
    writeQuotaUiState({ sortMode: next as QuotaSortMode });
  }, []);

  const handleLayoutChange = useCallback((next: CardLayout) => {
    setLayout(next);
    writeCardLayout(QUOTA_CARD_LAYOUT_KEY, next);
  }, []);

  const handleViewModeChange = useCallback((next: string) => {
    const mode: QuotaViewMode = isViewMode(next) ? next : 'overview';
    setViewMode(mode);
    try {
      window.localStorage.setItem(QUOTA_VIEW_MODE_KEY, mode);
    } catch {
      // ignore storage failures
    }
  }, []);

  const handleToggleShowEmails = useCallback(() => {
    setShowEmails((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(QUOTA_SHOW_EMAILS_KEY, String(next));
      } catch {
        // ignore storage failures
      }
      return next;
    });
  }, []);

  const toggleExpandedCard = useCallback((key: string) => {
    setExpandedCards((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  const sortOptions = useMemo(
    () =>
      QUOTA_SORT_MODES.map((mode) => ({ value: mode, label: t(`quota_management.sort_${mode}`) })),
    [t]
  );

  const viewModeOptions = useMemo(
    () =>
      QUOTA_VIEW_MODES.map((mode) => ({
        value: mode,
        label: t(`quota_management.view_${mode}`),
      })),
    [t]
  );

  const ledgerSummaries = useMemo(
    () =>
      listsAll
        ? buildProviderLedgerSummaries(sortedSummaryEntries, getQuota, ledgerNow, t, seats)
        : [],
    [sortedSummaryEntries, getQuota, ledgerNow, t, listsAll, seats]
  );

  const { loadedCount, attentionCount } = useMemo(() => {
    let loaded = 0;
    let attention = 0;
    entries.forEach((entry) => {
      const status = quotaByType[entry.type][getQuotaCacheKey(entry.file)]?.status;
      if (status === 'success') loaded += 1;
      else if (status === 'error') attention += 1;
    });
    return { loadedCount: loaded, attentionCount: attention };
  }, [entries, quotaByType]);

  // 剪枝：文件列表落定后，各 provider 缓存只保留仍存在的凭证
  useEffect(() => {
    if (loading || error || filesGeneration !== sessionGeneration) return;
    const survivorsByType = new Map<QuotaProviderType, Set<string>>(
      QUOTA_TAB_ORDER.map((type) => [type, new Set<string>()])
    );
    entries.forEach((entry) => survivorsByType.get(entry.type)?.add(getQuotaCacheKey(entry.file)));

    QUOTA_TAB_ORDER.forEach((type) => {
      const survivors = survivorsByType.get(type) ?? new Set<string>();
      const setQuota = getQuotaSetter(QUOTA_ADAPTERS[type]);
      setQuota((prev) => {
        const staleKeys = Object.keys(prev).filter((name) => !survivors.has(name));
        if (staleKeys.length === 0) return prev;
        const next = { ...prev };
        staleKeys.forEach((name) => delete next[name]);
        return next;
      });
    });
  }, [entries, error, filesGeneration, loading, sessionGeneration]);

  /* ---------- 加载与操作 ---------- */

  const { batchLoading, loadQuota } = useQuotaBatchLoader();
  const { resettingQuotaName, refreshQuota, resetQuota } = useQuotaActions(disableControls);

  const handleRefreshRow = useCallback(
    (entry: QuotaFileEntry) =>
      void refreshQuota(entry.file, QUOTA_ADAPTERS[entry.type]).then(rereadSeats),
    [refreshQuota, rereadSeats]
  );
  const handleResetRow = useCallback(
    (entry: QuotaFileEntry) =>
      resetQuota(entry.file, QUOTA_ADAPTERS[entry.type], () => void rereadSeats()),
    [resetQuota, rereadSeats]
  );

  const pendingRefreshRef = useRef<number | null>(null);
  const prevLoadingRef = useRef(loading);

  // 刷新本页额度：先重取文件列表，待其落定（loading 下降沿）再批量拉当前页额度
  const handleRefreshPage = useCallback(() => {
    if (disableControls) return;
    pendingRefreshRef.current = sessionGeneration;
    void loadFiles();
  }, [disableControls, loadFiles, sessionGeneration]);

  useEffect(() => {
    const wasLoading = prevLoadingRef.current;
    prevLoadingRef.current = loading;

    const requestedSession = pendingRefreshRef.current;
    if (requestedSession === null) return;
    if (requestedSession !== sessionGeneration) {
      pendingRefreshRef.current = null;
      return;
    }
    if (loading || !wasLoading) return;

    pendingRefreshRef.current = null;
    if (
      canRefreshQuotaAfterList(
        requestedSession,
        sessionGeneration,
        filesGeneration,
        Boolean(error),
        disableControls
      )
    ) {
      void loadQuota(listsAll ? sortedEntries : pageItems).then(rereadSeats);
    }
  }, [
    disableControls,
    error,
    filesGeneration,
    loading,
    loadQuota,
    pageItems,
    rereadSeats,
    sessionGeneration,
    sortedEntries,
    listsAll,
  ]);

  // In Overview and Ledger, auto-load idle credentials once per session so pool summaries populate immediately.
  const ledgerAutoLoadedRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      !listsAll ||
      disableControls ||
      loading ||
      batchLoading ||
      Boolean(error) ||
      filesGeneration !== sessionGeneration ||
      entries.length === 0
    ) {
      return;
    }
    if (ledgerAutoLoadedRef.current === sessionGeneration) return;
    const idleEntries = entries.filter((entry) => {
      const status = getQuota(entry)?.status ?? 'idle';
      return status === 'idle' && !entry.file.disabled;
    });
    ledgerAutoLoadedRef.current = sessionGeneration;
    if (idleEntries.length > 0) {
      void loadQuota(idleEntries);
    }
  }, [
    batchLoading,
    disableControls,
    entries,
    error,
    filesGeneration,
    getQuota,
    loading,
    loadQuota,
    sessionGeneration,
    listsAll,
  ]);

  useDevinQuotaAutoLoad(
    pageItems,
    disableControls ||
      loading ||
      batchLoading ||
      Boolean(error) ||
      filesGeneration !== sessionGeneration,
    loadQuota
  );

  const canUseActions = !disableControls && !loading && filesGeneration === sessionGeneration;

  /* ---------- 首屏卡片一次性级联入场 ----------
   * 首批数据渲染后立即翻转 cardsAnimated；已挂载的卡片在挂载时捕获过自己的
   * 延迟（QuotaCard 内 useState 初始化），后续切 tab/翻页/刷新新挂载的卡片
   * 拿到 null —— 不重播。 */

  const [cardsAnimated, setCardsAnimated] = useState(false);
  const enableCardEntrance = !cardsAnimated && !loading && pageItems.length > 0;
  useEffect(() => {
    if (enableCardEntrance) {
      setCardsAnimated(true);
    }
  }, [enableCardEntrance]);
  const cardEntranceDelay = (index: number): number | null => {
    if (!enableCardEntrance) return null;
    if (pageItems.length <= 1) return 0;
    return Math.round((index / (pageItems.length - 1)) * CARD_ENTRANCE_BUDGET_MS);
  };

  /* ---------- 渲染 ---------- */

  const cardKey = (entry: QuotaFileEntry) => `${entry.type}:${getQuotaCacheKey(entry.file)}`;
  const renderCard = (entry: QuotaFileEntry, index: number) => {
    const key = cardKey(entry);
    return (
      <QuotaCard
        key={key}
        entry={entry}
        quota={getQuota(entry)}
        resolvedTheme={resolvedTheme}
        canRefresh={canUseActions && !entry.file.disabled}
        resetting={resettingQuotaName === getQuotaCacheKey(entry.file)}
        entranceDelayMs={cardEntranceDelay(index)}
        creditOverageSharedCount={
          entry.type === 'codex'
            ? codexCreditOverageCounts.get(codexCreditOverageKey(entry.file) ?? '')
            : undefined
        }
        glance={layout === 'compact' ? !expandedCards.has(key) : undefined}
        onToggleGlance={() => toggleExpandedCard(key)}
        onRefresh={() => void refreshQuota(entry.file, QUOTA_ADAPTERS[entry.type])}
        onReset={() => resetQuota(entry.file, QUOTA_ADAPTERS[entry.type])}
      />
    );
  };

  const isEmpty = !loading && filteredEntries.length === 0;

  return (
    <div className={styles.page} ref={revealRef}>
      <QuotaHeader
        totalCount={entries.length}
        loadedCount={loadedCount}
        attentionCount={attentionCount}
        refreshing={loading || batchLoading}
        disableControls={disableControls}
        showEmails={listsAll ? showEmails : undefined}
        onToggleShowEmails={listsAll ? handleToggleShowEmails : undefined}
        onRefreshPage={handleRefreshPage}
      />

      <section className={styles.workbench}>
        {/* 提供商导航与视图切换：Ledger 下把模式下拉直接挂在 tabsRow 右侧。 */}
        <div className={styles.tabsRow} data-reveal>
          <ProviderTabs
            types={tabIds}
            counts={tabCounts}
            active={tab}
            resolvedTheme={resolvedTheme}
            onChange={handleTabChange}
          />
          <div className={styles.tabsRightControls}>
            {listsAll && (
              <div className={styles.viewModeSelect}>
                <Select
                  value={sortMode}
                  options={sortOptions}
                  onChange={handleSortModeChange}
                  ariaLabel={t('quota_management.sort_label')}
                  size="sm"
                />
              </div>
            )}
            <div className={styles.viewModeSelect}>
              <Select
                value={viewMode}
                options={viewModeOptions}
                onChange={handleViewModeChange}
                ariaLabel={t('quota_management.view_mode_label')}
                size="sm"
              />
            </div>
          </div>
        </div>

        {viewMode === 'cards' && (
          <div className={styles.toolbar}>
            <div className={styles.search}>
              <IconSearch size={16} className={styles.searchIcon} aria-hidden="true" />
              <input
                ref={searchInputRef}
                className={styles.searchInput}
                type="search"
                value={search}
                onChange={(event) => handleSearchChange(event.target.value)}
                placeholder={t('quota_management.search_placeholder')}
                aria-label={t('quota_management.search_label')}
              />
              {search && (
                <button
                  type="button"
                  className={styles.clearSearch}
                  aria-label={t('quota_management.search_clear')}
                  title={t('quota_management.search_clear')}
                  onClick={() => {
                    handleSearchChange('');
                    searchInputRef.current?.focus();
                  }}
                >
                  <IconX size={14} aria-hidden="true" />
                </button>
              )}
            </div>
            <div className={styles.viewControls}>
              <div className={styles.sort}>
                <Select
                  value={sortMode}
                  options={sortOptions}
                  onChange={handleSortModeChange}
                  ariaLabel={t('quota_management.sort_label')}
                  size="sm"
                />
              </div>
              <CardLayoutSwitch value={layout} onChange={handleLayoutChange} />
            </div>
          </div>
        )}

        {error && (
          <div className={styles.errorBanner} role="alert">
            {error}
          </div>
        )}

        {viewMode === 'ledger' && !loading && ledgerSummaries.length > 0 && (
          <QuotaLedgerSummary
            summaries={ledgerSummaries}
            activeTab={tab}
            resolvedTheme={resolvedTheme}
            nowMs={ledgerNow}
            onSelectTab={handleTabChange}
          />
        )}

        {loading ? (
          <div className={styles.grid} aria-hidden="true">
            {Array.from({ length: SKELETON_CARD_COUNT }, (_, index) => (
              <Skeleton key={index} height={168} rounded={14} />
            ))}
          </div>
        ) : isEmpty ? (
          <EmptyState
            title={
              search.trim()
                ? t('quota_management.search_empty_title')
                : tab === 'all'
                  ? t('quota_management.empty_title')
                  : t(`${QUOTA_ADAPTERS[tab].i18nPrefix}.empty_title`)
            }
            description={
              search.trim()
                ? t('quota_management.search_empty_desc')
                : tab === 'all'
                  ? t('quota_management.empty_desc')
                  : t(`${QUOTA_ADAPTERS[tab].i18nPrefix}.empty_desc`)
            }
            action={
              search.trim() ? (
                <Button variant="secondary" size="sm" onClick={() => handleSearchChange('')}>
                  {t('quota_management.search_clear')}
                </Button>
              ) : tab === 'all' ? undefined : (
                <Button variant="secondary" size="sm" onClick={() => handleTabChange('all')}>
                  {t('auth_files.filter_all')}
                </Button>
              )
            }
          />
        ) : viewMode === 'overview' && !seatsSettled ? (
          <Skeleton height={420} rounded={14} />
        ) : viewMode === 'overview' ? (
          <QuotaOverview
            entries={filterEntriesByTab(sortedSummaryEntries, tab)}
            getQuota={getQuota}
            seats={seats}
            summaries={ledgerSummaries}
            ultraStandby={ultraStandby}
            resolvedTheme={resolvedTheme}
            nowMs={ledgerNow}
            canRefresh={canUseActions}
            resettingQuotaName={resettingQuotaName}
            showEmails={showEmails}
            onRefresh={handleRefreshRow}
            onReset={handleResetRow}
          />
        ) : viewMode === 'ledger' ? (
          <QuotaLedger
            entries={sortedEntries}
            getQuota={getQuota}
            seats={seats}
            nowMs={ledgerNow}
            canRefresh={canUseActions}
            resettingQuotaName={resettingQuotaName}
            showEmails={showEmails}
            onRefresh={handleRefreshRow}
            onReset={handleResetRow}
          />
        ) : (
          // One container for every layout, so switching layouts never remounts the cards.
          <StackedColumns
            stacked={layout !== 'even'}
            className={layout === 'even' ? styles.grid : undefined}
            {...(layout === 'compact' ? QUOTA_COMPACT_COLUMNS : QUOTA_STACKED_COLUMNS)}
            items={pageItems.map((entry, index) => ({
              key: cardKey(entry),
              node: renderCard(entry, index),
              settled: getQuota(entry)?.status !== 'loading',
            }))}
          />
        )}

        {viewMode === 'cards' && !loading && filteredEntries.length > QUOTA_PAGE_SIZE && (
          <div className={styles.pagination}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPage(Math.max(1, currentPage - 1))}
              disabled={currentPage <= 1}
            >
              {t('auth_files.pagination_prev')}
            </Button>
            <div className={styles.pageInfo}>
              {t('auth_files.pagination_info', {
                current: currentPage,
                total: totalPages,
                count: filteredEntries.length,
              })}
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage >= totalPages}
            >
              {t('auth_files.pagination_next')}
            </Button>
          </div>
        )}

        {/* 时间线在 Cards 视图下展示；Ledger 视图保持精简账本。 */}
        {viewMode === 'cards' && (
          <QuotaTimeline
            entries={pageItems}
            quotaFor={getQuota}
            displayNameFor={displayNameFor}
            resolvedTheme={resolvedTheme}
          />
        )}
      </section>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ProviderArtwork } from '@/components/common/ProviderArtwork';
import { formatTokensCompact, formatUsdCompact } from '@/features/analytics/analyticsModel';
import {
  getAuthFileIcon,
  getThemeSurfaceIconBackground,
  getTypeLabel,
  isThemeSurfaceIconProvider,
} from '@/features/authFiles/constants';
import { deriveAuthFileIdentity } from '@/features/authFiles/identity';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';
import type { ResolvedTheme } from '@/types';
import { formatInstantShort } from '@/utils/quota';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { QUOTA_FORECAST_BASIS_KEY, QUOTA_TAB_ORDER } from '../constants';
import { formatForecastDuration, formatForecastTime } from '../forecastFormat';
import {
  FORECAST_BASES,
  canForecast,
  forecastProvider,
  type AccountForecast,
  type ForecastAccount,
  type ForecastBasis,
  type LimitForecast,
  type ProviderForecast,
} from '../forecastModel';
import {
  describeLedgerNotes,
  extractLedgerRow,
  maskEmailText,
  resolveLedgerPlan,
  resolveLedgerRenewal,
  resolveSeatStatus,
  type LedgerProviderSummary,
  type LedgerSeat,
} from '../ledgerModel';
import type { QuotaFileEntry } from '../logic';
import { QUOTA_ADAPTERS, type QuotaCardState } from '../providers';
import { ForecastTimeline } from './ForecastTimeline';
import { LimitChart } from './LimitChart';
import { QuotaErrorMessage } from './QuotaErrorMessage';
import { QuotaLedgerRow } from './QuotaLedger';
import { QuotaRowActions } from './QuotaRowActions';
import { UsageBars } from './UsageBars';
import { USAGE_SPLIT_COLOR, formatShare } from './usageSplit';
import styles from './QuotaOverview.module.scss';

export type QuotaOverviewProps = {
  entries: readonly QuotaFileEntry[];
  getQuota: (entry: QuotaFileEntry) => QuotaCardState | undefined;
  seats: ReadonlyMap<string, LedgerSeat>;
  summaries: readonly LedgerProviderSummary[];
  ultraStandby: boolean;
  resolvedTheme: ResolvedTheme;
  nowMs: number;
  canRefresh: boolean;
  resettingQuotaName: string | null;
  showEmails: boolean;
  onRefresh: (entry: QuotaFileEntry) => void;
  onReset: (entry: QuotaFileEntry) => void;
};

/** An idle account is read rarely; an older reading is worth pointing out. */
const OLD_READING_MS = 60 * 60 * 1000;

const readBasis = (): ForecastBasis => {
  const raw = optionalLocalStorage.getItem(QUOTA_FORECAST_BASIS_KEY);
  return FORECAST_BASES.find((basis) => basis === raw) ?? '30m';
};

/** The same figure for both ways an account is used, always side by side. */
function SplitLine(props: { title?: string; proxy: string; outside: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={`${styles.split} ${props.className ?? ''}`}>
      {props.title && <span>{props.title}</span>}
      <span>
        <i style={{ background: USAGE_SPLIT_COLOR.proxy }} aria-hidden="true" />
        {t('quota_management.split_proxy')} <b>{props.proxy}</b>
      </span>
      <span title={t('quota_management.outside_hint')}>
        <i style={{ background: USAGE_SPLIT_COLOR.outside }} aria-hidden="true" />
        {t('quota_management.split_outside')} <b>{props.outside}</b>
      </span>
    </span>
  );
}

function LimitPanel(props: {
  title: string;
  limit: LimitForecast;
  handover: AccountForecast['handover'];
  nowMs: number;
}) {
  const { title, limit, nowMs } = props;
  const { t, i18n } = useTranslation();
  const at = (ms: number) => formatForecastTime(ms, nowMs, i18n.resolvedLanguage);
  const handover =
    props.handover && props.handover.atMs < limit.resetMs && limit.usedUpAtMs === null
      ? props.handover
      : null;
  const left = Math.round(limit.leftAtReset);
  const amount = limit.full
    ? `${left}% (≈ ${formatUsdCompact((limit.full.usd * limit.leftAtReset) / 100)})`
    : `${left}%`;

  const verdict =
    limit.remaining <= 0
      ? t('quota_management.forecast_empty_now', { time: at(limit.resetMs) })
      : limit.usedUpAtMs !== null
        ? t('quota_management.forecast_runs_out', {
            time: at(limit.usedUpAtMs),
            wait: formatForecastDuration(limit.resetMs - limit.usedUpAtMs),
          })
        : t('quota_management.forecast_left_at_reset', { amount });

  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>{title}</span>
        <strong>
          {Math.round(limit.remaining)}% {t('quota_management.ledger_left_suffix')}
        </strong>
        <span className={styles.panelReset}>
          {t('quota_management.forecast_resets', {
            time: at(limit.resetMs),
            wait: formatForecastDuration(limit.resetMs - nowMs),
          })}
        </span>
      </div>
      <p className={`${styles.verdict} ${limit.tone === 'good' ? '' : styles.verdictWarn}`}>
        {verdict}
        {handover && (
          <>
            {' '}
            {t('quota_management.forecast_handover', {
              time: at(handover.atMs),
              account: handover.to,
            })}
          </>
        )}
      </p>
      {limit.split && (
        <SplitLine
          title={t('quota_management.split_used')}
          proxy={formatShare(limit.split.now.proxy)}
          outside={formatShare(limit.split.now.outside)}
        />
      )}
      <LimitChart limit={limit} nowMs={nowMs} summary={`${title}: ${verdict}`} />
    </div>
  );
}

function UsageTotal(props: { usage: NonNullable<LedgerSeat['usage']> }) {
  const { last24h, outside } = props.usage;
  const { t } = useTranslation();
  return (
    <span className={styles.usageTotal}>
      <span className={styles.panelTitle}>{t('quota_management.used_last_24h')}</span>{' '}
      <strong>
        {outside && outside.last24h.usd > 0 ? '≈ ' : ''}
        {formatUsdCompact(last24h.usd + (outside?.last24h.usd ?? 0))}
      </strong>{' '}
      {t('quota_management.token_amount', {
        tokens: formatTokensCompact(last24h.tokens + (outside?.last24h.tokens ?? 0)),
      })}
      {outside && (
        <SplitLine
          proxy={formatUsdCompact(last24h.usd)}
          outside={`≈ ${formatUsdCompact(outside.last24h.usd)}`}
        />
      )}
    </span>
  );
}

function EmptyPanel(props: { title: string; text: string }) {
  return (
    <div className={styles.panel}>
      <span className={styles.panelTitle}>{props.title}</span>
      <p className={styles.verdict}>{props.text}</p>
    </div>
  );
}

/** Statuses that say more than "waiting". */
const LIMITED_STATUSES: readonly string[] = ['low_5h', 'resting', 'used_up'];

type AccountRowProps = {
  account: AccountForecast;
  entry: QuotaFileEntry;
  quota?: QuotaCardState;
  seat: LedgerSeat;
  nowMs: number;
  canRefresh: boolean;
  resetting: boolean;
  onRefresh: () => void;
  onReset: () => void;
};

function AccountRow(props: AccountRowProps) {
  const { account, entry, quota, seat, nowMs, canRefresh, resetting, onRefresh, onReset } = props;
  const { t } = useTranslation();
  const { nextHour, weekly, fiveHour, left } = account;
  const { usage } = seat;
  const observedAtMs = seat.quotaObservedAtMs ?? null;
  const busy = nextHour.value.usd > 0;
  const onlyOutside = busy && nextHour.value.usd - nextHour.outsideUsd < 1e-6;
  const plan = resolveLedgerPlan(entry, quota, t);
  const renewal = resolveLedgerRenewal(entry, quota, t);
  const notes = describeLedgerNotes(extractLedgerRow(entry, quota, t), t);
  const seatStatus = resolveSeatStatus(seat, false);
  const isLimited =
    !account.working && seatStatus !== null && LIMITED_STATUSES.includes(seatStatus);
  const status = isLimited
    ? `status_${seatStatus}`
    : onlyOutside
      ? 'outside_status'
      : !account.working
        ? 'forecast_waiting'
        : busy
          ? 'forecast_working'
          : 'forecast_next_in_line';

  return (
    <article className={styles.row}>
      <div className={styles.identity}>
        <div className={styles.titleRow}>
          <h3 title={account.label}>{account.label}</h3>
          {plan && <span className={styles.plan}>{plan}</span>}
        </div>
        {renewal && <span className={styles.renewal}>{renewal}</span>}
        <span
          className={`${styles.status} ${account.working ? styles.statusActive : ''} ${isLimited ? styles.statusWarn : ''}`}
        >
          {t(`quota_management.${status}`)}
        </span>
        <dl className={styles.stats}>
          <div>
            <dt>{t('quota_management.left_this_week')}</dt>
            <dd>
              {left.value
                ? `≈ ${formatUsdCompact(left.value.usd)}`
                : `${Math.round(left.percent)}%`}
            </dd>
            {left.value && (
              <dd className={styles.statDetail}>
                {t('quota_management.token_amount', {
                  tokens: formatTokensCompact(left.value.tokens),
                })}
              </dd>
            )}
          </div>
          <div>
            <dt>{t('quota_management.forecast_next_hour')}</dt>
            <dd>{busy ? `≈ ${formatUsdCompact(nextHour.value.usd)}` : '–'}</dd>
            <dd className={styles.statDetail}>
              {busy
                ? t('quota_management.forecast_next_hour_detail', {
                    tokens: formatTokensCompact(nextHour.value.tokens),
                    percent: formatShare(nextHour.weeklyPoints),
                  })
                : t('quota_management.forecast_next_hour_none')}
            </dd>
            {busy && usage?.outside && (
              <dd className={styles.statDetail}>
                <SplitLine
                  className={styles.splitStacked}
                  proxy={formatUsdCompact(nextHour.value.usd - nextHour.outsideUsd)}
                  outside={`≈ ${formatUsdCompact(nextHour.outsideUsd)}`}
                />
              </dd>
            )}
          </div>
        </dl>
        {observedAtMs !== null && nowMs - observedAtMs > OLD_READING_MS && (
          <span className={styles.reading}>
            {t('quota_management.forecast_old_reading', {
              age: formatForecastDuration(nowMs - observedAtMs),
            })}
          </span>
        )}
        <QuotaRowActions
          className={styles.actions}
          entry={entry}
          quota={quota}
          name={account.label}
          canRefresh={canRefresh}
          resetting={resetting}
          onRefresh={onRefresh}
          onReset={onReset}
        />
      </div>

      <div className={styles.body}>
        <div className={styles.panels}>
          {weekly ? (
            <LimitPanel
              title={t('quota_management.forecast_weekly')}
              limit={weekly}
              handover={fiveHour ? null : account.handover}
              nowMs={nowMs}
            />
          ) : (
            <EmptyPanel
              title={t('quota_management.forecast_weekly')}
              text={t('quota_management.forecast_no_window')}
            />
          )}
          {fiveHour ? (
            <LimitPanel
              title={t('quota_management.forecast_five_hour')}
              limit={fiveHour}
              handover={account.handover}
              nowMs={nowMs}
            />
          ) : (
            <div className={styles.panel}>
              {/* Without a 5-hour chart the daily use gets its space. */}
              {usage && (
                <>
                  <UsageTotal usage={usage} />
                  <UsageBars usage={usage} className={styles.barsLarge} />
                </>
              )}
              <p className={styles.fiveHourNote}>
                {t('quota_management.forecast_five_hour')}
                {': '}
                {t(
                  account.fiveHourIdle
                    ? 'quota_management.forecast_no_window'
                    : 'quota_management.forecast_no_five_hour'
                )}
              </p>
            </div>
          )}
        </div>
        {((fiveHour && usage) || notes.length > 0) && (
          <div className={styles.strip}>
            {fiveHour && usage && (
              <>
                <UsageTotal usage={usage} />
                <UsageBars usage={usage} className={styles.barsSmall} />
              </>
            )}
            {notes.map((note) => (
              <span key={note}>{note}</span>
            ))}
          </div>
        )}
        {quota?.status === 'error' && (
          <div className={styles.error} role="alert">
            <QuotaErrorMessage quota={quota} i18nPrefix={QUOTA_ADAPTERS[entry.type].i18nPrefix} />
          </div>
        )}
      </div>
    </article>
  );
}

/** What the accounts of a provider have left together. */
function ProviderPool(props: {
  summary?: LedgerProviderSummary;
  forecast: ProviderForecast | null;
}) {
  const { summary, forecast } = props;
  const { t } = useTranslation();
  // The forecast's own numbers when it covers every account, so header and charts agree.
  const covered = forecast?.left && forecast.accounts.length === summary?.credentialCount;
  const value = covered ? forecast.left?.value : summary?.remainingValue;
  const percent = covered ? forecast.left?.percent : summary?.remainingPercent;
  const percentText = typeof percent === 'number' ? `${Math.round(percent)}%` : '--';
  const promotion = summary?.promotion;

  return (
    <div className={styles.outlook}>
      <span className={styles.poolLine}>
        <strong>{value ? `≈ ${formatUsdCompact(value.usd)}` : percentText}</strong>{' '}
        {t('quota_management.left_this_week')}
      </span>
      {value && (
        <span>
          {t('quota_management.pool_left', {
            tokens: formatTokensCompact(value.tokens),
            percent: percentText,
          })}
        </span>
      )}
      {promotion && (
        <span className={styles.promotion} title={t('quota_management.promotion_hint')}>
          {promotion.endsAtMs === null
            ? t('quota_management.promotion', { factor: promotion.factor })
            : t('quota_management.promotion_until', {
                factor: promotion.factor,
                date: formatInstantShort(promotion.endsAtMs),
              })}
        </span>
      )}
    </div>
  );
}

function ProviderOutlook(props: {
  forecast: ProviderForecast;
  basis: ForecastBasis;
  /** Accounts in use that the forecast knows nothing about. */
  missing: readonly string[];
  nowMs: number;
}) {
  const { forecast, basis, missing, nowMs } = props;
  const { t, i18n } = useTranslation();
  const at = (ms: number) => formatForecastTime(ms, nowMs, i18n.resolvedLanguage);
  const { perHour, outsidePerHour, paceRatio, gap } = forecast;
  const idle = perHour.usd <= 0;
  const outside = outsidePerHour.usd > 0;

  const headline =
    idle && !outside
      ? t('quota_management.forecast_idle')
      : !gap
        ? t('quota_management.forecast_never_out')
        : gap.fromMs <= nowMs
          ? t('quota_management.forecast_all_out_now')
          : t('quota_management.forecast_all_out', { time: at(gap.fromMs) });

  return (
    <div className={styles.outlook}>
      <strong className={gap ? styles.headlineWarn : undefined}>{headline}</strong>
      {gap && gap.untilMs !== null && (
        <span>{t('quota_management.forecast_back_at', { time: at(gap.untilMs) })}</span>
      )}
      {!idle && (
        <span>
          {t('quota_management.forecast_pace', {
            cost: formatUsdCompact(perHour.usd),
            tokens: formatTokensCompact(perHour.tokens),
          })}
          {basis !== '24h' && paceRatio !== null && (
            <>
              {' · '}
              {t('quota_management.forecast_pace_ratio', {
                percent:
                  paceRatio < 0.01 ? '<1%' : `${Math.round(paceRatio * 100).toLocaleString()}%`,
              })}
            </>
          )}
        </span>
      )}
      {outside && (
        <span title={t('quota_management.outside_hint')}>
          {t('quota_management.outside_pace', { cost: formatUsdCompact(outsidePerHour.usd) })}
        </span>
      )}
      {missing.length > 0 && (
        <span>{t('quota_management.forecast_untracked', { accounts: missing.join(', ') })}</span>
      )}
    </div>
  );
}

export function QuotaOverview(props: QuotaOverviewProps) {
  const {
    entries,
    getQuota,
    seats,
    summaries,
    ultraStandby,
    resolvedTheme,
    nowMs,
    canRefresh,
    resettingQuotaName,
    showEmails,
    onRefresh,
    onReset,
  } = props;
  const { t } = useTranslation();
  const [basis, setBasis] = useState<ForecastBasis>(readBasis);

  const groups = useMemo(
    () =>
      QUOTA_TAB_ORDER.flatMap((type) => {
        const items = entries.filter((entry) => entry.type === type);
        if (items.length === 0) return [];
        const tracked: Array<{ entry: QuotaFileEntry; account: ForecastAccount }> = [];
        const others: QuotaFileEntry[] = [];
        const missing: string[] = [];
        for (const entry of items) {
          const seat = seats.get(entry.file.name);
          const name = deriveAuthFileIdentity(entry.file).primary || entry.file.name;
          const label = showEmails ? name : maskEmailText(name);
          if (entry.file.disabled || !canForecast(seat)) {
            others.push(entry);
            if (!entry.file.disabled) missing.push(label);
            continue;
          }
          tracked.push({ entry, account: { key: getQuotaCacheKey(entry.file), label, seat } });
        }
        const forecast =
          tracked.length > 0
            ? forecastProvider(
                tracked.map(({ account }) => account),
                basis,
                nowMs,
                { standby: type === 'claude' && ultraStandby }
              )
            : null;
        return [{ type, tracked, others, missing, forecast }];
      }),
    [basis, entries, nowMs, seats, showEmails, ultraStandby]
  );
  const hasForecast = groups.some((group) => group.forecast !== null);

  const rowProps = (entry: QuotaFileEntry) => ({
    entry,
    quota: getQuota(entry),
    nowMs,
    canRefresh,
    resetting: resettingQuotaName === getQuotaCacheKey(entry.file),
    onRefresh: () => onRefresh(entry),
    onReset: () => onReset(entry),
  });

  return (
    <div className={styles.forecast}>
      {hasForecast && (
        <div className={styles.toolbar}>
          <div className={styles.basis} role="group" aria-labelledby="quota-forecast-basis">
            <span id="quota-forecast-basis">{t('quota_management.forecast_basis_label')}</span>
            <div className={styles.segmented}>
              {FORECAST_BASES.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={basis === option}
                  onClick={() => {
                    setBasis(option);
                    optionalLocalStorage.setItem(QUOTA_FORECAST_BASIS_KEY, option);
                  }}
                >
                  {t(`quota_management.forecast_basis_${option}`)}
                </button>
              ))}
            </div>
          </div>
          <ul className={styles.legend}>
            <li>
              <i
                className={styles.legendSwatch}
                style={{ background: USAGE_SPLIT_COLOR.proxy }}
                aria-hidden="true"
              />
              {t('quota_management.split_legend_proxy')}
            </li>
            <li title={t('quota_management.outside_hint')}>
              <i
                className={styles.legendSwatch}
                style={{ background: USAGE_SPLIT_COLOR.outside }}
                aria-hidden="true"
              />
              {t('quota_management.split_legend_outside')}
            </li>
            <li>
              <i className={styles.legendPast} aria-hidden="true" />
              {t('quota_management.forecast_measured')}
            </li>
            <li>
              <i className={styles.legendFuture} aria-hidden="true" />
              {t('quota_management.forecast_expected')}
            </li>
            <li>
              <i className={styles.legendEmpty} aria-hidden="true" />
              {t('quota_management.status_used_up')}
            </li>
            <li>
              <i className={styles.legendNext} aria-hidden="true" />
              {t('quota_management.forecast_next_window')}
            </li>
          </ul>
        </div>
      )}

      {groups.map(({ type, tracked, others, missing, forecast }) => {
        const typeLabel = getTypeLabel(t, type);
        return (
          <section key={type} className={styles.group} aria-label={typeLabel}>
            <header className={styles.groupHeader}>
              <h2>
                <span
                  className={styles.iconWrap}
                  style={
                    isThemeSurfaceIconProvider(type)
                      ? { background: getThemeSurfaceIconBackground(resolvedTheme) }
                      : undefined
                  }
                >
                  <ProviderArtwork
                    provider={type}
                    src={getAuthFileIcon(type, resolvedTheme)}
                    className={styles.icon}
                  >
                    <span>{typeLabel.slice(0, 1).toUpperCase()}</span>
                  </ProviderArtwork>
                </span>
                {typeLabel}
              </h2>
              <div className={styles.headline}>
                <ProviderPool
                  summary={summaries.find((summary) => summary.type === type)}
                  forecast={forecast}
                />
                {forecast && (
                  <ProviderOutlook
                    forecast={forecast}
                    basis={basis}
                    missing={missing}
                    nowMs={nowMs}
                  />
                )}
              </div>
              {forecast && <ForecastTimeline forecast={forecast} nowMs={nowMs} />}
            </header>
            {tracked.map(({ entry, account }, index) => (
              <AccountRow
                key={account.key}
                {...rowProps(entry)}
                account={(forecast as ProviderForecast).accounts[index]}
                seat={account.seat}
              />
            ))}
            {others.map((entry) => (
              <div key={getQuotaCacheKey(entry.file)} className={styles.plainRow}>
                <QuotaLedgerRow
                  {...rowProps(entry)}
                  seat={seats.get(entry.file.name)}
                  showEmails={showEmails}
                  showOutlook={false}
                />
              </div>
            ))}
          </section>
        );
      })}

      <p className={styles.note}>
        {t(
          hasForecast
            ? 'quota_management.forecast_note'
            : 'quota_management.forecast_unavailable_desc'
        )}
      </p>
    </div>
  );
}

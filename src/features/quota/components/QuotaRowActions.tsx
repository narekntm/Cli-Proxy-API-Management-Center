import { useTranslation } from 'react-i18next';
import { IconRefreshCw } from '@/components/ui/icons';
import { isQuotaRefreshDisabled, type QuotaFileEntry } from '../logic';
import { QUOTA_ADAPTERS, type QuotaCardState } from '../providers';
import { ClaudeResetGrantDialog } from '../providers/claude/ClaudeResetGrantDialog';
import { useClaudeResetGrants } from '../providers/claude/ClaudeResetGrants';
import styles from './QuotaRowActions.module.scss';

export type QuotaRowActionsProps = {
  entry: QuotaFileEntry;
  quota?: QuotaCardState;
  /** Account name as shown in the row. */
  name: string;
  canRefresh: boolean;
  resetting: boolean;
  className?: string;
  onRefresh: () => void;
  onReset: () => void;
};

/** Refresh, plus the free reset when the account has one. */
export function QuotaRowActions(props: QuotaRowActionsProps) {
  const { entry, quota, name, canRefresh, resetting, className, onRefresh, onReset } = props;
  const { t } = useTranslation();
  const adapter = QUOTA_ADAPTERS[entry.type];
  const status = quota?.status ?? 'idle';
  const loading = status === 'loading';

  const claudeReset = useClaudeResetGrants(
    entry.file,
    entry.type === 'claude' && status !== 'idle',
    !canRefresh || loading || resetting,
    quota,
    onRefresh
  );
  const showClaudeReset =
    entry.type === 'claude' && status === 'success' && (claudeReset.count ?? 0) > 0;
  const showCodexReset =
    entry.type === 'codex' &&
    status === 'success' &&
    Boolean(adapter.resetQuota) &&
    quota !== undefined &&
    Boolean(adapter.canResetQuota?.(quota));

  return (
    <div className={`${styles.actions} ${className ?? ''}`}>
      <button
        type="button"
        className={`${styles.button} ${styles.refresh}`}
        onClick={onRefresh}
        disabled={isQuotaRefreshDisabled(
          canRefresh && !entry.file.disabled,
          loading,
          resetting || claudeReset.busy
        )}
        title={t('auth_files.quota_refresh_hint')}
        aria-label={t('auth_files.quota_refresh_single')}
      >
        <IconRefreshCw size={15} className={loading ? styles.spinning : undefined} />
      </button>
      {showClaudeReset && (
        <button
          type="button"
          className={styles.button}
          disabled={claudeReset.blocked}
          onClick={claudeReset.openDialog}
          aria-haspopup="dialog"
          title={t(`claude_reset.${claudeReset.buttonLabel}`)}
        >
          <IconRefreshCw size={13} className={claudeReset.busy ? styles.spinning : undefined} />
          <span>{t(`claude_reset.${claudeReset.buttonLabel}`)}</span>
        </button>
      )}
      {showCodexReset && (
        <button
          type="button"
          className={styles.button}
          onClick={onReset}
          disabled={!canRefresh || loading || resetting}
          title={t('codex_quota.reset_button')}
        >
          <IconRefreshCw size={13} className={resetting ? styles.spinning : undefined} />
          <span>{t('codex_quota.reset_button')}</span>
        </button>
      )}
      {entry.type === 'claude' && (
        <ClaudeResetGrantDialog
          open={claudeReset.open}
          grants={claudeReset.grants}
          selected={claudeReset.selected}
          canRedeemGrant={claudeReset.canRedeemGrant}
          onSelect={claudeReset.selectGrant}
          busy={claudeReset.busy}
          loading={claudeReset.loading}
          pendingGrantId={claudeReset.pendingGrantId}
          message={claudeReset.message}
          name={name}
          onConfirm={() => void claudeReset.confirm()}
          onClose={claudeReset.closeDialog}
        />
      )}
    </div>
  );
}

import { memo } from 'react';
import { cn } from '@/lib/utils';
import { toneClasses, type ToneKey } from '@/components/patterns';
import TruncatedText from '@/components/patterns/TruncatedText';

export type AuditActionBadgeProps = {
  action: string;
  className?: string;
};

export type ActionCategory = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function getActionCategory(action: string): ActionCategory {
  const upper = action.toUpperCase();

  if (
    upper.includes('CREATE') ||
    upper.includes('INVITE') ||
    upper.includes('ENABLE') ||
    upper.includes('SUCCESS') ||
    upper.includes('RESOLVE') ||
    upper.includes('ACTIVATE')
  ) {
    return 'success';
  }

  if (
    upper.includes('DELETE') ||
    upper.includes('REMOVE') ||
    upper.includes('REVOKE') ||
    upper.includes('FAIL') ||
    upper.includes('SUSPEND') ||
    upper.includes('DISABLE')
  ) {
    return 'danger';
  }

  if (
    upper.includes('UPDATE') ||
    upper.includes('EDIT') ||
    upper.includes('ASSIGN') ||
    upper.includes('TRANSFER') ||
    upper.includes('CHANGE')
  ) {
    return 'info';
  }

  if (
    upper.includes('WARNING') ||
    upper.includes('TRIGGER') ||
    upper.includes('BREACH') ||
    upper.includes('ALERT')
  ) {
    return 'warning';
  }

  return 'neutral';
}

const CATEGORY_TO_TONE: Record<ActionCategory, ToneKey> = {
  success: 'ok',
  info: 'info',
  warning: 'elevated',
  danger: 'critical',
  neutral: 'neutral',
};

function formatActionLabel(action: string): string {
  const words = action.replace(/[._-]+/g, ' ').trim();
  if (!words) return action;
  const lower = words.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function AuditActionBadge({ action, className }: AuditActionBadgeProps) {
  const category = getActionCategory(action);
  // eslint-disable-next-line security/detect-object-injection -- category is a closed union
  const recipe = toneClasses(CATEGORY_TO_TONE[category]);
  const label = formatActionLabel(action);

  return (
    <span
      title={action}
      className={cn(
        'inline-flex max-w-full items-center overflow-hidden rounded-md border px-2 py-0.5 text-xs font-medium tracking-tight',
        recipe.soft,
        className
      )}
    >
      <TruncatedText text={label} />
    </span>
  );
}

export default memo(AuditActionBadge);

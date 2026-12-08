'use client';

import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';
import { Button } from '@/components/ui/shadcn/button';
import { AlertTriangle, Trash2 } from 'lucide-react';

type DeleteTeamCardProps = {
  teamId: string;
  teamName: string;
  deleteTeamAction: (teamId: string) => Promise<{ error?: string } | undefined>;
};

export default function DeleteTeamCard({
  teamId,
  teamName,
  deleteTeamAction,
}: DeleteTeamCardProps) {
  const router = useRouter();

  const handleDelete = async () => {
    try {
      const res = await deleteTeamAction(teamId);
      if (res?.error) {
        return { error: res.error };
      }
      notify.success(`Team "${teamName}" deleted`);
      router.push('/teams');
      router.refresh();
    } catch {
      return { error: 'Failed to delete team' };
    }
  };

  return (
    <SettingsSection
      title="Delete team"
      icon={<AlertTriangle className="h-4 w-4" />}
      tone="danger"
      description={
        <>
          Permanently remove <strong>{teamName}</strong>. Members will be unassigned and owned
          services will lose their team association.
        </>
      }
      action={
        <DeleteConfirmDialog
          title={`Delete team ${teamName}`}
          description={
            <span>
              Are you sure you want to delete <strong>{teamName}</strong>? This action cannot be
              undone.
            </span>
          }
          confirmText="Delete team"
          onConfirm={handleDelete}
          trigger={
            <Button
              variant="destructive"
              size="sm"
              className="shrink-0 gap-1.5 text-xs font-medium"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete team
            </Button>
          }
        />
      }
      contentClassName="py-4"
    >
      <p className="text-xs text-muted-foreground">
        Removing this team does not delete user accounts or services. Services owned by this team
        become unassigned until linked to another team.
      </p>
    </SettingsSection>
  );
}

import { redirect } from 'next/navigation';
import { getUserPermissions } from '@/lib/rbac';
import PolicyForm from '@/components/policies/PolicyForm';
import { PageHeader } from '@/components/patterns';
import { ShieldAlert } from 'lucide-react';
import { requirePageAccess } from '@/lib/access/server';

export const metadata = {
  title: 'Create Escalation Policy | OpsKnight',
};

export default async function CreatePolicyPage() {
  await requirePageAccess('/policies/create');
  const permissions = await getUserPermissions();

  if (!permissions.isAdmin) {
    redirect('/policies');
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        eyebrow="Incident response routing"
        title="Create Escalation Policy"
        description="Set up a new policy to manage incident notifications."
        icon={ShieldAlert}
        breadcrumbs={[{ label: 'Escalation Policies', href: '/policies' }, { label: 'Create' }]}
      />

      <div className="w-full rounded-lg border border-border bg-card p-4 shadow-xs sm:p-6">
        <PolicyForm />
      </div>
    </div>
  );
}

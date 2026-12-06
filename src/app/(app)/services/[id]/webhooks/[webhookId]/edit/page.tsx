import prisma from '@/lib/prisma';
import Link from 'next/link';
import DeleteWebhookButton from '@/components/service/DeleteWebhookButton';
import { updateWebhookIntegration, deleteWebhookIntegration } from '../../actions';
import { notFound } from 'next/navigation';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  CardFooter,
} from '@/components/ui/shadcn/card';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { AlertCircle, Save, Webhook } from 'lucide-react';
import Select from '@/components/ui/Select';
import { PageHeader } from '@/components/patterns';
import { assertCanModifyService } from '@/lib/rbac';
import { requirePageAccess } from '@/lib/access/server';

const LISTED_WEBHOOK_TYPES = ['GENERIC', 'GOOGLE_CHAT', 'TEAMS', 'SLACK', 'DISCORD', 'TELEGRAM'];
const WEBHOOK_TYPE_LABELS = new Map<string, string>([
  ['GENERIC', 'Generic Webhook'],
  ['GOOGLE_CHAT', 'Google Chat'],
  ['TEAMS', 'Microsoft Teams'],
  ['SLACK', 'Slack'],
  ['DISCORD', 'Discord'],
  ['TELEGRAM', 'Telegram'],
]);

export default async function EditWebhookPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; webhookId: string }>;
  searchParams?: Promise<{ error?: string }>;
}) {
  await requirePageAccess('/services/[id]/webhooks/[webhookId]/edit');
  const { id, webhookId } = await params;
  await assertCanModifyService(id);
  const resolvedSearchParams = await searchParams;
  const errorCode = resolvedSearchParams?.error;

  const [service, webhook] = await Promise.all([
    prisma.service.findUnique({
      where: { id },
      select: { id: true, name: true },
    }),
    prisma.webhookIntegration.findUnique({
      where: { id: webhookId },
    }),
  ]);

  if (!service || !webhook || webhook.serviceId !== id) {
    notFound();
  }

  const updateWebhookWithIds = updateWebhookIntegration.bind(null, webhookId, id);
  const deleteWebhookWithIds = deleteWebhookIntegration.bind(null, webhookId, id);

  return (
    <div className="w-full space-y-6">
      <PageHeader
        eyebrow="Outbound Notification"
        title="Edit Webhook Integration"
        icon={Webhook}
        description={
          <>
            Update configuration for <strong className="text-foreground">{webhook.name}</strong> on{' '}
            <strong className="text-foreground">{service.name}</strong>
          </>
        }
        breadcrumbs={[
          { label: 'Services', href: '/services' },
          { label: service.name, href: `/services/${id}?tab=settings&section=webhooks` },
          { label: 'Notifications', href: `/services/${id}?tab=settings&section=webhooks` },
          { label: 'Edit Webhook' },
        ]}
      />

      <div className="w-full">
        {errorCode === 'duplicate-webhook' && (
          <Alert variant="destructive" className="mb-6">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>
              A webhook integration with this name already exists. Please choose a unique name.
            </AlertDescription>
          </Alert>
        )}
        {errorCode === 'invalid-url' && (
          <Alert variant="destructive" className="mb-6">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>
              The webhook URL must use HTTPS (unless an admin allows http in System Settings) and
              must not point to a private or internal network address.
            </AlertDescription>
          </Alert>
        )}

        <Card className="rounded-2xl border border-border/80 dark:border-border/60 shadow-2xs">
          <CardHeader className="border-b pb-4 bg-muted/20">
            <CardTitle className="text-sm font-bold">Webhook Configuration</CardTitle>
            <CardDescription className="text-xs">
              Update the details for your webhook integration.
            </CardDescription>
          </CardHeader>

          <form action={updateWebhookWithIds}>
            <CardContent className="space-y-6 pt-6">
              <div className="space-y-2">
                <Label htmlFor="name">
                  Name <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="name"
                  name="name"
                  defaultValue={webhook.name}
                  required
                  placeholder="e.g., Google Chat, Microsoft Teams"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="type">
                  Type <span className="text-destructive">*</span>
                </Label>
                <Select
                  id="type"
                  name="type"
                  defaultValue={webhook.type}
                  fullWidth
                  required
                  options={[
                    ...LISTED_WEBHOOK_TYPES.map(value => ({
                      value,
                      label: WEBHOOK_TYPE_LABELS.get(value) ?? value,
                    })),
                    ...(!LISTED_WEBHOOK_TYPES.includes(webhook.type)
                      ? [{ value: webhook.type, label: webhook.type }]
                      : []),
                  ]}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="url">
                  Webhook URL <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="url"
                  name="url"
                  type="url"
                  defaultValue={webhook.url}
                  required
                  placeholder="https://..."
                  className="font-mono text-sm"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="secret">Secret (Optional)</Label>
                <Input
                  id="secret"
                  name="secret"
                  type="password"
                  defaultValue=""
                  placeholder={
                    webhook.secret
                      ? 'Configured — enter a new value to rotate'
                      : 'HMAC secret for signature verification'
                  }
                />
                <p className="text-xs text-muted-foreground">
                  Leave blank to preserve the configured secret. Stored values are never displayed.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="channel">Channel/Room Name (Optional)</Label>
                <Input
                  id="channel"
                  name="channel"
                  defaultValue={webhook.channel || ''}
                  placeholder="e.g., #incidents, General"
                />
                <p className="text-xs text-muted-foreground">
                  For Telegram, provide the target chat ID.
                </p>
              </div>

              <div className="flex items-center space-x-2 pt-2">
                <input
                  type="checkbox"
                  id="enabled"
                  name="enabled"
                  value="true"
                  defaultChecked={webhook.enabled}
                  className="h-4 w-4 rounded border-ink-300 text-primary focus:ring-primary"
                />
                <Label htmlFor="enabled" className="cursor-pointer font-medium">
                  Enable this integration
                </Label>
              </div>
            </CardContent>

            <CardFooter className="flex justify-between border-t p-6 bg-muted/20">
              <DeleteWebhookButton
                deleteAction={deleteWebhookWithIds}
                redirectTo={`/services/${id}?tab=settings&section=webhooks`}
              />
              <div className="flex gap-2">
                <Button variant="ghost" asChild>
                  <Link href={`/services/${id}?tab=settings&section=webhooks`}>Cancel</Link>
                </Button>
                <Button type="submit">
                  <Save className="mr-2 h-4 w-4" /> Save Changes
                </Button>
              </div>
            </CardFooter>
          </form>
        </Card>
      </div>
    </div>
  );
}

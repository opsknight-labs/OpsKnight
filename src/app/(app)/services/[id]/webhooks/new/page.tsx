import prisma from '@/lib/prisma';
import Link from 'next/link';
import { createWebhookIntegration } from '../actions';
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
import Select from '@/components/ui/Select';
import { PageHeader } from '@/components/patterns';
import { AlertCircle, Webhook } from 'lucide-react';
import { assertCanModifyService } from '@/lib/rbac';
import { requirePageAccess } from '@/lib/access/server';

const WEBHOOK_TYPE_OPTIONS = [
  { value: 'GENERIC', label: 'Generic Webhook' },
  { value: 'GOOGLE_CHAT', label: 'Google Chat' },
  { value: 'TEAMS', label: 'Microsoft Teams' },
  { value: 'SLACK', label: 'Slack' },
  { value: 'DISCORD', label: 'Discord' },
  { value: 'TELEGRAM', label: 'Telegram' },
];

export default async function NewWebhookPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string }>;
}) {
  await requirePageAccess('/services/[id]/webhooks/new');
  const { id } = await params;
  await assertCanModifyService(id);
  const resolvedSearchParams = await searchParams;
  const errorCode = resolvedSearchParams?.error;
  const service = await prisma.service.findUnique({
    where: { id },
    select: { id: true, name: true },
  });

  if (!service) {
    return (
      <div className="w-full py-8">
        <Card className="text-center py-12">
          <CardContent className="flex flex-col items-center justify-center p-6 text-center">
            <h2 className="text-2xl font-bold mb-2">Service Not Found</h2>
            <p className="text-muted-foreground mb-6">
              The service you&apos;re looking for doesn&apos;t exist.
            </p>
            <Button asChild>
              <Link href="/services">Back to Services</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const createWebhookWithId = createWebhookIntegration.bind(null, id);

  return (
    <div className="w-full space-y-6">
      <PageHeader
        eyebrow="Outbound Notification"
        title="Add Webhook Integration"
        icon={Webhook}
        description={
          <>
            Configure real-time incident event delivery to an external webhook for{' '}
            <strong className="text-foreground">{service.name}</strong>
          </>
        }
        breadcrumbs={[
          { label: 'Services', href: '/services' },
          { label: service.name, href: `/services/${id}?tab=settings&section=webhooks` },
          { label: 'Notifications', href: `/services/${id}?tab=settings&section=webhooks` },
          { label: 'Add Webhook' },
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
              Enter the details for your new outbound webhook integration.
            </CardDescription>
          </CardHeader>

          <form action={createWebhookWithId}>
            <CardContent className="space-y-6 pt-6">
              <div className="space-y-2">
                <Label htmlFor="name">
                  Name <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="name"
                  name="name"
                  required
                  placeholder="e.g., Google Chat, Microsoft Teams"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="type">
                  Type <span className="text-destructive">*</span>
                </Label>
                <Select id="type" name="type" options={WEBHOOK_TYPE_OPTIONS} fullWidth required />
                <p className="text-xs text-muted-foreground">
                  Select the webhook service type for proper formatting
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="url">
                  Webhook URL <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="url"
                  name="url"
                  type="url"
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
                  placeholder="HMAC secret for signature verification"
                />
                <p className="text-xs text-muted-foreground">
                  Optional: Secret for HMAC signature verification
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="channel">Channel/Room Name (Optional)</Label>
                <Input id="channel" name="channel" placeholder="e.g., #incidents, General" />
                <p className="text-xs text-muted-foreground">
                  For Telegram, provide the target chat ID.
                </p>
              </div>
            </CardContent>

            <CardFooter className="flex justify-between border-t p-6 bg-muted/20">
              <Button variant="ghost" asChild>
                <Link href={`/services/${id}?tab=settings&section=webhooks`}>Cancel</Link>
              </Button>
              <Button type="submit">Create Webhook</Button>
            </CardFooter>
          </form>
        </Card>
      </div>
    </div>
  );
}

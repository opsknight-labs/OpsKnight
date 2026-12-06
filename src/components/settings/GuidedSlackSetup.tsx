'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/shadcn/card';
import { Badge } from '@/components/ui/shadcn/badge';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { SlackLogo } from '@/components/common/BrandLogos';
import { ExternalLink, Copy, CheckCircle2, ArrowRight, ArrowLeft, Info } from 'lucide-react';
import { notify as toast } from '@/lib/toast';
import SlackManifestCard from '@/components/settings/SlackManifestCard';
import { SLACK_BOT_EVENTS, SLACK_BOT_SCOPES } from '@/lib/slack/app-manifest';

type SetupStep = 1 | 2 | 3;

interface GuidedSlackSetupProps {
  baseUrl?: string;
}

export default function GuidedSlackSetup({ baseUrl: initialBaseUrl }: GuidedSlackSetupProps = {}) {
  const [step, setStep] = useState<SetupStep>(1);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [signingSecret, setSigningSecret] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const router = useRouter();

  const clientOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const baseUrl =
    initialBaseUrl && initialBaseUrl !== 'http://localhost:3000'
      ? initialBaseUrl
      : clientOrigin && !clientOrigin.includes('localhost')
        ? clientOrigin
        : initialBaseUrl || clientOrigin || 'https://yourdomain.com';

  const redirectUri = `${baseUrl}/api/slack/oauth/callback`;

  const handleSave = async () => {
    if (!clientId || !clientSecret || !signingSecret) {
      toast.error('Missing credentials', {
        description: 'Please enter the Client ID, Client Secret and Signing Secret',
      });
      return;
    }

    const trimmedClientId = clientId.trim();
    if (trimmedClientId.startsWith('T') || trimmedClientId.startsWith('A')) {
      toast.error('Invalid Client ID', {
        description:
          "The entered Client ID looks like a Slack Workspace ID ('T...') or App ID ('A...'). Please use the numeric Client ID from App Credentials (e.g. 123456789.987654321).",
      });
      return;
    }

    if (clientSecret.trim() === signingSecret.trim()) {
      toast.error('Identical Secrets Detected', {
        description:
          "Client Secret and Signing Secret are two different values in Slack (under Basic Information > App Credentials). Copying the same secret into both will cause Slack to reject token exchange with 'bad_client_secret'.",
      });
      return;
    }

    setIsSaving(true);
    try {
      const formData = new FormData();
      formData.append('clientId', trimmedClientId);
      formData.append('clientSecret', clientSecret.trim());
      formData.append('signingSecret', signingSecret.trim());
      formData.append('redirectUri', redirectUri);
      formData.append('enabled', 'true');

      const response = await fetch('/api/settings/slack-oauth', {
        method: 'POST',
        body: formData,
      });

      if (response.ok) {
        toast.success('OAuth configuration saved!');
        router.refresh();
        setStep(3);
      } else {
        const error = await response.json();
        toast.error('Failed to save configuration', {
          description: error.error || 'Please check your credentials and try again',
        });
      }
    } catch (error) {
      toast.error('Failed to save configuration', {
        description: error instanceof Error ? error.message : 'Unknown error occurred',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyRedirectUri = () => {
    navigator.clipboard.writeText(redirectUri);
    toast.success('Copied to clipboard!', {
      description: 'Redirect URI has been copied',
    });
  };

  const clientIdLooksWrong = /^[TA]/.test(clientId.trim());
  const secretsIdentical =
    Boolean(clientSecret.trim()) && clientSecret.trim() === signingSecret.trim();

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-lg bg-primary/10">
              <SlackLogo className="h-6 w-6 text-primary" />
            </div>
            <div>
              <CardTitle className="text-xl">Setup Wizard</CardTitle>
              <CardDescription className="mt-1.5">
                Follow these steps to connect your Slack workspace. Takes less than 2 minutes!
              </CardDescription>
            </div>
          </div>
          <Badge variant="secondary">3 Steps</Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {/* Step Indicator */}
        <div className="flex items-center justify-center gap-2">
          {[1, 2, 3].map((s, index) => (
            <div key={s} className="flex items-center">
              <div
                className={`flex items-center justify-center h-8 w-8 rounded-full text-sm font-medium transition-all ${
                  step === s
                    ? 'bg-primary text-primary-foreground ring-4 ring-primary/20'
                    : step > s
                      ? 'bg-primary/20 text-primary'
                      : 'bg-muted text-muted-foreground'
                }`}
              >
                {step > s ? <CheckCircle2 className="h-4 w-4" /> : s}
              </div>
              {index < 2 && (
                <div
                  className={`h-0.5 w-12 mx-2 transition-all ${
                    step > s ? 'bg-primary' : 'bg-muted'
                  }`}
                />
              )}
            </div>
          ))}
        </div>

        {/* Step 1: Create Slack App */}
        {step === 1 && (
          <div className="space-y-6">
            <div className="mb-6 rounded-lg border bg-background p-4">
              <SlackManifestCard baseUrl={baseUrl} />
            </div>

            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <div className="flex items-center justify-center h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs font-medium">
                  1
                </div>
                <h3 className="text-lg font-semibold">Create a Slack App</h3>
              </div>

              <Alert>
                <Info className="h-4 w-4" />
                <AlertDescription>
                  You&apos;ll create a new Slack App in your workspace. This gives OpsKnight
                  permission to send notifications to your channels.
                </AlertDescription>
              </Alert>

              <div className="space-y-4 pl-8">
                <div className="space-y-2">
                  <p className="text-sm">
                    <strong>Step 1:</strong> Click the button below to open Slack API Console
                  </p>
                  <Button asChild variant="outline" className="w-full">
                    <a
                      href="https://api.slack.com/apps?new_app=1"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink className="h-4 w-4 mr-2" />
                      Create New Slack App
                    </a>
                  </Button>
                </div>

                <div className="space-y-2">
                  <p className="text-sm">
                    <strong>Step 2:</strong> Fill in the app details
                  </p>
                  <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
                    <li>
                      App Name: <code className="bg-muted px-1 py-0.5 rounded">OpsKnight</code> (or
                      any name you prefer)
                    </li>
                    <li>Pick Workspace: Select your Slack workspace</li>
                    <li>Click &quot;Create App&quot;</li>
                  </ul>
                </div>

                <Alert variant="default" className="bg-muted/50">
                  <Info className="h-4 w-4" />
                  <AlertDescription>
                    <strong>Tip:</strong> Keep the Slack API tab open - you&apos;ll need it in the
                    next step!
                  </AlertDescription>
                </Alert>
              </div>
            </div>

            <div className="flex justify-end pt-4">
              <Button onClick={() => setStep(2)}>
                I&apos;ve Created the App
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </div>
          </div>
        )}

        {/* Step 2: Configure OAuth */}
        {step === 2 && (
          <div className="space-y-6">
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <div className="flex items-center justify-center h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs font-medium">
                  2
                </div>
                <h3 className="text-lg font-semibold">Configure OAuth & Get Credentials</h3>
              </div>

              {/* 2a: Configure Redirect URL */}
              <div className="space-y-3 pl-8">
                <h4 className="text-sm font-semibold">2a. Configure OAuth Redirect URL</h4>
                <ol className="text-sm text-muted-foreground space-y-2 list-decimal list-inside">
                  <li>
                    In your Slack app, click &quot;OAuth & Permissions&quot; in the left sidebar
                  </li>
                  <li>Scroll to &quot;Redirect URLs&quot; section</li>
                  <li>Click &quot;Add New Redirect URL&quot;</li>
                  <li>Paste this URL and click &quot;Add&quot;:</li>
                </ol>
                <div className="flex gap-2">
                  <Input
                    value={redirectUri}
                    readOnly
                    aria-label="Slack redirect URL"
                    className="font-mono text-sm"
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={handleCopyRedirectUri}
                    aria-label="Copy redirect URL"
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {/* 2b: Add Bot Scopes */}
              <div className="space-y-3 pl-8">
                <h4 className="text-sm font-semibold">2b. Add Bot Token Scopes</h4>
                <p className="text-sm text-muted-foreground">
                  Scroll to &quot;Scopes&quot; → &quot;Bot Token Scopes&quot; and add these:
                </p>
                <div className="flex flex-wrap gap-2">
                  {SLACK_BOT_SCOPES.map(scope => (
                    <Badge key={scope} variant="secondary" size="xs" className="font-mono">
                      {scope}
                    </Badge>
                  ))}
                </div>
                <Alert>
                  <Info className="h-4 w-4" />
                  <AlertDescription>
                    <strong>channels:manage</strong> creates incident war-room channels,{' '}
                    <strong>users:read.email</strong> matches Slack users to OpsKnight accounts so
                    responders are auto-invited, and <strong>reactions:read</strong> plus{' '}
                    <strong>channels:history</strong> capture pinned messages as incident notes. The{' '}
                    <strong>groups:*</strong> scopes add private channel support.{' '}
                    <strong>app_mentions:read</strong> lets Squire answer @OpsKnight mentions, and
                    the optional <strong>chat:write.customize</strong> posts Squire&apos;s messages
                    under its own name and avatar; without it they post as OpsKnight with a Squire
                    header.
                  </AlertDescription>
                </Alert>
              </div>

              {/* 2b-ii: Event Subscriptions */}
              <div className="space-y-3 pl-8">
                <h4 className="text-sm font-semibold">2b-ii. Enable Event Subscriptions</h4>
                <p className="text-sm text-muted-foreground">
                  Open &quot;Event Subscriptions&quot;, turn it on, and set the Request URL:
                </p>
                <Input
                  value={`${baseUrl}/api/slack/events`}
                  readOnly
                  aria-label="Slack events request URL"
                  className="font-mono"
                />
                <p className="text-sm text-muted-foreground">
                  Then under &quot;Subscribe to bot events&quot; add{' '}
                  {SLACK_BOT_EVENTS.map(event => (
                    <Badge key={event} variant="secondary" size="xs" className="mr-1 font-mono">
                      {event}
                    </Badge>
                  ))}
                  (the manifest adds these for you).
                </p>
                <Alert>
                  <Info className="h-4 w-4" />
                  <AlertDescription>
                    Without this, pin reactions to a message will not save it to the incident. This
                    is separate from Interactivity — buttons can work while events do not.
                  </AlertDescription>
                </Alert>
              </div>

              {/* 2c: Copy Credentials */}
              <div className="space-y-3 pl-8">
                <h4 className="text-sm font-semibold">2c. Copy Your Credentials</h4>
                <p className="text-sm text-muted-foreground">
                  Still on &quot;OAuth & Permissions&quot; page, find these at the top:
                </p>

                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="clientId">
                      Client ID{' '}
                      <span className="text-destructive" aria-hidden="true">
                        *
                      </span>
                      <span className="sr-only">(required)</span>
                    </Label>
                    <Input
                      id="clientId"
                      type="text"
                      value={clientId}
                      onChange={e => setClientId(e.target.value)}
                      placeholder="e.g. 123456789012.345678901234"
                      className="font-mono"
                      aria-required="true"
                      aria-invalid={clientIdLooksWrong || undefined}
                      aria-describedby={
                        clientIdLooksWrong ? 'clientId-help clientId-error' : 'clientId-help'
                      }
                    />
                    <p id="clientId-help" className="text-xs text-muted-foreground">
                      Found under Basic Information &gt; App Credentials in your Slack app. Format:{' '}
                      <code className="text-foreground">123456789.987654321</code>. Do not use your
                      Workspace ID (starts with T) or App ID (starts with A).
                    </p>
                    {clientId.trim().startsWith('T') && (
                      <p id="clientId-error" className="text-xs text-destructive font-medium">
                        ⚠️ This looks like a Slack Workspace ID (starts with &apos;T&apos;). Please
                        enter the numeric Client ID from App Credentials.
                      </p>
                    )}
                    {clientId.trim().startsWith('A') && (
                      <p id="clientId-error" className="text-xs text-destructive font-medium">
                        ⚠️ This looks like a Slack App ID (starts with &apos;A&apos;). Please enter
                        the numeric Client ID from App Credentials.
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="clientSecret">
                      Client Secret{' '}
                      <span className="text-destructive" aria-hidden="true">
                        *
                      </span>
                      <span className="sr-only">(required)</span>
                    </Label>
                    <Input
                      id="clientSecret"
                      type="password"
                      value={clientSecret}
                      onChange={e => setClientSecret(e.target.value)}
                      placeholder="Paste Client Secret here"
                      className="font-mono"
                      aria-required="true"
                      aria-describedby="clientSecret-help"
                    />
                    <p id="clientSecret-help" className="text-xs text-muted-foreground">
                      Click &quot;Show&quot; next to Client Secret in Slack, then copy it here
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="signingSecret">
                      Signing Secret{' '}
                      <span className="text-destructive" aria-hidden="true">
                        *
                      </span>
                      <span className="sr-only">(required)</span>
                    </Label>
                    <Input
                      id="signingSecret"
                      type="password"
                      value={signingSecret}
                      onChange={e => setSigningSecret(e.target.value)}
                      placeholder="Paste Signing Secret here"
                      className="font-mono"
                      aria-required="true"
                      aria-invalid={secretsIdentical || undefined}
                      aria-describedby={
                        secretsIdentical
                          ? 'signingSecret-help signingSecret-error'
                          : 'signingSecret-help'
                      }
                    />
                    <p id="signingSecret-help" className="text-xs text-muted-foreground">
                      Same page in Slack, just below Client Secret. Required to verify that slash
                      commands, buttons and events genuinely came from Slack — without it those
                      requests are rejected. Slack never sends this during OAuth, so reconnecting
                      will not fill it in.
                    </p>
                    {secretsIdentical && (
                      <p id="signingSecret-error" className="text-xs text-destructive font-medium">
                        Client Secret and Signing Secret are identical. In Slack under Basic
                        Information &gt; App Credentials, Client Secret and Signing Secret are two
                        distinct keys. Click &quot;Show&quot; next to each to copy their separate
                        values.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4">
              <Button variant="ghost" onClick={() => setStep(1)}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back
              </Button>
              <Button
                onClick={handleSave}
                disabled={
                  !clientId ||
                  !clientSecret ||
                  !signingSecret ||
                  isSaving ||
                  clientId.trim().startsWith('T') ||
                  clientId.trim().startsWith('A') ||
                  clientSecret.trim() === signingSecret.trim()
                }
              >
                {isSaving ? 'Saving...' : 'Save & Continue'}
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </div>
          </div>
        )}

        {/* Step 3: Connect */}
        {step === 3 && (
          <div className="space-y-6 text-center py-8">
            <div className="flex justify-center">
              <div className="p-4 rounded-full bg-status-ok-soft dark:bg-status-ok/15">
                <CheckCircle2 className="h-12 w-12 text-status-ok" aria-hidden="true" />
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-2xl font-semibold">Configuration Saved!</h3>
              <p className="text-muted-foreground">
                Your OAuth credentials have been saved. Now connect your Slack workspace to start
                receiving notifications.
              </p>
            </div>

            <Alert>
              <Info className="h-4 w-4" />
              <AlertDescription>
                You&apos;ll be redirected to Slack to authorize OpsKnight to access your workspace.
              </AlertDescription>
            </Alert>

            <Button size="lg" asChild>
              <a href="/api/slack/oauth">
                <SlackLogo className="h-4 w-4 mr-2" />
                Connect to Slack
              </a>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

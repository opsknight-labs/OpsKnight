'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useCreateIncidentModal } from '@/contexts/IncidentCreationModalContext';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/shadcn/dropdown-menu';
import { Button } from '@/components/ui/shadcn/button';
import {
  Plus,
  Zap,
  FileText,
  Server,
  Boxes,
  Users,
  Calendar,
  Shield,
  Target,
  UserPlus,
  ChevronDown,
  LayoutTemplate,
} from 'lucide-react';
import { Badge } from '@/components/ui/shadcn/badge';
import { useAccess } from '@/components/access/AccessProvider';
import { CAPABILITIES } from '@/lib/authorization';

type QuickAction = {
  label: string;
  href: string;
  description: string;
  icon: React.ReactElement;
  badge?: string;
};

type QuickActionsProps = {
  canCreate?: boolean;
};

export default function QuickActions({ canCreate = true }: QuickActionsProps) {
  const router = useRouter();
  const { openCreateIncident } = useCreateIncidentModal();
  const { snapshot: access, capabilities } = useAccess();
  const canManageAdmin = !access || capabilities.has(CAPABILITIES.ADMIN_MANAGE);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const handleOpen = () => setOpen(prev => !prev);
    window.addEventListener('openQuickCreate', handleOpen);
    return () => window.removeEventListener('openQuickCreate', handleOpen);
  }, []);

  if (!canCreate) {
    return null;
  }

  const incidentActions: QuickAction[] = [
    {
      label: 'New Incident',
      href: '/incidents/create',
      description: 'Trigger a new incident response',
      icon: <Zap className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />,
    },
    {
      label: 'New Template',
      href: '/incidents/templates/create',
      description: 'Create incident template',
      icon: <LayoutTemplate className="h-3.5 w-3.5" />,
    },
    {
      label: 'New Postmortem',
      href: '/postmortems/create',
      description: 'Create retrospective report',
      icon: <FileText className="h-3.5 w-3.5" />,
    },
  ];

  const workspaceActions: QuickAction[] = [
    {
      label: 'New Service',
      href: '/services?create=1',
      description: 'Register a microservice',
      icon: <Server className="h-3.5 w-3.5" />,
    },
    {
      label: 'New Business Service',
      href: '/services/business/new',
      description: 'Group customer capabilities',
      icon: <Boxes className="h-3.5 w-3.5" />,
    },
    {
      label: 'New Team',
      href: '/teams?create=1',
      description: 'Create a response team',
      icon: <Users className="h-3.5 w-3.5" />,
    },
    {
      label: 'New Schedule',
      href: '/schedules?create=1',
      description: 'Set up on-call rotation',
      icon: <Calendar className="h-3.5 w-3.5" />,
    },
    ...(canManageAdmin
      ? [
          {
            label: 'New Policy',
            href: '/policies?create=1',
            description: 'Define escalation rules',
            icon: <Shield className="h-3.5 w-3.5" />,
            badge: 'Admin',
          },
          {
            label: 'New Objective',
            href: '/settings/service-objectives?create=1',
            description: 'Track uptime or latency SLO',
            icon: <Target className="h-3.5 w-3.5" />,
            badge: 'Admin',
          },
          {
            label: 'Invite User',
            href: '/users?create=1',
            description: 'Add a responder or admin',
            icon: <UserPlus className="h-3.5 w-3.5" />,
            badge: 'Admin',
          },
        ]
      : []),
  ];

  const renderActionItem = (action: QuickAction) => (
    <DropdownMenuItem
      key={action.href}
      className="group/item flex items-start gap-2.5 rounded-lg px-2 py-1 cursor-pointer"
      onClick={() => {
        if (action.label === 'New Incident') {
          openCreateIncident();
        } else {
          router.push(action.href);
        }
      }}
    >
      <span className="mt-0.5 flex shrink-0 items-center justify-center text-muted-foreground transition-colors group-hover/item:text-foreground">
        {action.icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-1.5 text-xs font-medium leading-tight text-foreground">
          <span className="truncate">{action.label}</span>
          {action.badge && (
            <Badge
              variant="neutral"
              size="xs"
              className="ml-auto shrink-0 uppercase text-2xs px-1.5 py-0"
            >
              {action.badge}
            </Badge>
          )}
        </span>
        <span className="truncate text-xs leading-tight text-muted-foreground">
          {action.description}
        </span>
      </span>
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="default"
          aria-label="Create new"
          className="group h-8 w-8 sm:w-auto sm:px-2 md:px-3 gap-1 md:gap-1.5 font-medium text-xs rounded-lg shadow-2xs transition-colors duration-150 bg-white/[0.1] hover:bg-white/[0.17] data-[state=open]:bg-white/[0.18] data-[state=open]:border-white/[0.26] text-zinc-100 border border-white/[0.16] hover:border-white/[0.24] focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:ring-offset-0 select-none cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5 stroke-[2.25] shrink-0" />
          <span className="hidden md:inline tracking-tight">Create</span>
          <ChevronDown className="hidden sm:inline h-3 w-3 opacity-75 transition-transform duration-150 group-data-[state=open]:rotate-180" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="z-1035 w-72 max-h-[min(78vh,460px)] overflow-y-auto rounded-xl border border-border/90 p-1.5 shadow-lg"
      >
        <div className="flex items-center justify-between px-2 pt-0.5 pb-0.5">
          <DropdownMenuLabel className="p-0 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            Incident Response
          </DropdownMenuLabel>
          <kbd
            title="Press C to toggle Create menu"
            className="rounded border border-border/80 bg-muted/60 px-1 py-0.5 font-mono text-2xs leading-none text-muted-foreground"
          >
            C
          </kbd>
        </div>
        <div className="space-y-0.5 py-0.5">{incidentActions.map(renderActionItem)}</div>
        <DropdownMenuSeparator className="my-1" />
        <DropdownMenuLabel className="px-2 pt-0.5 pb-0.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          Catalog &amp; On-Call
        </DropdownMenuLabel>
        <div className="space-y-0.5 py-0.5">{workspaceActions.map(renderActionItem)}</div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

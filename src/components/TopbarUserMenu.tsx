'use client';

import { useRouter } from 'next/navigation';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/shadcn/avatar';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import UserAvatar from '@/components/UserAvatar';
import {
  Settings,
  LogOut,
  User,
  KeyRound,
  ShieldCheck,
  Keyboard,
  HelpCircle,
  ChevronDown,
} from 'lucide-react';
import { useUserAvatarSafe } from '@/hooks/useUserAvatar';
import Link from 'next/link';
import AppearanceControl from '@/components/theme/AppearanceControl';

type Props = {
  name: string | null;
  email: string | null;
  role: string | null;
  avatarUrl: string | null;
  gender: string | null;
  userId: string;
  legalNotice?: React.ReactNode;
};

export default function TopbarUserMenu({
  name,
  email,
  role,
  avatarUrl,
  gender,
  userId,
  legalNotice,
}: Props) {
  const router = useRouter();
  const finalAvatarUrl = useUserAvatarSafe(userId, gender, name || email || 'User', avatarUrl);
  const fullName = name || 'User';
  const shortName = (name || email?.split('@')[0] || 'Account').trim().split(/\s+/)[0];
  const initials = (name || email || 'U').slice(0, 2).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label={name ? `${name} account menu` : 'Account menu'}
          className="group h-8 rounded-full lg:rounded-lg pl-1 pr-1.5 lg:pl-1.5 lg:pr-2 gap-1.5 border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] hover:border-white/[0.22] data-[state=open]:bg-white/[0.12] data-[state=open]:border-white/[0.26] text-zinc-200 hover:text-white transition-colors focus-visible:ring-1 focus-visible:ring-white/35 focus-visible:ring-offset-0 cursor-pointer"
        >
          <Avatar className="h-6 w-6 shrink-0 rounded-full border border-white/[0.14]">
            <AvatarImage
              src={finalAvatarUrl}
              alt={fullName}
              className="object-cover h-full w-full"
            />
            <AvatarFallback className="flex items-center justify-center h-full w-full bg-zinc-800 text-zinc-200 font-semibold text-[10px]">
              {initials}
            </AvatarFallback>
          </Avatar>
          <span
            aria-hidden="true"
            className="hidden lg:inline max-w-[6.5rem] truncate text-xs font-medium tracking-tight"
          >
            {shortName}
          </span>
          <ChevronDown
            className="h-3 w-3 shrink-0 text-zinc-400 group-hover:text-zinc-200 transition-transform duration-150 group-data-[state=open]:rotate-180"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="z-1050 w-64 max-h-[min(78vh,460px)] overflow-y-auto rounded-xl border border-border/90 p-1.5 shadow-lg"
        align="end"
        sideOffset={6}
      >
        <div className="flex items-center gap-2.5 px-2 py-1.5">
          <UserAvatar
            userId={userId}
            avatarUrl={finalAvatarUrl}
            name={name}
            gender={gender}
            size="sm"
            className="shrink-0 ring-1 ring-border/70"
            aria-hidden
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold tracking-tight text-foreground leading-tight">
              <span className="truncate">{fullName}</span>
              {role && (
                <Badge
                  variant="neutral"
                  size="xs"
                  className="shrink-0 uppercase text-[9px] px-1.5 py-0"
                >
                  {role}
                </Badge>
              )}
            </div>
            <p
              className="truncate text-[11px] text-muted-foreground leading-snug"
              title={email ?? undefined}
            >
              {email}
            </p>
          </div>
        </div>
        <DropdownMenuSeparator className="my-1" />
        <DropdownMenuGroup className="space-y-0.5">
          <DropdownMenuItem
            asChild
            className="group/row flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium cursor-pointer"
          >
            <Link href="/settings/profile">
              <User className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover/row:text-foreground" />
              <span className="flex-1">My Profile</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            asChild
            className="group/row flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium cursor-pointer"
          >
            <Link href="/settings/security">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover/row:text-foreground" />
              <span className="flex-1">Security &amp; Sessions</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            asChild
            className="group/row flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium cursor-pointer"
          >
            <Link href="/settings/access">
              <KeyRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover/row:text-foreground" />
              <span className="flex-1">My Access</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            asChild
            className="group/row flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium cursor-pointer"
          >
            <Link href="/settings">
              <Settings className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover/row:text-foreground" />
              <span className="flex-1">Settings</span>
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="my-1" />
        <div className="px-1 py-0.5">
          <DropdownMenuLabel className="px-1 pt-0 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Appearance
          </DropdownMenuLabel>
          <AppearanceControl size="sm" optionClassName="min-h-7 gap-1 px-1.5 text-[11px]" />
        </div>
        <DropdownMenuSeparator className="my-1" />
        <DropdownMenuGroup className="space-y-0.5">
          <DropdownMenuItem
            className="group/row flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium cursor-pointer"
            onClick={() => window.dispatchEvent(new CustomEvent('toggleKeyboardShortcuts'))}
          >
            <Keyboard className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover/row:text-foreground" />
            <span className="flex-1">Keyboard Shortcuts</span>
            <kbd className="rounded border border-border/80 bg-muted/60 px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
              ?
            </kbd>
          </DropdownMenuItem>
          <DropdownMenuItem
            asChild
            className="group/row flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium cursor-pointer"
          >
            <Link href="/help">
              <HelpCircle className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover/row:text-foreground" />
              <span className="flex-1">Help &amp; Documentation</span>
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="my-1" />
        <DropdownMenuItem
          onClick={() => router.push('/auth/signout')}
          className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 focus:bg-rose-500/10 focus:text-rose-600 dark:focus:text-rose-400 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">Sign Out</span>
        </DropdownMenuItem>
        {legalNotice && (
          <div className="mt-1 flex items-center justify-center border-t border-border/50 px-2 pt-1.5 pb-0.5 text-2xs text-muted-foreground">
            {legalNotice}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

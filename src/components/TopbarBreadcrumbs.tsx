'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment } from 'react';
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbSeparator,
  BreadcrumbPage,
  BreadcrumbEllipsis,
} from '@/components/ui/shadcn/breadcrumb';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { cn } from '@/lib/utils';
import TruncatedText from '@/components/patterns/TruncatedText';
import { useBreadcrumbOverride } from '@/components/navigation/BreadcrumbLabelContext';

const ACRONYMS = new Set(['ai', 'api', 'sso', 'mcp', 'scim', 'sla', 'slo']);
/** Segments whose page has a different name from its URL (the /reports hub is labelled Analytics). */
const SEGMENT_LABELS = new Map([['reports', 'Analytics']]);

export default function TopbarBreadcrumbs({
  hideInSettings = false,
  showDivider = false,
}: {
  hideInSettings?: boolean;
  showDivider?: boolean;
} = {}) {
  const pathname = usePathname();
  const titleOverride = useBreadcrumbOverride(pathname);

  // Don't show breadcrumbs on home page or Settings subpages (which render their own breadcrumb bar)
  if (!pathname || pathname === '/' || (hideInSettings && pathname.startsWith('/settings/'))) {
    return null;
  }

  const segments = pathname.split('/').filter(Boolean);

  const breadcrumbs = segments.map((segment, index) => {
    const href = '/' + segments.slice(0, index + 1).join('/');
    const rawIsId =
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
        segment
      ) ||
      (segment.length >= 20 && /^[a-zA-Z0-9_-]+$/.test(segment)) ||
      /^c[a-z0-9]{16,}$/i.test(segment);
    const isLast = index === segments.length - 1;
    const isId = isLast && rawIsId && titleOverride ? false : rawIsId;

    const label =
      isLast && rawIsId && titleOverride
        ? titleOverride
        : isId
          ? segment
          : (SEGMENT_LABELS.get(segment) ?? segment)
              .split('-')
              .map(word =>
                ACRONYMS.has(word)
                  ? word.toUpperCase()
                  : word.charAt(0).toUpperCase() + word.slice(1)
              )
              .join(' ');

    return {
      href,
      label,
      isId,
      isLast,
    };
  });

  return (
    <div className="hidden md:flex items-center min-w-0">
      {showDivider && (
        <span aria-hidden="true" className="mx-1.5 h-4 w-px shrink-0 bg-white/[0.1]" />
      )}
      <Breadcrumb className="flex min-w-0">
        <BreadcrumbList className="flex-nowrap whitespace-nowrap text-xs text-zinc-400 gap-1">
          <BreadcrumbItem>
            <BreadcrumbLink
              asChild
              className="text-zinc-400 hover:text-zinc-100 transition-colors text-xs font-medium"
            >
              <Link href="/">Home</Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          {breadcrumbs.length > 2 ? (
            <>
              <Fragment>
                <BreadcrumbSeparator className="text-zinc-600 [&>svg]:size-3" />
                <BreadcrumbItem>
                  <DropdownMenu>
                    <DropdownMenuTrigger className="flex items-center gap-1 text-zinc-400 hover:text-zinc-100 transition-colors">
                      <BreadcrumbEllipsis className="h-4 w-4 text-zinc-400 hover:text-zinc-100" />
                      <span className="sr-only">Toggle menu</span>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {breadcrumbs.slice(0, -2).map(breadcrumb => (
                        <DropdownMenuItem key={breadcrumb.href} asChild>
                          <Link href={breadcrumb.href} className="min-w-0 max-w-60 no-underline">
                            <TruncatedText text={breadcrumb.label} side="right" />
                          </Link>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </BreadcrumbItem>
              </Fragment>
              {breadcrumbs.slice(-2).map(breadcrumb => (
                <Fragment key={breadcrumb.href}>
                  <BreadcrumbSeparator className="text-zinc-600 [&>svg]:size-3" />
                  <BreadcrumbItem>
                    {breadcrumb.isLast ? (
                      <BreadcrumbPage
                        className={cn(
                          'text-zinc-100 font-medium text-xs max-w-[240px]',
                          breadcrumb.isId &&
                            'font-mono text-[11px] font-normal px-1.5 py-0.5 rounded bg-zinc-800/90 border border-zinc-700/70 text-zinc-200 tracking-tight'
                        )}
                      >
                        <TruncatedText text={breadcrumb.label} side="bottom" />
                      </BreadcrumbPage>
                    ) : (
                      <BreadcrumbLink
                        asChild
                        className={cn(
                          'text-zinc-400 hover:text-zinc-100 transition-colors text-xs font-medium max-w-[180px]',
                          breadcrumb.isId &&
                            'font-mono text-[11px] px-1.5 py-0.5 rounded bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 hover:text-zinc-100'
                        )}
                      >
                        <Link href={breadcrumb.href} className="inline-flex min-w-0">
                          <TruncatedText text={breadcrumb.label} side="bottom" />
                        </Link>
                      </BreadcrumbLink>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              ))}
            </>
          ) : (
            breadcrumbs.map(breadcrumb => (
              <Fragment key={breadcrumb.href}>
                <BreadcrumbSeparator className="text-zinc-600 [&>svg]:size-3" />
                <BreadcrumbItem>
                  {breadcrumb.isLast ? (
                    <BreadcrumbPage
                      className={cn(
                        'text-zinc-100 font-medium text-xs max-w-[240px]',
                        breadcrumb.isId &&
                          'font-mono text-[11px] font-normal px-1.5 py-0.5 rounded bg-zinc-800/90 border border-zinc-700/70 text-zinc-200 tracking-tight'
                      )}
                    >
                      <TruncatedText text={breadcrumb.label} side="bottom" />
                    </BreadcrumbPage>
                  ) : (
                    <BreadcrumbLink
                      asChild
                      className={cn(
                        'text-zinc-400 hover:text-zinc-100 transition-colors text-xs font-medium max-w-[180px]',
                        breadcrumb.isId &&
                          'font-mono text-[11px] px-1.5 py-0.5 rounded bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 hover:text-zinc-100'
                      )}
                    >
                      <Link href={breadcrumb.href} className="inline-flex min-w-0">
                        <TruncatedText text={breadcrumb.label} side="bottom" />
                      </Link>
                    </BreadcrumbLink>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))
          )}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
}

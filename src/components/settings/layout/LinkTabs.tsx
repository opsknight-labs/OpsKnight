'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  underlineTabItemClass,
  underlineTabListClass,
  underlineTabNavClass,
} from '@/components/ui/underline-tab-styles';
import { cn } from '@/lib/utils';

export type LinkTabItem = { href: string; label: string; icon?: ReactNode };

const iconSlot = 'flex shrink-0 items-center [&_svg]:h-4 [&_svg]:w-4';

/**
 * Navigation that looks and behaves like `DetailTabs` but moves between URLs (pages or `#section`
 * anchors): single horizontal scrollable strip on small viewports, wraps cleanly from `md` up.
 * Links stay real links, work without JavaScript, and keep `aria-current`.
 */
export function LinkTabs({
  items,
  activeHref,
  label,
  compact = false,
  className,
}: {
  items: readonly LinkTabItem[];
  activeHref: string | null;
  /** Names the navigation landmark. */
  label: string;
  compact?: boolean;
  className?: string;
}) {
  const current = items.find(item => item.href === activeHref) ?? items[0];
  const activeLinkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const el = activeLinkRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'auto', inline: 'center', block: 'nearest' });
    }
  }, [activeHref]);

  if (!current) return null;
  const currentValue = (href: string) =>
    href !== activeHref ? undefined : href.startsWith('#') ? 'location' : 'page';
  return (
    <nav aria-label={label} className={cn('min-w-0 w-full', className)}>
      <div className={underlineTabNavClass}>
        <ul className={underlineTabListClass}>
          {items.map(item => {
            const active = item.href === activeHref;
            return (
              <li key={item.href} className="flex flex-1 shrink-0 p-0">
                <Link
                  ref={active ? activeLinkRef : undefined}
                  href={item.href}
                  aria-current={currentValue(item.href)}
                  className={cn(
                    underlineTabItemClass(active, { compact }),
                    compact ? 'min-h-11 gap-1.5 md:min-h-9' : 'min-h-11 gap-2 md:min-h-10',
                    'rounded-none'
                  )}
                >
                  {item.icon && (
                    <span
                      className={cn(
                        iconSlot,
                        active
                          ? 'text-primary'
                          : 'text-muted-foreground group-hover:text-foreground'
                      )}
                      aria-hidden="true"
                    >
                      {item.icon}
                    </span>
                  )}
                  <span>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

/**
 * Sticky "On this page" bar for a page of anchored sections. The active link follows the section in
 * view; without IntersectionObserver (or before anything scrolls) the first section is active.
 */
export function SectionLinkTabs({
  sections,
}: {
  sections: readonly { id: string; label: string }[];
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const ids = sections.map(section => section.id).join(' ');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const targets = ids
      .split(' ')
      .map(id => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (targets.length === 0) return;
    // A section counts as current while it crosses the band just under the sticky bar.
    const observer = new IntersectionObserver(
      entries => {
        const hit = entries.find(entry => entry.isIntersecting);
        if (hit) setActiveId(hit.target.id);
      },
      { rootMargin: '-20% 0px -70% 0px' }
    );
    targets.forEach(target => observer.observe(target));
    return () => observer.disconnect();
  }, [ids]);

  return (
    <div className="sticky top-0 z-20 -mx-1 bg-background/95 px-1 pt-1 backdrop-blur-sm supports-backdrop-filter:bg-background/85">
      <LinkTabs
        compact
        label="On this page"
        items={sections.map(section => ({ href: `#${section.id}`, label: section.label }))}
        activeHref={`#${activeId ?? sections[0]?.id ?? ''}`}
      />
    </div>
  );
}

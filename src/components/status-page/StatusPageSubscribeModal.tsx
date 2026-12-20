'use client';

import { useEffect, useRef } from 'react';
import StatusPageSubscribe from './StatusPageSubscribe';

interface StatusPageSubscribeModalProps {
  open: boolean;
  statusPageId: string;
  webhookSlug?: string | null;
  subscribeSlug?: string | null;
  channels?: readonly string[] | null;
  services: Array<{ id: string; name: string; kind?: 'service' | 'business' }>;
  rssHref?: string | null;
  apiHref?: string | null;
  onClose: () => void;
  initialSelectedId?: string | null;
}

export default function StatusPageSubscribeModal({
  open,
  statusPageId,
  webhookSlug,
  subscribeSlug,
  channels,
  services,
  rssHref,
  apiHref,
  onClose,
  initialSelectedId,
}: StatusPageSubscribeModalProps) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  // The parent passes a fresh onClose each render (and auto-refresh re-renders it); keeping it in a
  // ref stops the effect below from re-running, which re-focused the email field and lost the trigger.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    // Remember trigger for focus-return on close.
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    const dialog = dialogRef.current;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Initial focus: email field first, otherwise first focusable.
    const frame = requestAnimationFrame(() => {
      if (!dialog) return;
      const email = dialog.querySelector<HTMLInputElement>('input[type="email"]');
      if (email) {
        email.focus();
        return;
      }
      const fallback = dialog.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      fallback?.focus();
    });

    const getFocusable = (): HTMLElement[] => {
      if (!dialog) return [];
      const nodes = dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      // Keep visibly focusable candidates; getClientRects filters display:none/hidden subtrees.
      return Array.from(nodes).filter(
        el =>
          !el.hasAttribute('hidden') &&
          el.getAttribute('aria-hidden') !== 'true' &&
          el.getClientRects().length > 0
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !dialog) return;
      const focusable = getFocusable();
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      const toFocus = previousFocusRef.current;
      if (toFocus && typeof toFocus.focus === 'function' && document.contains(toFocus)) {
        // Defer so the unmount doesn't steal focus back.
        requestAnimationFrame(() => toFocus.focus());
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="status-subscribe-overlay"
      ref={backdropRef}
      onClick={e => {
        if (e.target === backdropRef.current) onClose();
      }}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className="status-subscribe-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="subscribe-modal-heading"
      >
        <div className="status-subscribe-modal__head">
          <div className="status-subscribe-modal__headcopy">
            <h2 id="subscribe-modal-heading" className="status-subscribe-modal__title">
              Subscribe to Updates
            </h2>
            <p className="status-subscribe-modal__subtitle">
              Receive real-time notifications for active incidents and scheduled maintenance.
            </p>
          </div>
          <button
            type="button"
            className="status-subscribe-modal__close"
            onClick={onClose}
            aria-label="Close dialog"
            title="Close dialog"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div className="status-subscribe-modal__body">
          <StatusPageSubscribe
            statusPageId={statusPageId}
            webhookSlug={webhookSlug}
            subscribeSlug={subscribeSlug}
            channels={channels}
            services={services}
            initialSelectedId={initialSelectedId}
            variant="modal"
            rssHref={rssHref}
            apiHref={apiHref}
            onSuccess={() => {
              // Keep modal open to show success; user can dismiss via Done/Escape/overlay
            }}
            onClose={onClose}
          />
        </div>
      </div>
    </div>
  );
}

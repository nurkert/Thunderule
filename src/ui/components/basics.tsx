/**
 * Small building blocks shared by all views: the rule sentence, switch,
 * badges, popover, menu, confirmation dialog, toasts and empty states.
 */
import type { ComponentChildren, JSX } from 'preact';
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Segment } from '../../shared/describe';
import { describeRule } from '../../shared/describe';
import type { Rule } from '../../shared/model';
import { phrases, t } from '../i18n';
import { dismissToast } from '../state/actions';
import { tagName, toasts } from '../state/store';
import type { Toast } from '../state/store';
import { Icon } from './Icon';
import type { IconName } from './Icon';

// ---------------------------------------------------------------------------
// Rule sentence
// ---------------------------------------------------------------------------

export function Segments({ segments }: { segments: Segment[] }): JSX.Element {
  return (
    <>
      {segments.map((segment, i) => {
        switch (segment.kind) {
          case 'value':
            return <code key={i}>{segment.text}</code>;
          case 'kw':
            return (
              <span key={i} class="s-kw">
                {segment.text}
              </span>
            );
          case 'verb':
            return (
              <b key={i} class="s-verb">
                {segment.text}
              </b>
            );
          case 'dest':
            return (
              <span key={i} class="s-dest">
                {segment.text}
              </span>
            );
          case 'danger':
            return (
              <b key={i} class="s-danger">
                {segment.text}
              </b>
            );
          case 'missing':
            return (
              <span key={i} class="s-missing">
                {segment.text}
              </span>
            );
          default:
            return <span key={i}>{segment.text}</span>;
        }
      })}
    </>
  );
}

export function describe(rule: Rule, maxTerms?: number): Segment[] {
  return describeRule(rule, phrases, { tagName, maxTerms });
}

export function RuleSentence(props: {
  rule: Rule;
  maxTerms?: number;
  class?: string;
}): JSX.Element {
  return (
    <p class={`sentence ${props.class ?? ''}`}>
      <Segments segments={describe(props.rule, props.maxTerms)} />
    </p>
  );
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

export function Switch(props: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  tabIndex?: number;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      class="switch"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      tabIndex={props.tabIndex}
      onClick={(event) => {
        event.stopPropagation();
        props.onChange(!props.checked);
      }}
    />
  );
}

export type BadgeTone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger' | 'outline';

export function Badge(props: {
  tone?: BadgeTone;
  icon?: IconName;
  title?: string;
  children: ComponentChildren;
}): JSX.Element {
  return (
    <span class={`badge badge--${props.tone ?? 'neutral'}`} title={props.title}>
      {props.icon && <Icon name={props.icon} size={12} />}
      {props.children}
    </span>
  );
}

export function IconButton(props: {
  icon: IconName;
  label: string;
  onClick?: (event: MouseEvent) => void;
  class?: string;
  disabled?: boolean;
  pressed?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      class={`icon-btn ${props.class ?? ''}`}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Icon name={props.icon} />
    </button>
  );
}

export function Notice(props: {
  tone: 'info' | 'warn' | 'danger' | 'ok';
  icon?: IconName;
  children: ComponentChildren;
  actions?: ComponentChildren;
}): JSX.Element {
  const icon =
    props.icon ?? (props.tone === 'ok' ? 'check' : props.tone === 'info' ? 'info' : 'warning');
  return (
    <div class={`notice notice--${props.tone}`} role={props.tone === 'danger' ? 'alert' : 'note'}>
      <Icon name={icon} />
      <div class="notice__body">{props.children}</div>
      {props.actions && <div class="notice__actions">{props.actions}</div>}
    </div>
  );
}

export function EmptyState(props: {
  title: string;
  children?: ComponentChildren;
  actions?: ComponentChildren;
}): JSX.Element {
  return (
    <div class="empty">
      <h2>{props.title}</h2>
      {props.children && <p>{props.children}</p>}
      {props.actions && <div class="empty__actions">{props.actions}</div>}
    </div>
  );
}

/** Explains a keyboard shortcut next to a label. */
export function Kbd({ children }: { children: ComponentChildren }): JSX.Element {
  return <kbd class="kbd">{children}</kbd>;
}

// ---------------------------------------------------------------------------
// Popover and menu
// ---------------------------------------------------------------------------

/**
 * A panel anchored below (or above) the element that opened it. Closes on
 * Escape, on outside clicks and when focus leaves.
 */
export function Popover(props: {
  anchor: HTMLElement | null;
  onClose: () => void;
  class?: string;
  width?: number;
  children: ComponentChildren;
}): JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<Record<string, string>>({ opacity: '0' });

  useLayoutEffect(() => {
    const anchor = props.anchor;
    const panel = ref.current;
    if (!anchor || !panel) {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const width = Math.max(props.width ?? rect.width, rect.width);
    const height = panel.offsetHeight;
    const below = window.innerHeight - rect.bottom;
    const above = rect.top;
    const openUp = below < Math.min(height, 320) + 12 && above > below;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setStyle({
      left: `${left}px`,
      width: `${width}px`,
      maxHeight: `${Math.max(160, (openUp ? above : below) - 16)}px`,
      ...(openUp
        ? { bottom: `${window.innerHeight - rect.top + 4}px` }
        : { top: `${rect.bottom + 4}px` }),
    });
  }, [props.anchor, props.width]);

  useEffect(() => {
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !props.anchor?.contains(target)) {
        props.onClose();
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        props.onClose();
        props.anchor?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [props.anchor, props.onClose]);

  if (!props.anchor) {
    return null;
  }
  return (
    <div ref={ref} class={`popover ${props.class ?? ''}`} style={style}>
      {props.children}
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  /** Draws a separator above this item. */
  separated?: boolean;
  run: () => void;
}

/** A button that opens a menu of actions; arrow keys move, Enter runs. */
export function MenuButton(props: {
  label: string;
  icon?: IconName;
  items: MenuItem[];
  class?: string;
  text?: string;
  tabIndex?: number;
}): JSX.Element {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      list.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    }
  }, [open]);

  const onKeyDown = (event: KeyboardEvent): void => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        class={props.text ? `btn ${props.class ?? ''}` : `icon-btn ${props.class ?? ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        tabIndex={props.tabIndex}
        aria-label={props.text ? undefined : props.label}
        title={props.text ? undefined : props.label}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        {props.icon && <Icon name={props.icon} />}
        {props.text}
      </button>
      {open && (
        <Popover anchor={button.current} onClose={() => setOpen(false)} width={220} class="menu">
          <div ref={list} role="menu" aria-label={props.label} onKeyDown={onKeyDown}>
            {props.items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                class={`menu__item${item.danger ? ' menu__item--danger' : ''}${item.separated ? ' menu__item--separated' : ''}`}
                disabled={item.disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  setOpen(false);
                  button.current?.focus();
                  item.run();
                }}
              >
                {item.icon && <Icon name={item.icon} />}
                {item.label}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Confirmation dialog
// ---------------------------------------------------------------------------

/**
 * Puts keyboard focus back where it was before a dialog opened. The dialogs
 * here are unmounted rather than closed, so the browser does not do it.
 */
export function restoreFocus(opener: HTMLElement | null): void {
  queueMicrotask(() => {
    const target = opener?.isConnected ? opener : document.querySelector<HTMLElement>('#main');
    target?.focus();
  });
}

export interface ConfirmOptions {
  title: string;
  body?: ComponentChildren;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  /** Keeps the confirm button disabled for a moment, against reflex clicks. */
  delayMs?: number;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (confirmed: boolean) => void;
}

const pendingConfirm = signal<PendingConfirm | null>(null);

/** Asks the user to confirm; resolves to false when dismissed. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  pendingConfirm.value?.resolve(false);
  return new Promise((resolve) => {
    pendingConfirm.value = { ...options, resolve };
  });
}

export function ConfirmHost(): JSX.Element | null {
  const pending = pendingConfirm.value;
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [armed, setArmed] = useState(true);

  useEffect(() => {
    if (!pending) {
      return;
    }
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      opener.current = document.activeElement as HTMLElement | null;
      dialog.showModal();
    }
    setArmed(!pending.delayMs);
    if (!pending.delayMs) {
      return;
    }
    const timer = setTimeout(() => setArmed(true), pending.delayMs);
    return () => clearTimeout(timer);
  }, [pending]);

  if (!pending) {
    return null;
  }
  const close = (confirmed: boolean): void => {
    pendingConfirm.value = null;
    restoreFocus(opener.current);
    pending.resolve(confirmed);
  };
  return (
    <dialog
      ref={ref}
      class="dialog"
      aria-labelledby="confirm-title"
      onCancel={(event) => {
        event.preventDefault();
        close(false);
      }}
    >
      <h2 id="confirm-title">{pending.title}</h2>
      {pending.body && <div class="dialog__body">{pending.body}</div>}
      <div class="dialog__actions">
        {/* The safe choice comes first in the DOM and receives focus. */}
        <button type="button" class="btn" autofocus onClick={() => close(false)}>
          {pending.cancelLabel ?? t('cancel')}
        </button>
        <button
          type="button"
          class={`btn ${pending.danger ? 'btn--danger' : 'btn--primary'}`}
          disabled={!armed}
          onClick={() => close(true)}
        >
          {pending.confirmLabel}
        </button>
      </div>
    </dialog>
  );
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

function ToastItem({ toast }: { toast: Toast }): JSX.Element {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) {
      return;
    }
    const timer = setTimeout(() => dismissToast(toast.id), toast.timeout);
    return () => clearTimeout(timer);
  }, [paused, toast.id, toast.timeout]);

  return (
    <div
      class={`toast toast--${toast.tone}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusIn={() => setPaused(true)}
      onFocusOut={() => setPaused(false)}
    >
      <span class="toast__text">{toast.text}</span>
      {toast.actions.map((action) => (
        <button
          key={action.label}
          type="button"
          class="btn btn--small"
          onClick={() => {
            dismissToast(toast.id);
            void action.run();
          }}
        >
          {action.label}
        </button>
      ))}
      <IconButton icon="close" label={t('dismiss')} onClick={() => dismissToast(toast.id)} />
    </div>
  );
}

export function ToastHost(): JSX.Element {
  useEffect(() => {
    // Ctrl+Z takes back the newest action that offers "undo", from anywhere.
    const onKey = (event: KeyboardEvent): void => {
      const element = event.target as HTMLElement | null;
      const typing = !!element && ['INPUT', 'TEXTAREA'].includes(element.tagName);
      if (typing || !(event.ctrlKey || event.metaKey) || event.key !== 'z') {
        return;
      }
      const newest = [...toasts.value].reverse().find((entry) => entry.actions.some((a) => a.undo));
      const action = newest?.actions.find((a) => a.undo);
      if (newest && action) {
        event.preventDefault();
        dismissToast(newest.id);
        void action.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div class="toasts" role="region" aria-label={t('notifications')}>
      {toasts.value.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

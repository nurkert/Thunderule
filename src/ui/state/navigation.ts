/**
 * Hash-based navigation between the views, plus the helpers that open the
 * editor with a prepared draft.
 */
import { signal } from '@preact/signals';
import type { Expiry } from '../../shared/expiry';
import { emptyRule, targetOf, toRule } from '../../shared/model';
import type { FolderRef, Rule, StoredRule } from '../../shared/model';
import { draft, expiryOf, inboxOf, projectOf } from './store';

export const VIEWS = ['cleanup', 'rules', 'selection', 'log', 'settings', 'editor'] as const;
export type View = (typeof VIEWS)[number];

function parse(): View {
  const name = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return (VIEWS as readonly string[]).includes(name ?? '') ? (name as View) : 'rules';
}

export const route = signal<View>(parse());

/**
 * A view with unsaved work registers a guard; navigation waits for it and is
 * abandoned when it resolves to false.
 */
export const navigationGuard = signal<(() => Promise<boolean>) | null>(null);

window.addEventListener('hashchange', () => {
  route.value = parse();
});

/** Asks the current view whether it may be left; clears its guard when it agrees. */
async function mayLeave(): Promise<boolean> {
  const guard = navigationGuard.value;
  if (guard && !(await guard())) {
    return false;
  }
  navigationGuard.value = null;
  return true;
}

function show(view: View): void {
  location.hash = `#/${view}`;
  route.value = view;
}

export async function navigate(view: View): Promise<boolean> {
  if (view === route.value) {
    return true;
  }
  if (!(await mayLeave())) {
    return false;
  }
  show(view);
  return true;
}

function inboxRef(accountId: string): FolderRef[] {
  const inbox = inboxOf(accountId);
  return inbox ? [{ accountId: inbox.accountId, path: inbox.path, name: inbox.name }] : [];
}

export async function openEditorForRule(accountId: string, rule: StoredRule): Promise<void> {
  const origin = route.value === 'editor' ? 'rules' : route.value;
  if (!(await mayLeave())) {
    return;
  }
  // The draft has to exist before the editor renders.
  draft.value = {
    accountId,
    rule: toRule(rule),
    target: targetOf(rule),
    originalName: rule.name,
    project: projectOf(accountId, rule.name),
    original: toRule(rule),
    expiry: expiryOf(accountId, rule.name),
    previewFolders: inboxRef(accountId),
    origin,
  };
  show('editor');
}

export async function openEditorForDraft(
  accountId: string,
  preset: Partial<Rule> = {},
  options: { previewFolders?: FolderRef[]; expiry?: Expiry | null } = {}
): Promise<void> {
  const origin = route.value === 'editor' ? 'rules' : route.value;
  if (!(await mayLeave())) {
    return;
  }
  draft.value = {
    accountId,
    // A new rule starts with one empty condition, ready to be filled in.
    rule: {
      ...emptyRule(),
      terms: [{ field: 'from', op: 'contains', value: '' }],
      ...preset,
    },
    target: null,
    originalName: null,
    project: '',
    original: null,
    expiry: options.expiry ?? null,
    previewFolders: options.previewFolders?.length ? options.previewFolders : inboxRef(accountId),
    origin,
  };
  show('editor');
}

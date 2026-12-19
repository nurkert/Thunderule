/**
 * Starter rules for everyday office mail. A template is only a draft: it
 * opens in the editor with the live preview, where the user picks the folder
 * and adjusts the conditions before anything is saved.
 */
import { DEFAULT_TRIGGERS } from './model';
import type { Rule } from './model';

export const TEMPLATE_IDS = [
  'newsletters',
  'invoices',
  'parcels',
  'invitations',
  'onlyCc',
  'notifications',
  'oldMail',
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export interface TemplateContext {
  /** The user's own address, for "only in CC". */
  me: string;
  /** Localised rule names, keyed by template. */
  names: Record<TemplateId, string>;
}

/** Whether a template can be offered: "only in CC" needs an address to look for. */
export function templateAvailable(id: TemplateId, context: Pick<TemplateContext, 'me'>): boolean {
  return id !== 'onlyCc' || context.me !== '';
}

export function buildTemplate(id: TemplateId, context: TemplateContext): Rule {
  const base: Rule = {
    name: context.names[id],
    enabled: true,
    match: 'any',
    terms: [],
    actions: [{ type: 'move' }],
    triggers: { ...DEFAULT_TRIGGERS },
    lock: null,
  };
  switch (id) {
    case 'newsletters':
      return {
        ...base,
        terms: [
          { field: 'from', op: 'contains', value: 'newsletter' },
          { field: 'from', op: 'contains', value: 'noreply' },
          { field: 'from', op: 'contains', value: 'no-reply' },
          { field: 'subject', op: 'contains', value: 'Newsletter' },
        ],
        actions: [{ type: 'move' }, { type: 'markRead' }],
      };
    case 'invoices':
      return {
        ...base,
        terms: [
          { field: 'subject', op: 'contains', value: 'Rechnung' },
          { field: 'subject', op: 'contains', value: 'Invoice' },
          { field: 'subject', op: 'contains', value: 'Mahnung' },
        ],
        // Invoices must not get lost: mark them, do not hide them.
        actions: [{ type: 'star' }, { type: 'copy' }],
      };
    case 'parcels':
      return {
        ...base,
        terms: [
          { field: 'from', op: 'contains', value: 'dhl' },
          { field: 'from', op: 'contains', value: 'dpd' },
          { field: 'from', op: 'contains', value: 'hermes' },
          { field: 'from', op: 'contains', value: 'ups.com' },
          { field: 'subject', op: 'contains', value: 'Sendungsverfolgung' },
        ],
        actions: [{ type: 'move' }, { type: 'markRead' }],
      };
    case 'invitations':
      return {
        ...base,
        terms: [
          { field: 'subject', op: 'beginsWith', value: 'Einladung:' },
          { field: 'subject', op: 'beginsWith', value: 'Invitation:' },
          { field: 'subject', op: 'beginsWith', value: 'Aktualisierte Einladung:' },
        ],
        actions: [{ type: 'star' }],
      };
    case 'onlyCc':
      return {
        ...base,
        match: 'all',
        terms: [
          { field: 'cc', op: 'contains', value: context.me },
          { field: 'to', op: 'notContains', value: context.me },
        ],
      };
    case 'notifications':
      return {
        ...base,
        terms: [
          { field: 'subject', op: 'contains', value: '[JIRA]' },
          { field: 'from', op: 'contains', value: 'notifications@' },
          { field: 'from', op: 'contains', value: 'gitlab' },
          { field: 'from', op: 'contains', value: 'confluence' },
        ],
        actions: [{ type: 'move' }, { type: 'markRead' }],
      };
    case 'oldMail':
      return {
        ...base,
        match: 'all',
        terms: [
          { field: 'ageInDays', op: 'greaterThan', value: 180 },
          { field: 'status', op: 'is', value: 'read' },
        ],
        // Only when asked: age conditions make no sense for arriving mail.
        triggers: { ...DEFAULT_TRIGGERS, incoming: 'off' },
      };
  }
}

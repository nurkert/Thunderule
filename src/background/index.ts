/**
 * Background script. It opens the Thunderule tab, offers "create a rule from
 * the selected messages" in Thunderbird's message list, and retires
 * temporary rules once their last day has passed.
 */
import { mergeParts, targetsOf } from '../shared/alternatives';
import { dueRules, pruneExpiry, setExpiry, toIsoDate } from '../shared/expiry';
import type { ExpiryMap } from '../shared/expiry';
import type { StoredRule } from '../shared/model';

const UI_PATH = 'ui/index.html';
const EXPIRY_ALARM = 'thunderule-expiry';
const MAX_SELECTION = 200;

async function openApp(view: string): Promise<void> {
  const base = messenger.runtime.getURL(UI_PATH);
  const url = `${base}#/${view}`;
  const [existing] = await messenger.tabs.query({ url: `${base}*` });
  if (existing) {
    await messenger.tabs.update(existing.id, { active: true, url });
    await messenger.windows.update(existing.windowId, { focused: true });
    return;
  }
  await messenger.tabs.create({ url });
}

/** Hands a message selection over to the app, which picks it up on its selection view. */
async function ruleFromSelection(list: MessageList | undefined): Promise<void> {
  const messages: MessageHeader[] = [];
  let page = list;
  while (page) {
    messages.push(...page.messages);
    if (!page.id || messages.length >= MAX_SELECTION) {
      if (page.id) {
        await messenger.messages.abortList(page.id).catch(() => undefined);
      }
      break;
    }
    page = await messenger.messages.continueList(page.id);
  }
  const first = messages[0];
  if (first?.folder) {
    await messenger.storage.session.set({
      pendingSelection: {
        ids: messages.slice(0, MAX_SELECTION).map((message) => message.id),
        folder: { accountId: first.folder.accountId, path: first.folder.path },
        at: Date.now(),
      },
    });
  }
  await openApp('selection');
}

/**
 * Disables or deletes rules whose last day has passed. Runs at startup and
 * periodically; the open app notices through the storage change.
 */
async function enforceExpiry(): Promise<void> {
  const stored = await messenger.storage.local.get('expiry');
  let map = (stored.expiry as ExpiryMap | undefined) ?? {};
  if (!Object.keys(map).length) {
    return;
  }
  const existing: Record<string, StoredRule[]> = {};
  for (const accountId of Object.keys(map)) {
    try {
      // The expiry is kept per rule as shown in Thunderule, alternatives merged.
      existing[accountId] = mergeParts((await messenger.thunderule.listRules(accountId)).rules);
    } catch {
      // The account may be gone or offline; leave its entries alone.
    }
  }
  const today = toIsoDate(new Date());
  for (const due of dueRules(map, existing, today)) {
    const rule = existing[due.accountId]?.find((candidate) => candidate.name === due.name);
    if (!rule) {
      continue;
    }
    const targets = targetsOf(rule);
    try {
      if (due.then === 'delete') {
        const list = await messenger.thunderule.deleteRules(due.accountId, targets);
        existing[due.accountId] = mergeParts(list.rules);
        map = setExpiry(map, due.accountId, due.name, null);
      } else {
        const list = await messenger.thunderule.setRulesEnabled(due.accountId, targets, false);
        existing[due.accountId] = mergeParts(list.rules);
      }
    } catch (error) {
      console.warn('Thunderule: could not retire an expired rule', due, error);
    }
  }
  const pruned = pruneExpiry(map, existing);
  if (JSON.stringify(pruned) !== JSON.stringify(stored.expiry ?? {})) {
    await messenger.storage.local.set({ expiry: pruned });
  }
}

messenger.action.onClicked.addListener(() => {
  void openApp('rules');
});

messenger.commands.onCommand.addListener((command) => {
  if (command === 'open-thunderule') {
    void openApp('rules');
  } else if (command === 'rule-from-selection') {
    void messenger.mailTabs
      .getSelectedMessages()
      .then(ruleFromSelection)
      .catch(() => openApp('selection'));
  }
});

messenger.menus.onClicked.addListener((info) => {
  if (info.menuItemId === 'thunderule-from-selection') {
    void ruleFromSelection(info.selectedMessages);
  }
});

function setUp(): void {
  void messenger.menus.removeAll().then(() => {
    messenger.menus.create({
      id: 'thunderule-from-selection',
      title: messenger.i18n.getMessage('menuFromSelection'),
      contexts: ['message_list'],
    });
  });
  messenger.alarms.create(EXPIRY_ALARM, { periodInMinutes: 60, delayInMinutes: 1 });
}

messenger.runtime.onInstalled.addListener(setUp);
messenger.runtime.onStartup.addListener(setUp);
messenger.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === EXPIRY_ALARM) {
    void enforceExpiry();
  }
});

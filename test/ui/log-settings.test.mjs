import assert from 'node:assert/strict';
import { startUi, uiTest } from './helpers.mjs';

const ui = await startUi();

const SEL = {
  logRow: '.log-row[role="listitem"]',
  logCount: '.log-count',
  summary: '.log-sum',
  run: '.log-run',
  runUndo: '.log-run .btn',
  toast: '.toast',
  dialog: 'dialog[open]',
  rule: '.rules__section:first-child .rule',
  protInput: '#set-prot-account1',
  protAdd: '.set-add:has(#set-prot-account1) button[type="submit"]',
  protEntry:
    '.set-entries:first-of-type .set-entries__text, .set-account:first-of-type .set-entries__text',
  protError: '.set-error',
  nav: '.nav__item',
};

const entries = () => ui.texts(SEL.protEntry);

async function addProtection(value) {
  await ui.setValue(SEL.protInput, value);
  await ui.click(SEL.protAdd);
}

uiTest(ui, 'log: the view lists entries and the per-rule summary', async () => {
  await ui.open('log');
  await ui.until('entries', 'return document.querySelectorAll(arguments[0]).length > 0;', [
    SEL.logRow,
  ]);
  assert.equal(await ui.text(SEL.logCount), '30 Einträge');
  const first = await ui.text(SEL.logRow);
  assert.match(first, /Jira in Tools einsortieren/);
  assert.match(first, /In Ordner verschieben: Jira/);
  assert.match(first, /\[JIRA\]/);

  const sums = await ui.texts(SEL.summary);
  assert.equal(sums.length, 6);
  assert.match(sums[0], /^Jira in Tools einsortieren\s+ich@firma\.example\s+30 Mails/);
  assert.ok(
    sums.slice(1).some((s) => s.includes('Projekt Falke')),
    'rules without hits are listed too'
  );
  assert.ok(await ui.hasText('.log-summary', 'Keine Treffer im Zeitraum (5)'));
  // Only rules that did something can be used as a filter.
  assert.equal(await ui.count(`${SEL.summary}:not([disabled])`), 1);
});

uiTest(ui, 'log: a manual run shows up with an undo button', async () => {
  await ui.open('rules');
  await ui.run(
    `[...document.querySelectorAll(arguments[0])].find(r => r.querySelector('.rule__name').innerText.trim() === 'Jira in Tools einsortieren').querySelector('.rule__menu').click();`,
    [SEL.rule]
  );
  await ui.clickText('[role="menuitem"]', 'Jetzt ausführen');
  await ui.untilText(`${SEL.dialog} h2`, '173 Mails werden nach „Jira“ verschoben');
  await ui.clickText(`${SEL.dialog} .btn--primary`, '173 Mails verschieben');
  await ui.untilText(SEL.toast, '173 Mails bearbeitet');

  await ui.navigate('Protokoll');
  await ui.until('run listed', 'return document.querySelectorAll(arguments[0]).length === 1;', [
    SEL.run,
  ]);
  const run = await ui.text(SEL.run);
  assert.match(run, /Jira in Tools einsortieren/);
  assert.match(run, /ich@firma\.example · INBOX/);
  assert.match(run, /173 Mails/);
  assert.ok(await ui.hasText(SEL.runUndo, 'Rückgängig'));

  await ui.clickText(SEL.runUndo, 'Rückgängig');
  await ui.untilText(SEL.toast, '173 Mails zurückverschoben');
  await ui.untilText(SEL.run, 'rückgängig gemacht');
  assert.equal(await ui.hasText(SEL.runUndo, 'Rückgängig'), false, 'a run can be undone only once');
  assert.equal(await ui.count(SEL.run), 1, 'the run stays in the history');
});

uiTest(
  ui,
  'settings: adding a protection entry lists it and the protection rule mentions it',
  async () => {
    await ui.open('settings');
    await ui.until('settings', 'return !!document.querySelector(arguments[0]);', [SEL.protInput]);
    assert.deepEqual(await entries(), ['@nordhafen-logistik.example', '@sparkasse.example']);

    await addProtection('@beispiel.example');
    await ui.untilText(SEL.toast, '„@beispiel.example“ geschützt.');
    assert.deepEqual(await entries(), [
      '@beispiel.example',
      '@nordhafen-logistik.example',
      '@sparkasse.example',
    ]);
    assert.ok(await ui.hasText('.set-count', '3 Einträge'));
    assert.equal(
      await ui.run('return document.querySelector(arguments[0]).value;', [SEL.protInput]),
      '',
      'the input is cleared'
    );

    await ui.navigate('Regeln');
    await ui.until('rules', 'return document.querySelectorAll(arguments[0]).length === 7;', [
      SEL.rule,
    ]);
    const sentence = (await ui.texts(`${SEL.rule} .rule__sentence`))[0];
    assert.match(sentence, /@beispiel\.example endet/);
    assert.match(sentence, /@sparkasse\.example endet/);
  }
);

uiTest(ui, 'settings: a duplicate protection entry is rejected', async () => {
  await ui.open('settings');
  await ui.until('settings', 'return !!document.querySelector(arguments[0]);', [SEL.protInput]);
  await addProtection('@sparkasse.example');
  await ui.until('error shown', 'return !!document.querySelector(arguments[0]);', [SEL.protError]);
  assert.equal(await ui.text(SEL.protError), '„@sparkasse.example“ steht schon auf der Liste.');
  assert.deepEqual(
    await entries(),
    ['@nordhafen-logistik.example', '@sparkasse.example'],
    'the list is unchanged'
  );
  assert.equal(await ui.hasText(SEL.toast, 'geschützt.'), false, 'no success toast');
  assert.ok(await ui.exists(`${SEL.protInput}.is-invalid`), 'the input is marked invalid');
});

uiTest(ui, 'settings: the English UI renders the navigation in English', async () => {
  await ui.open('rules', 'lang=en');
  await ui.until('english nav', 'return document.querySelectorAll(".nav__item").length === 5;');
  assert.deepEqual(await ui.texts(SEL.nav), [
    'Clean up',
    'Rules',
    'From selection',
    'Log',
    'Settings',
  ]);
  assert.equal(await ui.text('h1'), 'Rules');
  assert.equal(await ui.run('return document.documentElement.lang;'), 'en');
});

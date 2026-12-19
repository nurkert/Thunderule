import assert from 'node:assert/strict';
import { Key, startUi, uiTest } from './helpers.mjs';

const ui = await startUi();

const SEL = {
  rule: '.rules__section:first-child .rule',
  ruleName: '.rule__name',
  editor: '.editor',
  term: '.row--term',
  termValue: '.row--term input.field--mono',
  matchMode: '.group__head select.field--inline',
  actionType: '.row--action > select.field',
  save: '.editor__head .btn--primary',
  back: '.editor__head .btn--ghost',
  nameInput: '.editor__name',
  toast: '.toast',
};

const listNames = () => ui.texts(`${SEL.rule} ${SEL.ruleName}`);
/** Names of the Thunderbird filters behind the rules, straight from the mocked filter service. */
const filterNames = () =>
  ui.run(
    `return messenger.thunderule.listRules('account1').then((list) => list.rules.map((rule) => rule.name));`
  );

async function newRule(name) {
  await ui.open('rules');
  await ui.clickText('.btn--primary', 'Neue Regel');
  await ui.until('editor open', 'return !!document.querySelector(arguments[0]);', [SEL.editor]);
  await ui.setValue(SEL.nameInput, name);
}

uiTest(
  ui,
  'alternatives: one rule in the list, one Thunderbird filter per alternative',
  async () => {
    await newRule('Kunden wichtig');
    await ui.setValue(SEL.matchMode, 'blocks');
    await ui.setValue(SEL.termValue, 'linkedin', 0);
    await ui.clickText('.group__add .btn', 'Alternative');
    await ui.until(
      'second condition',
      'return document.querySelectorAll(arguments[0]).length === 2;',
      [SEL.term]
    );
    await ui.setValue(SEL.termValue, 'dhl', 1);
    await ui.clickText('.group__add .btn', 'Aktion');
    await ui.setValue(SEL.actionType, 'star');

    // The sentence names both alternatives, and the preview is their union (96 + 64 messages).
    const sentence = await ui.text('.editor__sentence .sentence');
    assert.match(sentence, /linkedin.* oder .*dhl/);
    await ui.until(
      'preview of both alternatives',
      'return /^160 Treffer/.test(document.querySelector(arguments[0])?.innerText ?? "");',
      ['.preview__count strong']
    );

    await ui.click(SEL.save);
    await ui.untilText(SEL.toast, 'Regel „Kunden wichtig“ gespeichert');
    assert.deepEqual(
      (await filterNames()).filter((name) => name.startsWith('Kunden wichtig')),
      ['Kunden wichtig [1/2]', 'Kunden wichtig [2/2]']
    );

    await ui.click(SEL.back);
    await ui.until('list shown', 'return document.querySelectorAll(arguments[0]).length === 8;', [
      SEL.rule,
    ]);
    const names = await listNames();
    assert.equal(names.filter((name) => name === 'Kunden wichtig').length, 1);
    assert.ok(await ui.hasText('.rule .badge', '2 Alternativen'));

    // Opening it again shows both alternatives; removing one leaves a single ordinary filter.
    await ui.clickText(SEL.ruleName, 'Kunden wichtig');
    await ui.until(
      'both conditions back',
      'return document.querySelectorAll(arguments[0]).length === 2;',
      [SEL.term]
    );
    await ui.run(`document.querySelectorAll(arguments[0])[1].querySelector('.icon-btn').click();`, [
      SEL.term,
    ]);
    await ui.until(
      'one condition left',
      'return document.querySelectorAll(arguments[0]).length === 1;',
      [SEL.term]
    );
    await ui.click(SEL.save);
    await ui.untilText(SEL.toast, 'aktualisiert');
    assert.deepEqual(
      (await filterNames()).filter((name) => name.startsWith('Kunden wichtig')),
      ['Kunden wichtig']
    );
  }
);

uiTest(ui, 'templates: a starter rule opens as a draft in the editor', async () => {
  await ui.open('rules');
  await ui.clickText('.page__actions .btn', 'Vorlagen');
  await ui.clickText('.menu__item', 'Newsletter einsortieren');
  await ui.until('editor open', 'return !!document.querySelector(arguments[0]);', [SEL.editor]);
  assert.equal(await ui.count(SEL.term), 4);
  assert.equal(
    await ui.run('return document.querySelector(arguments[0]).value;', [SEL.nameInput]),
    'Newsletter einsortieren'
  );
  // Nothing is saved by opening a template.
  assert.equal((await filterNames()).includes('Newsletter einsortieren'), false);
});

uiTest(ui, 'history: a deleted rule can be restored from the log', async () => {
  await ui.open('rules');
  await ui.focus(`${SEL.rule}:nth-child(6)`);
  const before = await listNames();
  assert.equal(before[5], 'Konferenz SecCon');
  await ui.press(Key.Delete);
  await ui.untilText(SEL.toast, 'Regel „Konferenz SecCon“ gelöscht');
  assert.equal((await listNames()).includes('Konferenz SecCon'), false);

  await ui.navigate('Protokoll');
  await ui.untilText('.hist-row', 'Konferenz SecCon');
  await ui.clickText('.hist-row .btn', 'Wiederherstellen');
  await ui.untilText(SEL.toast, 'früheren Stand');
  assert.equal((await filterNames()).includes('Konferenz SecCon'), true);
});

uiTest(ui, 'folders: a nested folder is created from the picker', async () => {
  await newRule('Ablage Nordhafen');
  await ui.setValue(SEL.termValue, 'nordhafen', 0);
  await ui.clickText('.group__add .btn', 'Aktion');
  await ui.setValue(SEL.actionType, 'move');
  await ui.click('.row--action .folder-select');
  // Opening the picker resets its search field; type only once it has taken focus.
  await ui.until(
    'picker ready',
    'return document.activeElement === document.querySelector(arguments[0]);',
    ['.picker__search input']
  );
  await ui.settle();
  await ui.setValue('.picker__search input', 'Kunden/Nordhafen/2026');
  await ui.clickText('.picker__item--create', 'Kunden/Nordhafen/2026');
  await ui.until(
    'folder chosen',
    'return (document.querySelector(arguments[0])?.innerText ?? "").includes("2026");',
    ['.row--action .folder-select']
  );
  const paths = await ui.run(
    `return messenger.accounts.list(true).then((accounts) => {
       const out = [];
       const walk = (folder) => { out.push(folder.path); (folder.subFolders ?? []).forEach(walk); };
       walk(accounts[0].rootFolder);
       return out;
     });`
  );
  assert.ok(paths.includes('/Kunden/Nordhafen/2026'), paths.join(', '));
});

import assert from 'node:assert/strict';
import { startUi, uiTest } from './helpers.mjs';

const ui = await startUi();

const SEL = {
  cand: '.cand',
  toggle: '.cand__toggle',
  cover: '.cand__cover',
  label: '.cand__label',
  panelHead: '.sel__panel-head h2',
  foot: '.sel__foot',
  sentence: '.sel__foot .sentence',
  folder: '.sel__foot .folder-select',
  buttons: '.sel__buttons .btn',
  runOnce: '.sel__buttons .btn:not(.btn--primary):not(.btn--ghost)',
  preview: '.sel__preview',
  toolbar: '.sel .toolbar',
  selectedRow: '.sel-row.is-selected',
  dialog: 'dialog[open]',
  toast: '.toast',
  rule: '.rules__section:first-child .rule',
};

async function openWithSelection() {
  await ui.open('selection', 'selection');
  await ui.until('proposals', 'return document.querySelectorAll(arguments[0]).length > 0;', [
    SEL.cand,
  ]);
  await ui.until(
    'list loaded',
    `return /1\\.276 Mails\\s*$/m.test(document.querySelector(arguments[0]).innerText);`,
    [SEL.toolbar]
  );
}

/** Confirms the first proposal and picks the target folder. */
async function confirmFirstAndPick(folder) {
  await ui.click(SEL.toggle);
  await ui.until('rule sentence', 'return !!document.querySelector(arguments[0]);', [SEL.sentence]);
  await ui.pickFolder(SEL.folder, folder);
  await ui.untilText(SEL.preview, 'Treffer in');
}

/** Whether the footer button with this label is disabled (waits for it to exist). */
async function isDisabled(label) {
  await ui.untilText(SEL.buttons, label);
  return ui.run(
    `return [...document.querySelectorAll(arguments[0])].find(b => b.innerText.trim() === arguments[1]).disabled;`,
    [SEL.buttons, label]
  );
}

/** The number of messages the list header reports. */
const listCount = () =>
  ui.run(
    `const m = /([\\d.]+) Mails\\s*$/m.exec(document.querySelector(arguments[0]).innerText); return m ? Number(m[1].replace(/\\./g, '')) : null;`,
    [SEL.toolbar]
  );

uiTest(
  ui,
  'selection: three preselected mails produce proposals with coverage "3 von 3"',
  async () => {
    await openWithSelection();
    assert.equal(await ui.text(SEL.panelHead), '3 Mails gewählt');
    assert.equal(await ui.count(SEL.selectedRow), 3);
    assert.match(await ui.text(SEL.toolbar), /3 Mails aus Thunderbird übernommen/);
    const labels = await ui.texts(SEL.label);
    assert.ok(labels.length >= 3, `several proposals: ${labels.length}`);
    assert.equal(labels[0], 'Absender ist jira@tools.firma.example');
    assert.ok(labels.includes('Betreff enthält [JIRA]'));
    const covers = await ui.texts(SEL.cover);
    assert.ok(covers.length > 0);
    assert.ok(
      covers.slice(0, 3).every((cover) => cover.startsWith('3 von 3')),
      JSON.stringify(covers)
    );
    assert.match(await ui.text(SEL.foot), /Vorschlag/);
  }
);

uiTest(ui, 'selection: confirming a proposal produces the rule sentence', async () => {
  await openWithSelection();
  await ui.click(SEL.toggle);
  await ui.until('sentence', 'return !!document.querySelector(arguments[0]);', [SEL.sentence]);
  assert.match(
    await ui.text(SEL.sentence),
    /^Wenn der Absender jira@tools\.firma\.example ist, dann nach .+ verschieben\.$/
  );
  assert.equal(
    await ui.run('return document.querySelector(arguments[0]).getAttribute("aria-checked");', [
      SEL.toggle,
    ]),
    'true'
  );
});

uiTest(
  ui,
  'selection: the save buttons stay disabled until a target folder is chosen',
  async () => {
    await openWithSelection();
    await ui.click(SEL.toggle);
    assert.equal(await isDisabled('Nur speichern'), true);
    assert.equal(await isDisabled('Speichern und anwenden …'), true);
    assert.equal(await isDisabled('Einmal ausführen'), true);
    await ui.pickFolder(SEL.folder, 'Kellermann');
    await ui.until(
      'enabled',
      `return [...document.querySelectorAll(arguments[0])].filter(b => b.innerText.includes('speichern') || b.innerText.includes('Speichern')).every(b => !b.disabled);`,
      [SEL.buttons]
    );
    assert.equal(await isDisabled('Nur speichern'), false);
    assert.match(await ui.text(SEL.sentence), /nach Kellermann verschieben\.$/);
  }
);

uiTest(ui, 'selection: choosing a folder and saving creates the rule', async () => {
  await openWithSelection();
  await confirmFirstAndPick('Kellermann');
  await ui.clickText(SEL.buttons, 'Nur speichern');
  await ui.untilText(SEL.toast, 'gespeichert');
  await ui.navigate('Regeln');
  await ui.until('rules', 'return document.querySelectorAll(arguments[0]).length === 8;', [
    SEL.rule,
  ]);
  const sentences = await ui.texts(`${SEL.rule} .rule__sentence`);
  const created = sentences.filter(
    (s) => s.includes('jira@tools.firma.example') && s.includes('nach Kellermann verschieben')
  );
  assert.equal(created.length, 1, `exactly one new rule: ${JSON.stringify(sentences)}`);
  assert.equal(
    (await ui.texts(`${SEL.rule} .rule__name`))[0],
    'Schutzliste',
    'the protection rule stays on top'
  );
});

uiTest(
  ui,
  'selection: "Einmal ausführen" states the exact mail count and confirming moves the mails',
  async () => {
    await openWithSelection();
    assert.equal(await listCount(), 1276);
    await confirmFirstAndPick('Kellermann');
    assert.equal(await ui.text(SEL.preview), '260 Treffer in „INBOX“');

    await ui.clickText(`${SEL.foot} .btn`, 'Einmal ausführen');
    await ui.until('run dialog', 'return !!document.querySelector(arguments[0]);', [SEL.dialog]);
    await ui.untilText(`${SEL.dialog} h2`, '260 Mails werden nach „Kellermann“ verschoben');
    assert.ok(await ui.hasText(`${SEL.dialog} .btn--primary`, '260 Mails verschieben'));
    assert.ok(
      await ui.hasText(SEL.dialog, 'nicht gespeichert'),
      'the dialog says the rule is not saved'
    );

    await ui.clickText(`${SEL.dialog} .btn--primary`, '260 Mails verschieben');
    await ui.untilText(SEL.toast, '260 Mails bearbeitet');
    assert.ok(await ui.hasText(`${SEL.toast} .btn`, 'Rückgängig'));
    assert.equal(await ui.exists(SEL.dialog), false, 'the dialog closed');

    // The move really happened: after another visit the folder holds 260 fewer mails.
    await ui.navigate('Regeln');
    await ui.navigate('Aus Auswahl');
    await ui.until('list loaded', 'return document.querySelectorAll(".sel-row").length > 0;');
    await ui.until(
      'fewer mails',
      `return /1\\.016 Mails\\s*$/m.test(document.querySelector(arguments[0]).innerText);`,
      [SEL.toolbar]
    );
  }
);

uiTest(
  ui,
  'selection: after a run the message list is refreshed and has fewer messages',
  async () => {
    await openWithSelection();
    assert.equal(await listCount(), 1276);
    await confirmFirstAndPick('Kellermann');
    await ui.clickText(`${SEL.foot} .btn`, 'Einmal ausführen');
    await ui.clickText(`${SEL.dialog} .btn--primary`, '260 Mails verschieben');
    await ui.untilText(SEL.toast, '260 Mails bearbeitet');
    await ui.settle();
    await ui.until(
      'list reloaded',
      `return /1\\.016 Mails\\s*$/m.test(document.querySelector(arguments[0]).innerText);`,
      [SEL.toolbar],
      4000
    );
    assert.equal(await listCount(), 1016);
  }
);

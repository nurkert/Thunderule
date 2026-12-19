import assert from 'node:assert/strict';
import { startUi, uiTest } from './helpers.mjs';

const ui = await startUi();

const SEL = {
  rule: '.rules__section:first-child .rule',
  ruleName: '.rule__name',
  editor: '.editor',
  term: '.row--term',
  termValue: '.row--term input.field--mono',
  action: '.row--action',
  actionType: '.row--action > select.field',
  save: '.editor__head .btn--primary',
  back: '.editor__head .btn--ghost',
  nameInput: '.editor__name',
  count: '.preview__count strong',
  previewRow: '.preview .msg',
  toast: '.toast',
  dialog: 'dialog[open]',
  lifetimeSummary: 'details.group--fold',
};

async function openRule(name) {
  await ui.open('rules');
  await ui.clickText(SEL.ruleName, name);
  await ui.until('editor open', 'return !!document.querySelector(arguments[0]);', [SEL.editor]);
}

/** The match count of the preview as a number, or null while it is computing. */
const previewCount = () =>
  ui.run(
    `const e = document.querySelector(arguments[0]); const m = e && /^([\\d.]+) Treffer/.exec(e.innerText.trim());
     return m ? Number(m[1].replace(/\\./g, '')) : null;`,
    [SEL.count]
  );

const listNames = () => ui.texts(`${SEL.rule} ${SEL.ruleName}`);

uiTest(ui, 'editor: an opened rule shows conditions, actions and a live preview', async () => {
  await openRule('Jira in Tools einsortieren');
  assert.equal(await ui.count(SEL.term), 2);
  const values = await ui.run(
    `return [...document.querySelectorAll(arguments[0])].map(e => e.value);`,
    [SEL.termValue]
  );
  assert.deepEqual(values, ['[JIRA]', 'ich@firma.example']);
  assert.equal(await ui.count(SEL.action), 2);
  const types = await ui.run(
    `return [...document.querySelectorAll(arguments[0])].map(e => e.value);`,
    [SEL.actionType]
  );
  assert.deepEqual(types, ['move', 'markRead']);
  assert.equal(await ui.text(`${SEL.action} .folder-select__name`), 'Jira');
  assert.match(
    await ui.text('.editor__sentence .sentence'),
    /^Wenn der Betreff \[JIRA\] enthält .*nach Jira verschieben/
  );

  await ui.until('preview counted', 'return !!document.querySelector(arguments[0]);', [SEL.count]);
  assert.equal(await previewCount(), 173);
  assert.match(await ui.text('.preview__count'), /von 1\.276 geprüften Mails/);
  assert.ok((await ui.count(SEL.previewRow)) > 0, 'the preview lists message rows');
});

uiTest(ui, 'editor: changing a condition value changes the preview count', async () => {
  await openRule('Jira in Tools einsortieren');
  await ui.until('first count', 'return !!document.querySelector(arguments[0]);', [SEL.count]);
  assert.equal(await previewCount(), 173);

  await ui.setValue(SEL.termValue, 'Comment added', 0);
  await ui.until(
    'count changed',
    `const m = /^(\\d+) Treffer/.exec(document.querySelector(arguments[0])?.innerText.trim() ?? ''); return !!m && Number(m[1]) !== 173;`,
    [SEL.count]
  );
  const narrowed = await previewCount();
  assert.ok(narrowed > 0 && narrowed < 173, `narrowed count ${narrowed}`);
  assert.match(await ui.text('.editor__sentence .sentence'), /Comment added/);
  const subjects = await ui.texts(`${SEL.previewRow} .msg__subject`);
  assert.ok(
    subjects.length > 0 && subjects.every((s) => s.includes('Comment added')),
    'every previewed mail matches'
  );
});

uiTest(ui, 'editor: an incomplete rule shows validation messages instead of saving', async () => {
  await ui.open('rules');
  await ui.clickText('.btn--primary', 'Neue Regel');
  await ui.until('editor open', 'return !!document.querySelector(arguments[0]);', [SEL.editor]);
  assert.equal(
    await ui.exists('.notice--danger'),
    false,
    'no errors before the first save attempt'
  );

  await ui.click(SEL.save);
  await ui.until('validation shown', 'return !!document.querySelector(".notice--danger");');
  const message = await ui.text('.notice--danger');
  assert.match(message, /^\d+ Angaben? fehlen? noch/);
  assert.match(message, /mindestens eine Aktion/);
  await ui.untilText(SEL.toast, 'Noch ');
  assert.ok(await ui.exists(SEL.editor), 'still in the editor');
  assert.equal(await ui.hasText(SEL.toast, 'gespeichert'), false);

  await ui.click(SEL.back);
  // Leaving a changed draft asks whether to discard it; an untouched one just closes.
  await ui.until(
    'left or asked',
    'return document.querySelectorAll(arguments[0]).length > 0 || !!document.querySelector(arguments[1]);',
    [SEL.rule, SEL.dialog]
  );
  if (await ui.exists(SEL.dialog)) {
    await ui.clickText(`${SEL.dialog} .btn`, 'Änderungen verwerfen');
  }
  await ui.until('rules shown', 'return document.querySelectorAll(arguments[0]).length > 0;', [
    SEL.rule,
  ]);
  assert.equal(await ui.count(SEL.rule), 7, 'nothing was saved');
});

uiTest(ui, 'editor: saving a new rule makes it appear in the list', async () => {
  await ui.open('rules');
  await ui.clickText('.btn--primary', 'Neue Regel');
  await ui.until('editor open', 'return !!document.querySelector(arguments[0]);', [SEL.editor]);

  await ui.setValue(SEL.nameInput, 'Rechnungen ablegen');
  // A new draft may start with an empty condition row; make sure there is exactly one.
  if ((await ui.count(SEL.term)) === 0) {
    await ui.clickText('.group__add .btn', 'Bedingung');
  }
  await ui.until('term row', 'return document.querySelectorAll(arguments[0]).length === 1;', [
    SEL.term,
  ]);
  await ui.setValue(SEL.termValue, 'Paket');
  if ((await ui.count(SEL.action)) === 0) {
    await ui.clickText('.group .btn', 'Aktion');
  }
  await ui.until('action row', 'return document.querySelectorAll(arguments[0]).length === 1;', [
    SEL.action,
  ]);
  await ui.setValue(SEL.actionType, 'move');
  await ui.pickFolder(`${SEL.action} .folder-select`, 'Archiv');
  await ui.until('preview', 'return !!document.querySelector(arguments[0]);', [SEL.count]);
  assert.equal(await previewCount(), 64);

  await ui.click(SEL.save);
  await ui.untilText(SEL.toast, 'Regel „Rechnungen ablegen“ gespeichert');
  await ui.click(SEL.back);
  await ui.until('list shown', 'return document.querySelectorAll(arguments[0]).length === 8;', [
    SEL.rule,
  ]);
  const names = await listNames();
  assert.ok(names.includes('Rechnungen ablegen'), `new rule in list: ${names.join(', ')}`);
  assert.equal(names[0], 'Schutzliste', 'the protection rule stays on top');
  const row = await ui.run(
    `const r = [...document.querySelectorAll(arguments[0])].find(r => r.querySelector('.rule__name').innerText.trim() === 'Rechnungen ablegen'); return r.querySelector('.rule__sentence').innerText;`,
    [SEL.rule]
  );
  assert.match(row, /Paket enthält.*nach Archiv verschieben/);
});

uiTest(
  ui,
  'editor: adding the action "Löschen" asks first; cancelling leaves the action unchanged',
  async () => {
    await openRule('Jira in Tools einsortieren');
    const before = await ui.text('.editor__sentence .sentence');
    // The second action is "Als gelesen markieren".
    await ui.setValue(SEL.actionType, 'delete', 1);
    await ui.until('confirmation shown', 'return !!document.querySelector(arguments[0]);', [
      SEL.dialog,
    ]);
    assert.equal(await ui.text(`${SEL.dialog} h2`), 'Aktion „Löschen“ hinzufügen?');
    assert.equal(
      await ui.text('.editor__sentence .sentence'),
      before,
      'nothing changed while asking'
    );

    await ui.clickText(`${SEL.dialog} .btn`, 'Abbrechen');
    await ui.until('dialog closed', 'return !document.querySelector(arguments[0]);', [SEL.dialog]);
    await ui.settle();
    assert.equal(await ui.text('.editor__sentence .sentence'), before, 'the rule is unchanged');
    assert.equal(await ui.exists('.row--danger'), false);
    const types = await ui.run(
      `return [...document.querySelectorAll(arguments[0])].map(e => e.value);`,
      [SEL.actionType]
    );
    assert.deepEqual(types, ['move', 'markRead'], 'the action selector shows the unchanged action');
  }
);

uiTest(ui, 'editor: confirming "Löschen" turns the action into a delete action', async () => {
  await openRule('Jira in Tools einsortieren');
  await ui.setValue(SEL.actionType, 'delete', 1);
  await ui.until('confirmation shown', 'return !!document.querySelector(arguments[0]);', [
    SEL.dialog,
  ]);
  await ui.clickText(`${SEL.dialog} .btn`, 'Löschen hinzufügen');
  await ui.until('delete action', 'return !!document.querySelector(".row--danger");');
  assert.match(await ui.text('.editor__sentence .sentence'), /löschen/);
});

uiTest(ui, 'editor: a lifetime date shows the expiry badge in the list after saving', async () => {
  await openRule('Konferenz SecCon');
  await ui.clickText(`${SEL.lifetimeSummary} summary`, 'Wie lange?');
  await ui.until(
    'lifetime options',
    'return !!document.querySelector(".group--fold .segmented button");'
  );
  await ui.clickText('.group--fold .segmented button', 'Bis zu einem Datum');
  await ui.until('date field', 'return !!document.querySelector(".lifetime input[type=date]");');
  const iso = await ui.run(
    `const d = new Date(Date.now() + 20 * 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');`
  );
  await ui.setValue('.lifetime input[type=date]', iso);
  await ui.click(SEL.save);
  await ui.untilText(SEL.toast, 'Regel „Konferenz SecCon“ aktualisiert');
  await ui.click(SEL.back);
  await ui.until('list shown', 'return document.querySelectorAll(arguments[0]).length === 7;', [
    SEL.rule,
  ]);

  const badges = await ui.run(
    `const r = [...document.querySelectorAll(arguments[0])].find(r => r.querySelector('.rule__name').innerText.trim() === 'Konferenz SecCon');
     return [...r.querySelectorAll('.badge')].map(b => b.innerText.trim());`,
    [SEL.rule]
  );
  assert.ok(
    badges.some((b) => /^bis \d/.test(b)),
    `expiry badge in: ${JSON.stringify(badges)}`
  );
  const temp = await ui.run(
    `const c = [...document.querySelectorAll('.chip')].find(c => c.innerText.includes('Temporär')); return c.querySelector('.chip__count').innerText;`
  );
  assert.equal(temp, '1');
});

import assert from 'node:assert/strict';
import { Key, startUi, uiTest } from './helpers.mjs';

const ui = await startUi();

const SEL = {
  row: '.rules__section:first-child .rule',
  name: '.rule__name',
  chip: '.chip',
  count: '.toolbar .muted',
  search: '.search input',
  toast: '.toast',
};

const RULES = [
  'Schutzliste',
  'Jira in Tools einsortieren',
  'Monitoring: kritische Alarme',
  'Projekt Falke',
  'Alte Newsletter weg',
  'Konferenz SecCon',
  'Von Hand gepflegt (gruppiert)',
];

const names = () => ui.texts(`${SEL.row} ${SEL.name}`);
const stateOf = (name) =>
  ui.run(
    `const row = [...document.querySelectorAll(arguments[0])].find(r => r.querySelector('.rule__name').innerText.trim() === arguments[1]);
     return row ? { state: row.dataset.state, on: row.querySelector('.switch').getAttribute('aria-checked') } : null;`,
    [SEL.row, name]
  );
const inRow = (name, inner) =>
  ui.run(
    `const row = [...document.querySelectorAll(arguments[0])].find(r => r.querySelector('.rule__name').innerText.trim() === arguments[1]);
     row.querySelector(arguments[2]).click();`,
    [SEL.row, name, inner]
  );
const chipCount = (label) =>
  ui.run(
    `const c = [...document.querySelectorAll('.chip')].find(c => c.innerText.includes(arguments[0]));
     return c ? Number(c.querySelector('.chip__count').innerText) : null;`,
    [label]
  );

uiTest(ui, 'rules: list shows the mocked rules in order with a sentence each', async () => {
  await ui.open('rules');
  assert.deepEqual(await names(), RULES);
  const sentences = await ui.texts(`${SEL.row} .rule__sentence`);
  assert.equal(sentences.length, RULES.length);
  for (const sentence of sentences) {
    assert.match(sentence, /^Wenn .+, dann .+\.$/s);
  }
  assert.match(sentences[1], /Betreff \[JIRA\] enthält/);
  assert.match(sentences[1], /nach Jira verschieben/);
  const positions = await ui.texts(`${SEL.row} .rule__position`);
  assert.deepEqual(positions, ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(await ui.text(SEL.count), '7 Regeln');
});

uiTest(ui, 'rules: the rule with a missing target folder is marked as broken', async () => {
  await ui.open('rules');
  assert.deepEqual(await stateOf('Projekt Falke'), { state: 'broken', on: 'true' });
  const badges = await ui.run(
    `const row = [...document.querySelectorAll(arguments[0])].find(r => r.querySelector('.rule__name').innerText.trim() === 'Projekt Falke');
     return [...row.querySelectorAll('.badge')].map(b => b.innerText.trim());`,
    [SEL.row]
  );
  assert.deepEqual(badges, ['Zielordner fehlt']);
  assert.equal(await chipCount('Kaputt'), 1);
  await ui.clickText(SEL.chip, 'Kaputt');
  await ui.until('one row', 'return document.querySelectorAll(arguments[0]).length === 1;', [
    SEL.row,
  ]);
  assert.deepEqual(await names(), ['Projekt Falke']);
  // The other rules carry no broken marker.
  assert.equal(await ui.count('.rule[data-state="broken"]'), 1);
});

uiTest(ui, 'rules: search narrows the list and the counter reads "x von y"', async () => {
  await ui.open('rules');
  await ui.setValue(SEL.search, 'jira');
  await ui.until('filtered', 'return document.querySelectorAll(arguments[0]).length === 1;', [
    SEL.row,
  ]);
  assert.deepEqual(await names(), ['Jira in Tools einsortieren']);
  assert.equal(await ui.text(SEL.count), '1 von 7');

  await ui.setValue(SEL.search, 'gibt-es-nicht');
  await ui.until('no rows', 'return document.querySelectorAll(arguments[0]).length === 0;', [
    SEL.row,
  ]);
  assert.equal(await ui.text(SEL.count), '0 von 7');
  assert.ok(await ui.exists('.empty'), 'an empty state is shown');

  await ui.setValue(SEL.search, '');
  await ui.until('all rows', 'return document.querySelectorAll(arguments[0]).length === 7;', [
    SEL.row,
  ]);
  assert.equal(await ui.text(SEL.count), '7 Regeln');
});

uiTest(ui, 'rules: the filter chip for disabled rules shows only disabled rules', async () => {
  await ui.open('rules');
  assert.equal(await chipCount('Deaktiviert'), 1);
  assert.equal(await chipCount('Aktiv'), 6);
  await ui.clickText(SEL.chip, 'Deaktiviert');
  await ui.until('filtered', 'return document.querySelectorAll(arguments[0]).length === 1;', [
    SEL.row,
  ]);
  assert.deepEqual(await names(), ['Alte Newsletter weg']);
  assert.equal(await ui.text(SEL.count), '1 von 7');
  const pressed = await ui.run(
    `return [...document.querySelectorAll('.chip')].filter(c => c.getAttribute('aria-pressed') === 'true').map(c => c.innerText.replace(/\\d+$/, '').trim());`
  );
  assert.deepEqual(pressed, ['Deaktiviert']);
  await ui.clickText(SEL.chip, 'Deaktiviert');
  await ui.until('all rows', 'return document.querySelectorAll(arguments[0]).length === 7;', [
    SEL.row,
  ]);
});

uiTest(ui, 'rules: toggling a rule switch changes its state and survives a re-render', async () => {
  await ui.open('rules');
  assert.deepEqual(await stateOf('Jira in Tools einsortieren'), { state: 'on', on: 'true' });
  await inRow('Jira in Tools einsortieren', '.switch');
  await ui.until(
    'rule switched off',
    `const row = document.querySelectorAll(arguments[0])[1]; return row.dataset.state === 'off';`,
    [SEL.row]
  );
  assert.deepEqual(await stateOf('Jira in Tools einsortieren'), { state: 'off', on: 'false' });
  assert.equal(await chipCount('Deaktiviert'), 2);
  assert.equal(await chipCount('Aktiv'), 5);

  // Re-render: leave the view and come back; the state comes from the store again.
  await ui.navigate('Einstellungen');
  await ui.navigate('Regeln');
  await ui.until('rules back', 'return document.querySelectorAll(arguments[0]).length === 7;', [
    SEL.row,
  ]);
  assert.deepEqual(await stateOf('Jira in Tools einsortieren'), { state: 'off', on: 'false' });
  assert.equal(await chipCount('Deaktiviert'), 2);

  // And a second toggle turns it back on.
  await inRow('Jira in Tools einsortieren', '.switch');
  await ui.until(
    'rule on again',
    `return document.querySelectorAll(arguments[0])[1].dataset.state === 'on';`,
    [SEL.row]
  );
});

uiTest(
  ui,
  'rules: deleting a rule shows a toast and "Rückgängig" restores it at the same position',
  async () => {
    await ui.open('rules');
    await inRow('Projekt Falke', '.rule__menu');
    await ui.clickText('[role="menuitem"]', 'Löschen');
    await ui.until('rule gone', 'return document.querySelectorAll(arguments[0]).length === 6;', [
      SEL.row,
    ]);
    assert.deepEqual(
      await names(),
      RULES.filter((name) => name !== 'Projekt Falke')
    );
    await ui.untilText(SEL.toast, 'Regel „Projekt Falke“ gelöscht');
    assert.ok(await ui.hasText(`${SEL.toast} .btn`, 'Rückgängig'));

    await ui.clickText(`${SEL.toast} .btn`, 'Rückgängig');
    await ui.until('rule back', 'return document.querySelectorAll(arguments[0]).length === 7;', [
      SEL.row,
    ]);
    assert.deepEqual(await names(), RULES);
    const positions = await ui.texts(`${SEL.row} .rule__position`);
    assert.equal(positions[RULES.indexOf('Projekt Falke')], '4');
    assert.deepEqual(await stateOf('Projekt Falke'), { state: 'broken', on: 'true' });
  }
);

uiTest(
  ui,
  'rules: keyboard arrows move the focus, "t" toggles, Alt+ArrowDown moves the rule down',
  async () => {
    await ui.open('rules');
    const focusedName = () =>
      ui.run(
        `const a = document.activeElement; return a && a.classList.contains('rule') ? a.querySelector('.rule__name').innerText.trim() : null;`
      );

    assert.ok(await ui.focus(`${SEL.row}[tabindex="0"]`), 'first row can take focus');
    assert.equal(await focusedName(), 'Schutzliste');
    await ui.press(Key.ArrowDown);
    await ui.until(
      'second row focused',
      `return document.activeElement.querySelector('.rule__name')?.innerText.trim() === 'Jira in Tools einsortieren';`
    );
    await ui.press(Key.ArrowDown);
    await ui.until(
      'third row focused',
      `return document.activeElement.querySelector('.rule__name')?.innerText.trim() === 'Monitoring: kritische Alarme';`
    );
    await ui.press(Key.ArrowUp);
    await ui.until(
      'back on second row',
      `return document.activeElement.querySelector('.rule__name')?.innerText.trim() === 'Jira in Tools einsortieren';`
    );

    // "t" toggles the focused rule.
    await ui.press('t');
    await ui.until(
      'toggled off',
      `return document.querySelectorAll(arguments[0])[1].dataset.state === 'off';`,
      [SEL.row]
    );
    await ui.press('t');
    await ui.until(
      'toggled on',
      `return document.querySelectorAll(arguments[0])[1].dataset.state === 'on';`,
      [SEL.row]
    );

    // Alt+ArrowDown moves the rule one position down.
    await ui.press(Key.ArrowDown, Key.Alt);
    await ui.until(
      'rule moved',
      `return document.querySelectorAll(arguments[0])[2].querySelector('.rule__name').innerText.trim() === 'Jira in Tools einsortieren';`,
      [SEL.row]
    );
    assert.deepEqual(await names(), [
      'Schutzliste',
      'Monitoring: kritische Alarme',
      'Jira in Tools einsortieren',
      ...RULES.slice(3),
    ]);
    assert.deepEqual(await ui.texts(`${SEL.row} .rule__position`), [
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
    ]);
  }
);

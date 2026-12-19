import assert from 'node:assert/strict';
import { startUi, uiTest } from './helpers.mjs';

const ui = await startUi();

const SEL = {
  list: '.clean-list',
  row: '.clean-row:not(.clean-row--done)',
  anyRow: '.clean-row',
  doneRow: '.clean-row--done',
  name: '.clean-row__name code',
  amount: '.clean-row__amount b',
  open: '.clean-row__actions .btn:first-child',
  detail: '.clean-detail',
  sample: '.clean-detail .msg',
  folder: '.clean-detail .folder-select',
  confirmButton: '.clean-detail__buttons .btn--primary',
  grouping: '.segmented button',
  summary: '.page > .muted, .clean__summary, .page p',
  toast: '.toast',
};

async function openCleanup() {
  await ui.open('cleanup');
  await ui.until('scan finished', 'return !!document.querySelector(arguments[0]);', [SEL.list]);
}

/** Opens the sort panel of the group with this sender (clicks "Einsortieren …"). */
async function openGroup(name) {
  await ui.until(
    'group row',
    `return [...document.querySelectorAll('.clean-row')].some(r => r.querySelector('code')?.innerText.trim() === arguments[0]);`,
    [name]
  );
  await ui.run(
    `[...document.querySelectorAll('.clean-row')].find(r => r.querySelector('code')?.innerText.trim() === arguments[0]).querySelector('.clean-row__actions .btn').click();`,
    [name]
  );
  await ui.until('examples', 'return document.querySelectorAll(arguments[0]).length > 0;', [
    SEL.sample,
  ]);
}

const names = () => ui.texts(SEL.name);
const amounts = async () =>
  (await ui.texts(SEL.amount)).map((text) => Number(text.replace(/\./g, '')));

/** The row (as an index among all rows) whose first code element has this text. */
const rowText = (name) =>
  ui.run(
    `const row = [...document.querySelectorAll('.clean-row')].find(r => r.querySelector('code')?.innerText.trim() === arguments[0]); return row ? row.innerText : null;`,
    [name]
  );

uiTest(ui, 'cleanup: the scan finishes and lists sender groups sorted by size', async () => {
  await openCleanup();
  const list = await names();
  assert.equal(list.length, 11);
  assert.equal(list[0], 'newsletter@heise.example');
  assert.equal(list[1], 'jira@tools.firma.example');
  const counts = await amounts();
  assert.equal(counts[0], 420);
  assert.equal(counts[1], 260);
  assert.deepEqual(
    counts,
    [...counts].sort((a, b) => b - a),
    'sorted by size, biggest first'
  );
  assert.equal(
    counts.reduce((a, b) => a + b, 0),
    1276
  );
  assert.ok((await ui.text('main')).includes('1.276 Mails'));
});

uiTest(ui, 'cleanup: the biggest group shows example messages and its sort panel', async () => {
  await openCleanup();
  await openGroup('newsletter@heise.example');
  assert.equal(await ui.count(SEL.sample), 5);
  assert.match(await ui.text('.clean-detail__samples-title'), /^Die neuesten 5 von 420 Treffern$/);
  const subjects = await ui.texts(`${SEL.sample} .msg__subject`);
  assert.ok(
    subjects.every((s) => s.startsWith('heise+ Newsletter')),
    JSON.stringify(subjects)
  );
  assert.match(
    await ui.text(`${SEL.detail} .sentence`),
    /^Wenn der Absender newsletter@heise\.example ist, dann nach .+ verschieben\.$/
  );

  assert.equal(await ui.text(SEL.confirmButton), '420 Mails einsortieren');
  await ui.pickFolder(SEL.folder, 'Kellermann');
  await ui.until('enabled', 'return !document.querySelector(arguments[0]).disabled;', [
    SEL.confirmButton,
  ]);
});

uiTest(
  ui,
  'cleanup: a group without a suggested folder keeps its button disabled until a folder is chosen',
  async () => {
    await openCleanup();
    await openGroup('jira@tools.firma.example');
    assert.equal(await ui.text(SEL.folder), 'Ordner wählen');
    assert.equal(
      await ui.run('return document.querySelector(arguments[0]).disabled;', [SEL.confirmButton]),
      true
    );
    assert.equal(await ui.text(SEL.confirmButton), '260 Mails einsortieren');
    await ui.pickFolder(SEL.folder, 'Kellermann');
    await ui.until('enabled', 'return !document.querySelector(arguments[0]).disabled;', [
      SEL.confirmButton,
    ]);
  }
);

uiTest(
  ui,
  'cleanup: sorting moves the mails, marks the group as done and "Rückgängig" restores the count',
  async () => {
    await openCleanup();
    await openGroup('newsletter@heise.example');
    await ui.pickFolder(SEL.folder, 'Kellermann');
    await ui.until('enabled', 'return !document.querySelector(arguments[0]).disabled;', [
      SEL.confirmButton,
    ]);
    await ui.click(SEL.confirmButton);

    await ui.until('group done', 'return !!document.querySelector(arguments[0]);', [SEL.doneRow]);
    const done = await ui.text(SEL.doneRow);
    assert.match(done, /^newsletter@heise\.example\s+420 Mails nach „Kellermann“ verschoben\./);
    assert.ok(await ui.hasText(`${SEL.doneRow} .btn`, 'Rückgängig'));
    await ui.untilText('main', '420 Mails in dieser Sitzung');
    assert.ok(
      (await ui.text('main')).includes('INBOX: 856 Mails'),
      'the folder holds 420 mails fewer'
    );
    assert.equal(await ui.count(SEL.row), 10, 'the other groups stay');

    await ui.clickText(`${SEL.doneRow} .btn`, 'Rückgängig');
    await ui.until('group back', 'return !document.querySelector(arguments[0]);', [SEL.doneRow]);
    assert.equal((await names())[0], 'newsletter@heise.example');
    assert.equal((await amounts())[0], 420);
    await ui.until(
      'count restored',
      `return document.querySelector('main').innerText.includes('INBOX: 1.276 Mails');`
    );
  }
);

uiTest(
  ui,
  'cleanup: protected senders are marked as protected and have no sort button',
  async () => {
    await openCleanup();
    for (const name of ['p.lange@nordhafen-logistik.example', 'service@sparkasse.example']) {
      const text = await rowText(name);
      assert.ok(text, `row for ${name}`);
      assert.match(text, /geschützt/);
      assert.match(text, /bleibt im Ordner/);
      const buttons = await ui.run(
        `const row = [...document.querySelectorAll('.clean-row')].find(r => r.querySelector('code')?.innerText.trim() === arguments[0]); return row.querySelectorAll('button').length;`,
        [name]
      );
      assert.equal(buttons, 0, `${name} has no buttons`);
    }
    // An unprotected group still offers both buttons.
    const heise = await ui.run(
      `const row = [...document.querySelectorAll('.clean-row')].find(r => r.querySelector('code')?.innerText.trim() === 'newsletter@heise.example'); return [...row.querySelectorAll('button')].map(b => b.innerText.trim());`
    );
    assert.equal(heise.length, 2);
    assert.equal(heise[0], 'Einsortieren …');
    assert.equal(await ui.count('.clean-row .badge--ok'), 2);
  }
);

uiTest(
  ui,
  'cleanup: switching the grouping to domains and subject tags shows different groups',
  async () => {
    await openCleanup();
    const bySender = await names();
    assert.equal(bySender[0], 'newsletter@heise.example');

    await ui.clickText(SEL.grouping, 'Domain');
    await ui.until(
      'domains',
      'return document.querySelector(".clean-row code")?.innerText.trim().startsWith("@");'
    );
    const byDomain = await names();
    assert.equal(byDomain[0], '@heise.example');
    assert.ok(byDomain.includes('@tools.firma.example'));
    assert.notDeepEqual(byDomain, bySender);

    await ui.clickText(SEL.grouping, 'Betreff-Kürzel');
    await ui.until(
      'tags',
      'return document.querySelector(".clean-row code")?.innerText.trim().startsWith("[");'
    );
    const byTag = await names();
    assert.deepEqual(byTag, ['[JIRA]', '[oss-security]']);
    assert.deepEqual(await amounts(), [260, 140]);
  }
);

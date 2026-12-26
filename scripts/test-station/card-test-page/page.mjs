import { CASES, SPARE_CARD_ID, leaveNewSoftware, packCopy, runCardTest, unpackCopy } from './run.mjs';
import { createUsbCard, USB_FILTERS } from './card.mjs';

const $ = id => document.getElementById(id);
const STEPS = [
  { id: 'find', title: 'Find the spare card' },
  { id: 'save', title: 'Save a copy of what is on it' },
  ...CASES,
  { id: 'back', title: 'Put everything back as it was' },
];
const MARKS = { now: '…', done: '✓', pass: '✓', fail: '✕' };
let busy = false;
let lastReport = null;

for (const step of STEPS) {
  const row = document.createElement('li');
  row.id = `step-${step.id}`;
  row.innerHTML = '<span class="mark"></span><div><b></b><small></small></div>';
  row.querySelector('b').textContent = step.title;
  row.querySelector('small').textContent = step.note || '';
  $('steps').append(row);
}
const on = {
  step(id, state, detail) {
    const row = $(`step-${id}`);
    row.dataset.state = state;
    row.querySelector('.mark').textContent = MARKS[state];
    if (detail !== undefined) row.querySelector('small').textContent = detail;
    $('bar').hidden = true;
    if (state === 'now') row.scrollIntoView({ block: 'nearest' });
  },
  progress(part) { $('bar').hidden = false; $('bar').value = part; },
};
const say = (text, kind = '') => { $('say').textContent = text; $('say').dataset.kind = kind; };
const wait = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000));

function download(name, parts) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(parts));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
async function image(id) {
  const bytes = Uint8Array.from(atob($(`part-${id}`).textContent), char => char.charCodeAt(0));
  const plain = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', plain))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  if (sum !== $(`part-${id}`).dataset.sha256) throw new Error('This page did not download completely. Download it again.');
  return plain;
}
async function chooseCard() {
  const port = await navigator.serial.requestPort({ filters: USB_FILTERS });
  return createUsbCard({ port, cardId: SPARE_CARD_ID, onNote: text => { ($('notes').textContent += text + '\n'); } });
}
async function work(run) {
  if (busy) return;
  busy = true;
  document.body.dataset.busy = 'yes';
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  try { await run(); } catch (error) {
    say(error?.name === 'NotFoundError' ? 'No card was chosen. Press the button again and pick the one named USB JTAG.' : String(error?.message || error), 'bad');
  } finally {
    // What was under way when it stopped did not finish.
    for (const row of document.querySelectorAll('li[data-state=now]')) { row.dataset.state = 'fail'; row.querySelector('.mark').textContent = MARKS.fail; }
    $('bar').hidden = true;
    busy = false;
    delete document.body.dataset.busy;
    for (const button of document.querySelectorAll('button')) button.disabled = false;
    await awake?.release().catch(() => {});
  }
}
function showReport(report) {
  lastReport = { page: document.documentElement.dataset.build, ...report, notes: $('notes').textContent };
  $('result').hidden = false;
}

$('start').onclick = () => work(async () => {
  const card = await chooseCard();
  say('Leave the card plugged in and the laptop open. This takes about 20 minutes.');
  const images = {};
  for (const item of CASES) images[item.id] = await image(item.id);
  const { report } = await runCardTest({
    card, images, on, wait,
    onSaved: copy => download(`spare-card-copy-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.lwcard`, packCopy(SPARE_CARD_ID, copy.parts)),
  });
  showReport(report);
  const wrong = report.results.filter(result => !result.pass).length;
  if (report.passed) { say('All passed. The card is as it was. Press Copy the result and paste it to Claude.', 'good'); $('leave').hidden = false; }
  else if (!report.restored) say('The card is not back as it was. Press Put the saved copy back, then Copy the result.', 'bad');
  else say(`${report.error ? 'The test stopped early' : `${wrong} of ${CASES.length} did not pass`}. The card is back as it was. Press Copy the result and paste it to Claude.`, 'bad');
});
$('copy').onclick = async () => {
  const text = 'Card test result\n' + JSON.stringify(lastReport);
  try { await navigator.clipboard.writeText(text); say('Copied. Paste it to Claude.', 'good'); } catch { download('card-test-result.txt', [text]); say('Saved as card-test-result.txt. Give that file to Claude.', 'good'); }
};
$('leave').onclick = () => work(async () => {
  const card = await chooseCard();
  say('Putting the new software on the spare card…');
  const who = await leaveNewSoftware({ card, image: await image('good'), on });
  $('bar').hidden = true;
  if (!who) throw new Error('The card did not answer afterwards. Press Put the saved copy back.');
  say(`The spare card now runs the new software (${who.firmwareVersion}). Tell Claude: the new software is on it.`, 'good');
});
$('restore').onclick = () => $('file').click();
$('file').onchange = () => work(async () => {
  const [file] = $('file').files;
  $('file').value = '';
  if (!file) return;
  const parts = unpackCopy(new Uint8Array(await file.arrayBuffer()), SPARE_CARD_ID);
  const card = await chooseCard();
  on.step('back', 'now');
  await card.session(chip => chip.write(parts, on.progress));
  const who = await card.hello(60);
  on.step('back', who ? 'done' : 'fail', who ? `It runs ${who.firmwareVersion}` : 'It does not answer');
  say(who ? 'The saved copy is back on the card.' : 'The copy was written, but the card does not answer.', who ? 'good' : 'bad');
});

if (!navigator.serial) {
  say('Open this file in Chrome or Edge on a computer. This browser cannot reach a card by USB.', 'bad');
  $('start').disabled = true;
}
addEventListener('beforeunload', event => { if (busy) event.preventDefault(); });

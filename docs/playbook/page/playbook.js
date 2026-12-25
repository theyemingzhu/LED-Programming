// Draws a playbook from its data file: one journey at a time, a map, and what
// the project stands on. Everything shown comes from playbook.json and the marks
// the walk took off the real pages (lightweaver/tests/playbook-walk.spec.ts).
// `extra` lets another page add to a step, a part or the last page.
'use strict';

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'style') node.style.cssText = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

// Steps that have no screen: one plain drawing each, never a made-up screen.
const DRAWINGS = {
  plug: '<svg viewBox="0 0 200 260" fill="none" stroke="#c9bda9" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="A piece on a wall, glowing, with its cable going to a socket"><defs><radialGradient id="g"><stop offset="0" stop-color="#f0a63c" stop-opacity=".55"/><stop offset="1" stop-color="#f0a63c" stop-opacity="0"/></radialGradient></defs><circle cx="100" cy="82" r="98" fill="url(#g)" stroke="none"/><circle cx="100" cy="82" r="58"/><g stroke="#ffc562" stroke-width="7"><path d="M100 46v.1M125 57v.1M136 82v.1M125 107v.1M100 118v.1M75 107v.1M64 82v.1M75 57v.1"/></g><circle cx="100" cy="82" r="16"/><path d="M100 140v38c0 20 44 8 44 34"/><rect x="122" y="212" width="44" height="34" rx="6"/><path d="M137 224v9M151 224v9"/></svg>',
};

async function openPlaybook({ data: source, tabs, extra = {} }) {
  const main = document.getElementById('main');
  const read = async path => { const answer = await fetch(path); if (!answer.ok) throw new Error(path); return answer.json(); };
  let book;
  try {
    book = extra.load ? await extra.load(read) : await read(source);
    for (const journey of book.journeys) journey.found = await read(`${journey.screens}/marks.json`);
  } catch {
    main.replaceChildren(el('p', { class: 'wait' }, 'The guide could not be opened. Load this page again.'));
    return;
  }
  const journey = book.journeys[0];
  const partOf = id => book.parts.find(part => part.id === id);
  const short = id => id.split(':').pop();
  const wide = matchMedia('(min-width: 701px)');
  const saved = window.claude?.hot?.data || {};
  let picked = saved.picked || (wide.matches ? 'led:part:looks' : '');
  let asDrawing = saved.asDrawing ?? wide.matches;
  let wanted = '';

  const go = name => { if (location.hash === `#${name}`) show(); else location.hash = name; };

  function walkPage(step) {
    const at = journey.steps.indexOf(step);
    const found = journey.found[step.id] || [];
    const percent = value => `${(value * 100).toFixed(2)}%`;
    const picture = step.screen
      ? el('div', { class: 'shot' },
        el('img', { src: `${journey.screens}/${step.screen}`, alt: `Phone screen: ${step.title}` }),
        found.map(mark => [
          el('span', { class: 'ring', style: `left:${percent(mark.x)};top:${percent(mark.y)};width:${percent(mark.w)};height:${percent(mark.h)}` }),
          el('span', { class: 'lead', style: `top:${percent(mark.y + mark.h / 2)}` }),
        ]))
      : el('div', { class: 'shot drawn' });
    if (!step.screen) picture.innerHTML = DRAWINGS[step.icon] || '';
    const turn = (label, to, main) => el('button', { type: 'button', class: main ? 'btn go' : 'btn', onclick: () => go(to.id) }, label);
    const before = journey.steps[at - 1], after = journey.steps[at + 1];
    const path = el('nav', { class: 'path', 'aria-label': 'Every step' }, el('ol', {}, journey.steps.map(item =>
      el('li', {}, el('button', { type: 'button', 'aria-current': item === step ? 'step' : null, onclick: () => go(item.id) }, item.title)))));
    const page = el('div', {},
      el('div', { class: 'walk-head' }, el('h1', {}, journey.want), el('p', { class: 'quiet' }, journey.start)),
      el('div', { class: 'walk' }, path,
        el('div', { class: 'stage' }, picture,
          el('div', { class: 'gutter', 'aria-hidden': 'true' }, found.map(mark => el('span', { class: 'num', style: `top:${percent(mark.y + mark.h / 2)}` }, String(mark.n))))),
        el('div', { class: 'say' },
          el('h2', {}, step.title), el('p', { class: 'line' }, step.line),
          step.marks.length ? el('ol', { class: 'means' }, step.marks.map(mark => el('li', {}, el('span', { class: 'num' }, String(mark.n)), el('span', {}, mark.text)))) : null,
          after ? null : el('p', { class: 'done-line' }, journey.done),
          el('div', { class: 'turn' }, before ? turn('Back', before) : null, after ? turn(`Next: ${after.title}`, after, true) : null),
          step.link ? el('p', {}, el('a', { href: step.link, target: '_blank', rel: 'noopener' }, 'Open the real page')) : null,
          extra.step ? extra.step(step, journey) : null)));
    return page;
  }
  const keepInSight = () => {
    const row = main.querySelector('.path ol'), now = main.querySelector('.path [aria-current]');
    if (row && now) row.scrollLeft = now.parentElement.offsetLeft - row.offsetLeft - (row.clientWidth - now.offsetWidth) / 2;
  };

  function partPanel(part) {
    const chips = ids => el('div', { class: 'chips' }, ids.map(id => partOf(id)).filter(Boolean).map(item =>
      el('button', { type: 'button', class: 'btn', onclick: () => pick(item.id) }, item.name)));
    const from = book.parts.filter(item => item.touches.includes(part.id)).map(item => item.id);
    const steps = journey.steps.filter(step => step.parts.includes(part.id));
    const who = book.people.filter(person => part.people.includes(person.id)).map(person => person.name);
    return [
      el('div', {}, el('h2', {}, part.name), el('p', { class: 'quiet' }, { page: 'A page', feature: 'Something it does', item: 'A real thing' }[part.kind])),
      el('p', {}, part.for),
      book.people.length > 1 && who.length ? el('div', {}, el('h3', {}, 'Who uses it'), el('p', {}, who.join(', '))) : null,
      from.length ? el('div', {}, el('h3', {}, 'You get here from'), chips(from)) : null,
      part.touches.length ? el('div', {}, el('h3', {}, 'It leads to'), chips(part.touches)) : null,
      steps.length ? el('div', {}, el('h3', {}, 'See it in the walk'), el('div', { class: 'chips' }, steps.map(step =>
        el('button', { type: 'button', class: 'btn', onclick: () => go(step.id) }, step.title)))) : null,
      extra.part ? extra.part(part, steps) : null,
    ];
  }

  let pick = () => {};
  function mapPage() {
    const panel = el('aside', { class: 'part', 'aria-live': 'polite' });
    const holder = el('div');
    const lines = [];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const nodes = new Map();
    const inner = el('div', { class: 'draw-in' }, svg, book.groups.map(group => el('div', { class: 'col' }, el('h3', {}, group.name),
      book.parts.filter(part => part.group === group.id).map(part => {
        const node = el('button', { type: 'button', class: 'node', onclick: () => pick(part.id) }, part.name);
        nodes.set(part.id, node);
        return node;
      }))));
    const drawing = el('div', { class: 'draw picked' }, inner);
    for (const part of book.parts) for (const to of part.touches) {
      if (!nodes.has(to)) continue;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svg.append(path);
      lines.push({ from: part.id, to, path });
    }
    const place = () => {
      const base = inner.getBoundingClientRect();
      for (const { from, to, path } of lines) {
        const a = nodes.get(from).getBoundingClientRect(), b = nodes.get(to).getBoundingClientRect();
        const y1 = a.top + a.height / 2 - base.top, y2 = b.top + b.height / 2 - base.top;
        const same = Math.abs(a.left - b.left) < 4, right = b.left > a.left;
        const x1 = (same || right ? a.right : a.left) - base.left, x2 = (same || !right ? b.right : b.left) - base.left;
        const bend = same ? 26 : (x2 - x1) / 2;
        path.setAttribute('d', `M${x1} ${y1}C${x1 + bend} ${y1} ${same ? x2 + bend : x2 - bend} ${y2} ${x2} ${y2}`);
      }
    };
    const sized = new ResizeObserver(place);
    sized.observe(inner);
    const list = el('div', { class: 'list' });
    const fill = () => {
      const has = part => `${part.name} ${part.for}`.toLowerCase().includes(wanted.trim().toLowerCase());
      const groups = book.groups.map(group => [group, book.parts.filter(part => part.group === group.id && has(part))]).filter(([, parts]) => parts.length);
      list.replaceChildren(...(groups.length ? groups.map(([group, parts]) => el('section', {}, el('h2', {}, group.name), el('ul', {}, parts.map(part =>
        el('li', {}, el('button', { type: 'button', 'aria-pressed': String(part.id === picked), onclick: () => pick(part.id, true) }, el('strong', {}, part.name), el('span', {}, part.for))))))) : [el('p', {}, 'Nothing has that word. Try another.')]));
    };
    pick = (id, reveal) => {
      picked = id;
      panel.hidden = false;
      drawing.classList.add('picked');
      panel.replaceChildren(...partPanel(partOf(id)).flat(Infinity).filter(Boolean));
      const near = new Set([id]);
      for (const line of lines) {
        const on = line.from === id || line.to === id;
        line.path.classList.toggle('on', on);
        if (on) { near.add(line.from); near.add(line.to); svg.append(line.path); }
      }
      for (const [key, node] of nodes) { node.classList.toggle('near', near.has(key)); node.setAttribute('aria-pressed', String(key === id)); }
      fill();
      if (reveal && !matchMedia('(min-width: 1061px)').matches) panel.scrollIntoView({ block: 'start' });
    };
    const search = el('input', { type: 'search', id: 'find', placeholder: 'Find a page or a thing', 'aria-label': 'Find a page or a thing', oninput: event => { wanted = event.target.value; if (asDrawing && wanted) swap(false); fill(); } });
    search.value = wanted;
    const pictureButton = el('button', { type: 'button', class: 'btn', onclick: () => swap(true) }, 'Drawing');
    const listButton = el('button', { type: 'button', class: 'btn', onclick: () => swap(false) }, 'List');
    const swap = drawn => {
      asDrawing = drawn;
      pictureButton.setAttribute('aria-pressed', String(drawn));
      listButton.setAttribute('aria-pressed', String(!drawn));
      holder.replaceChildren(drawn ? drawing : list);
      if (drawn) requestAnimationFrame(place);
    };
    swap(asDrawing);
    // On a phone the list comes first, and the panel waits for a choice.
    if (partOf(picked)) pick(picked); else { panel.hidden = true; drawing.classList.remove('picked'); fill(); }
    return el('div', {}, el('h1', {}, 'Everything, and what it leads to'),
      el('p', { class: 'quiet' }, 'Press one to see what it is for. The rest goes quiet.'),
      el('div', { class: 'map-tools' }, search, el('div', { class: 'turn' }, pictureButton, listButton)), el('div', { class: 'map' }, holder, panel));
  }

  function aboutPage() {
    const { purpose, pillars, principles } = book.foundation;
    const rows = items => el('ul', { class: 'rows' }, items.map(item => el('li', {}, el('h3', {}, item.title), el('p', {}, item.words), extra.sources ? el('p', { class: 'src' }, item.source) : null)));
    return el('div', { class: 'stands' },
      el('div', {}, el('h1', { class: 'purpose' }, purpose.text), extra.sources ? el('p', { class: 'quiet' }, purpose.source) : null),
      el('section', {}, el('h2', {}, 'What it stands on'), rows(pillars)),
      el('section', {}, el('h2', {}, 'How choices are made'), rows(principles)),
      extra.about ? extra.about(book) : null);
  }

  function show() {
    const name = location.hash.slice(1);
    const step = journey.steps.find(item => item.id === name);
    const page = step ? 'walk' : tabs.some(([id]) => id === name) ? name : 'walk';
    document.getElementById('tabs').replaceChildren(...tabs.map(([id, label]) => el('a', { href: `#${id}`, 'aria-current': id === page ? 'page' : null }, label)));
    main.replaceChildren(page === 'map' ? mapPage() : page === 'about' ? aboutPage() : page === 'walk' ? walkPage(step || journey.steps[0]) : extra.page(page, book, go));
    if (page === 'walk') keepInSight();
  }
  // Left and right arrows turn the steps, unless someone is typing.
  addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || event.target.closest('input, textarea') || !main.querySelector('.walk')) return;
    const at = Math.max(0, journey.steps.findIndex(item => item.id === location.hash.slice(1)));
    const next = journey.steps[at + (event.key === 'ArrowRight' ? 1 : -1)];
    if (next) go(next.id);
  });
  addEventListener('hashchange', () => { show(); if (!wide.matches && main.querySelector('.walk')) main.querySelector('.path').scrollIntoView(); else scrollTo(0, 0); });
  window.claude?.hot?.snapshot(() => ({ picked, asDrawing, ...(extra.keep ? extra.keep() : {}) }));
  show();
}

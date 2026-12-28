// The page the card itself serves (firmware LightweaverWeb.cpp handleRoot),
// read out of the C++ source, so a browser test runs the page an owner gets
// with no internet and not a copy of it.
import { existsSync, readFileSync } from 'node:fs';

const SOURCE = new URL('../../../firmware/lightweaver-controller/src/', import.meta.url);
// The C++ function boundaries below use LF. A Windows checkout otherwise
// concatenates subsequent handlers and produces invalid JavaScript in the popup.
const read = name => readFileSync(new URL(name, SOURCE), 'utf8').replace(/\r\n/g, '\n');
const literal = text => JSON.parse(text.replace(/\\x([0-9A-Fa-f]{2})/g, (_, hex) => `\\u00${hex}`).replace(/\\'/g, "'"));
const bytes = text => Buffer.from(text.replace(/[^\u0000-\u00ff]/g, char => Buffer.from(char, 'utf8').toString('latin1')), 'latin1').toString('utf8');

/** Read `page += ...` statements from the start of a function to the end of it. */
function assemble(source, signature, values) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`${signature} not found`);
  const body = source.slice(start, source.indexOf('\n}\n', start));
  let out = '';
  // Conditions and the final send carry strings that are not page text.
  const markup = body.replace(/^\s*(?:if \(|server\.).*$/gm, '');
  // Comments first, so a quote inside one is never read as a string.
  for (const [token] of markup.matchAll(/^\s*\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|FPSTR\((\w+)\)|(?:page|script) \+= (?!F\(|FPSTR)[^\n]*/gm)) {
    if (token[0] === '"') out += literal(token);
    else if (token.startsWith('FPSTR')) out += values.raw(token.slice(6, -1));
    else if (/^(page|script) \+=/.test(token)) out += values.expression(token);
  }
  return out;
}

/** The page's playlist waits in the firmware queue until the next card update. */
export const cardPageHasPlaylist = existsSync(new URL('LightweaverVisitorPlaylist.h', SOURCE));

/** The day row on that page, the same way. */
export const cardPageHasDay = existsSync(new URL('LightweaverVisitorDay.h', SOURCE));

export function cardPage({ pieceName = 'Lotus' } = {}) {
  const web = read('LightweaverWeb.cpp');
  // The day row waits in the firmware queue until the next card update.
  const header = ['LightweaverVisitorPlaylist.h', 'LightweaverVisitorDay.h']
    .filter(name => existsSync(new URL(name, SOURCE))).map(read).join('\n');
  const raw = name => header.match(new RegExp(`${name}\\[\\] PROGMEM = R"LWPL\\(([\\s\\S]*?)\\)LWPL"`))[1];
  const root = web.slice(web.indexOf('void handleRoot() {')).replace(/  if \(!stationActive && wifiConfigured\) \{[\s\S]*?\n  \}\n/, '');
  const inner = signature => assemble(web, signature, { raw, expression: () => '9' });
  return bytes(assemble(root.slice(root.search(/(?:String|LwPageText) page;/)).replace(/^/, 'void handleRoot() {\n'), 'void handleRoot() {', {
    raw,
    expression: token => {
      if (token.includes('studioOpenScript')) return inner('String studioOpenScript() {');
      if (token.includes('studioBridgeScript')) return inner('String studioBridgeScript() {');
      if (token.includes('pieceName')) return pieceName;
      if (token.includes('studioBridgeUrl')) return 'https://led.mandalacodes.com/';
      return 'lightweaver';
    },
  }));
}

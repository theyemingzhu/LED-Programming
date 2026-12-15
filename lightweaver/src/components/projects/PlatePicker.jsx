import { useEffect, useId, useRef, useState } from 'react';

const PLATE_HELP = "The code on the piece's registry plate. Whoever is registered to it can then open this artwork.";
const SEARCH_DELAY_MS = 200;
const MAX_TEXT = 40;

// A code is typed in capitals and no longer than eleven characters; anything
// else is a title being searched for. The server holds the exact pattern.
const looksLikeCode = text => /^ar-/i.test(text.trim());

function shownText(text) {
  return looksLikeCode(text) ? text.toUpperCase().trim().slice(0, 11) : text.slice(0, MAX_TEXT);
}

// What the form saves: the code while one is being typed or has been picked,
// nothing while only a title is being searched for.
function codeFrom(text) {
  return looksLikeCode(text) ? text.toUpperCase().trim().slice(0, 11) : '';
}

// Search the registry's plates by code or title and pick one. Typing a code by
// hand always works: an empty or failed list changes nothing about the field.
export function PlatePicker({ label, value, onChange, search }) {
  const listId = useId();
  const [text, setText] = useState(value || '');
  const [plates, setPlates] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const sequence = useRef(0);
  const timer = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const lookUp = query => {
    clearTimeout(timer.current);
    if (typeof search !== 'function') return;
    timer.current = setTimeout(async () => {
      const turn = ++sequence.current;
      let found = [];
      try {
        const result = await search(query);
        found = result?.ok === false ? [] : (result?.value ?? result ?? []);
      } catch {
        found = [];
      }
      if (turn !== sequence.current) return;
      const list = Array.isArray(found) ? found : [];
      setPlates(list);
      setActive(-1);
      setOpen(list.length > 0);
    }, SEARCH_DELAY_MS);
  };

  const close = () => {
    sequence.current += 1;
    clearTimeout(timer.current);
    setOpen(false);
    setActive(-1);
  };

  const pick = plate => {
    setText(plate.code);
    onChange(plate.code);
    close();
  };

  const onKeyDown = event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open && plates.length) {
        setOpen(true);
      } else if (open) {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive(current => (current + step + plates.length) % plates.length);
      }
      event.preventDefault();
    } else if (event.key === 'Enter' && open && active >= 0) {
      // Choosing a plate must not also save the form.
      event.preventDefault();
      pick(plates[active]);
    }
  };

  return (
    <div className="plate-pick" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
      <input className="pm-input" role="combobox" aria-label={label} aria-expanded={open} aria-controls={listId}
        aria-autocomplete="list" aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        placeholder="AR-XXXXXXXX or a title" spellCheck={false} autoComplete="off" autoCapitalize="characters"
        title={PLATE_HELP} aria-description={PLATE_HELP} value={text}
        onFocus={() => { if (!looksLikeCode(text) || text.trim().length < 11) lookUp(text.trim()); }}
        onKeyDown={onKeyDown}
        onChange={event => {
          const next = shownText(event.target.value);
          setText(next);
          onChange(codeFrom(next));
          lookUp(next.trim());
        }} />
      <ul id={listId} role="listbox" aria-label={label.replace(/code$/i, 'matches')} className="plate-pick-list" hidden={!open}>
        {plates.map((plate, index) => (
          <li key={plate.code} id={`${listId}-${index}`} role="option" aria-selected={index === active}
            className={index === active ? 'is-active' : undefined}
            onMouseDown={event => event.preventDefault()} onClick={() => pick(plate)}>
            <strong>{plate.code}</strong>
            <span>{[plate.title, plate.edition].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export { PLATE_HELP };

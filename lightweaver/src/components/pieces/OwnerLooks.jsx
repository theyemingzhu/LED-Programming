// Looks: what the piece holds now, to play. Edit renames, orders and takes off.
// Add looks is the chosen collection. docs/owner-looks.md
import { useState } from 'react';
import { OWNER_FEELINGS, ownerCollection } from '../../lib/ownerCollection.js';
import { addCollectionLook, orderLooks, ownerLooks, putBackLook, removeLook, removedMakerLooks, renameLook } from '../../lib/ownerSet.js';
import { drawPattern } from '../../lib/ownerDraw.js';
import { ownerHash } from '../../lib/studioRoute.js';
import GlowTile from './GlowTile.jsx';
import { Back, Check, GripButton, NameField, Plus } from './ownerParts.jsx';
import { useDragOrder } from './useDragOrder.js';

export function LooksGrid({ tiles, points, disabled, off, onChoose, live = true }) {
  return (
    <ul className="piece-look-grid" data-testid="piece-look-grid" aria-label="Looks">
      {tiles.map(tile => (
        <li key={tile.id}>
          <button type="button" className="piece-look" data-testid={`piece-look-${tile.id}`} data-waiting={tile.waiting ? 'yes' : undefined}
            aria-pressed={tile.selected} disabled={disabled} onClick={() => onChoose(tile)}>
            {points.length > 0 && <GlowTile look={tile.draw} points={points} live={live && tile.selected && !off} />}
            <span className="piece-look-name">{tile.name}</span>
            {tile.waiting && <span className="piece-look-note">Not on the piece yet</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function LooksHead({ count, editing, onEdit, canEdit }) {
  return (
    <div className="owner-head">
      <h2>{count === 1 ? '1 look' : `${count} looks`}</h2>
      {canEdit && <button type="button" className="btn" data-testid="owner-edit" aria-pressed={editing} onClick={onEdit}>{editing ? 'Done' : 'Edit'}</button>}
      {canEdit && !editing && <a className="btn" href={ownerHash('add')} data-testid="owner-add-open"><Plus />Add looks</a>}
    </div>
  );
}

export function LooksEdit({ project, set, change, points, drawOf, onArrived, canReset, busy }) {
  const [asking, setAsking] = useState(false);
  const looks = ownerLooks(project, set);
  const byId = new Map(looks.map(look => [look.id, look]));
  const { shown, listRef, grip, heldId } = useDragOrder(looks.map(look => look.id), ids => change(current => orderLooks(current, ids)));
  const off = removedMakerLooks(project, set);
  return (
    <div className="owner-body">
      <ul className="owner-rows owner-sheet" ref={listRef} aria-label="Looks on your piece">
        {shown.map(id => byId.get(id)).filter(Boolean).map(look => (
          <li key={look.id} className="owner-row" data-order-row={look.id} data-lines={look.make ? 2 : undefined} data-held={heldId === look.id ? 'yes' : undefined} data-testid={`owner-row-${look.id}`}>
            <GripButton name={look.name} {...grip(look.id)} />
            <GlowTile look={drawOf(look)} points={points} className="owner-row-art" />
            <NameField value={look.name} label={`Name of ${look.name}`} onSave={name => change(current => renameLook(current, look.id, name))} />
            <span className="owner-row-actions">
              {look.make && <a className="owner-quiet" href={ownerHash('make', look.id)}>Change</a>}
              <button type="button" className="owner-quiet" disabled={looks.length < 2} aria-label={`Remove ${look.name}`}
                onClick={() => change(current => removeLook(current, look.id))}>Remove</button>
            </span>
          </li>
        ))}
      </ul>
      {off.length > 0 && (
        <section className="owner-box">
          <h3>Taken off</h3>
          <ul className="owner-rows">
            {off.map(look => (
              <li key={look.id} className="owner-row">
                <GlowTile look={drawOf(look)} points={points} className="owner-row-art" dim />
                <span className="owner-row-name">{look.name}</span>
                <span className="owner-row-actions"><button type="button" className="btn" aria-label={`Put ${look.name} back`} onClick={() => change(current => putBackLook(current, look.id))}>Put back</button></span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {canReset && (
        <section className="owner-box" data-testid="owner-arrived">
          <h3>As it arrived</h3>
          <p>{asking ? 'Your added looks, names and order go. Playlists that use only the original looks stay.' : 'Put the original looks back, in their original order.'}</p>
          <div className="owner-actions">
            {asking
              ? <><button type="button" className="btn primary" disabled={busy} data-testid="owner-arrived-yes" onClick={() => { setAsking(false); onArrived(); }}>Put it back</button><button type="button" className="btn" onClick={() => setAsking(false)}>Keep mine</button></>
              : <button type="button" className="btn" disabled={busy} data-testid="owner-arrived-ask" onClick={() => setAsking(true)}>Put back as it arrived</button>}
          </div>
        </section>
      )}
    </div>
  );
}

export function LooksAdd({ project, set, change, points, capabilities, onPreview, previewing }) {
  const [feeling, setFeeling] = useState('');
  const looks = ownerLooks(project, set);
  const all = ownerCollection(capabilities);
  const feelings = OWNER_FEELINGS.filter(item => all.some(look => look.feeling === item.id));
  const shown = all.filter(look => !feeling || look.feeling === feeling);
  return (
    <div className="owner-body">
      <div className="owner-head">
        <a className="piece-icon" href={ownerHash()} aria-label="Back to looks" title="Looks"><Back /></a>
        <h2>Add looks</h2>
      </div>
      <div className="owner-chips" role="group" aria-label="Feeling">
        {[{ id: '', name: 'All' }, ...feelings].map(item => (
          <button key={item.id} type="button" className="owner-chip" aria-pressed={feeling === item.id} onClick={() => setFeeling(item.id)}>{item.name}</button>
        ))}
      </div>
      {all.length === 0 && <p className="owner-note">Your piece needs a card update before it can play these. The maker can do that.</p>}
      <ul className="piece-look-grid" data-testid="owner-collection">
        {shown.map(item => {
          const held = looks.find(look => look.patternId === item.patternId);
          const mine = held?.from === 'collection';
          const draw = drawPattern(item.patternId, capabilities);
          return (
            <li key={item.patternId} className="owner-pick" data-previewing={previewing === item.patternId ? 'yes' : undefined}>
              <button type="button" className="piece-look" aria-label={`See ${item.name}`} aria-pressed={previewing === item.patternId}
                onClick={() => onPreview({ ...item, draw })}>
                <GlowTile look={draw} points={points} live={previewing === item.patternId} />
                <span className="piece-look-name">{item.name}</span>
              </button>
              {held && !mine
                ? <span className="owner-pick-on"><Check />On it</span>
                : <button type="button" className="btn" aria-pressed={mine} data-testid={`owner-add-${item.patternId}`} aria-label={mine ? `Take ${item.name} off` : `Add ${item.name}`}
                  onClick={() => { onPreview({ ...item, draw }); change(current => (mine ? removeLook(current, held.id) : addCollectionLook(project, current, item.patternId, item.name))); }}>
                  {mine ? <><Check />Added</> : <><Plus />Add</>}</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import { useState } from 'react';

// A name match is a visible suggestion for a new piece only. A card that
// reports a project must match by its project id, even when names differ.
function suggestedProject(piece, projects, cards) {
  const observed = cards.find(card => card.id === piece.cardId)?.projectId;
  const matches = observed
    ? projects.filter(project => project.embeddedProjectId === observed)
    : projects.filter(project => project.title?.trim().toLowerCase() === piece.name.toLowerCase());
  return matches.length === 1 ? matches[0].id : '';
}

export function usePieceProjects(pieces, projects, cards = []) {
  const [shared, setShared] = useState('');
  const [choices, setChoices] = useState({});
  const all = pieces.length > 1 && projects.find(project => project.id === shared);
  const keys = pieces.map((piece, index) => {
    if (piece.cardId) return piece.cardId;
    const previous = pieces.slice(0, index).filter(row => row.name === piece.name).length;
    return `${previous}:${piece.name}`;
  });
  const assigned = pieces.map((piece, index) => {
    const selected = all ? all.id : choices[keys[index]] ?? suggestedProject(piece, projects, cards);
    return { ...piece, projectId: projects.some(project => project.id === selected) ? selected : '' };
  });
  const options = projects.map(project => <option key={project.id} value={project.id}>{project.label || project.title}</option>);
  const fields = pieces.length ? (
    <div className="artworks-plug">
      {pieces.length > 1 && (
        <label className="artworks-plug">
          Use one project for all pieces
          <select className="pm-input" aria-label="Project for the pieces" value={all?.id || ''} onChange={event => setShared(event.target.value)}>
            <option value="">Choose separately</option>
            {options}
          </select>
        </label>
      )}
      {all ? <p className="artworks-hint">All {pieces.length} pieces will use {all.label || all.title}.</p> : assigned.map((piece, index) => (
        <label className="artworks-plug" key={keys[index]}>
          Project for {piece.name}
          <select className="pm-input" aria-label={`Project for ${piece.name}`} value={piece.projectId} onChange={event => {
            const id = event.target.value;
            setChoices(previous => ({ ...previous, [keys[index]]: id }));
          }}>
            <option value="">Choose a project</option>
            {options}
          </select>
        </label>
      ))}
      <p className="artworks-hint">Choose a saved project for each piece. This does not copy a design from a card.</p>
    </div>
  ) : null;
  return { fields, assigned, ready: assigned.every(piece => piece.projectId) };
}

// Keep labels out of project titles, so Rename, exports and writes still
// use the original names. Build before filtering by account or search.
function person(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+\([^()]+\)$/, '') : '';
}

function detail(project) {
  const creator = person(project.createdBy);
  const editor = person(project.lastEditor);
  return [
    project.revision ? `v${project.revision}` : '',
    creator ? `by ${creator}` : editor ? `edited by ${editor}` : '',
  ].filter(Boolean).join(' · ');
}

export function onlineProjectLabels(projects) {
  const groups = new Map();
  const labels = new Map();
  for (const project of projects) {
    if (!project?.id || labels.has(project.id)) continue;
    const title = String(project.title || project.name || 'Untitled Project');
    labels.set(project.id, title);
    const key = title.trim().toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(project);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const details = group.map(detail);
    group.forEach(({ id }, index) => {
      const parts = [labels.get(id), details[index]];
      const peers = group.filter((_, other) => details[other] === details[index] && index !== other);
      if (peers.length || !details[index]) {
        let width = 4;
        while (width < id.length && peers.some(other => other.id.slice(-width) === id.slice(-width))) width++;
        parts.push(`#${id.slice(-width)}`);
      }
      labels.set(id, parts.filter(Boolean).join(' · '));
    });
  }
  return labels;
}

export function assignmentOptions(projects, assignments, requestedId) {
  const assigned = new Set(assignments.map(item => item.projectId));
  const available = projects.filter(project => !assigned.has(project.id));
  return { available, selectedId: available.some(project => project.id === requestedId) ? requestedId : '' };
}

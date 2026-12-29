// One list shape for the Home screen: online projects, projects saved in this
// browser, and remembered files on this computer all become the same item.
import { projectSummary, readProjectSummary } from './projectSummary.js';
import { onlineProjectLabels } from './onlineProjectLabels.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';

function toMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasSvg(project) {
  return typeof project?.layout?.svgText === 'string' && project.layout.svgText.trim().length > 0;
}

function onlineItem(project, archived, labels) {
  const summary = readProjectSummary(project.summary);
  return {
    key: `online:${project.id}`,
    source: 'online',
    id: String(project.id),
    title: String(project.title || project.name || 'Untitled Project'),
    label: labels.get(project.id),
    summary,
    updatedAt: toMs(project.updatedAt),
    archived: archived || project.archived === true,
    boundCardId: String(project.boundCardId || ''),
    hasArtwork: project.hasArtwork === true || summary?.art === true,
    raw: project,
  };
}

function deviceItem(record) {
  let summary = null;
  try { summary = projectSummary(record.project); } catch { summary = null; }
  return {
    key: `device:${record.id}`,
    source: 'device',
    id: String(record.id),
    title: String(record.name || record.project?.name || 'Untitled Project'),
    summary,
    updatedAt: toMs(record.updatedAt ?? record.savedAt),
    archived: false,
    boundCardId: '',
    hasArtwork: hasSvg(record.project),
    raw: record,
  };
}

function fileItem(entry) {
  const summary = readProjectSummary(entry.summary);
  return {
    key: `file:${entry.key}`,
    source: 'file',
    id: String(entry.key),
    title: String(entry.projectName || entry.fileName || 'Untitled Project'),
    summary,
    updatedAt: toMs(entry.updatedAt ?? entry.savedAt ?? entry.openedAt),
    archived: false,
    boundCardId: '',
    hasArtwork: entry.hasArtwork === true || summary?.art === true,
    raw: entry,
  };
}

export function buildHomeItems({ onlineProjects = [], archivedProjects = [], browserRecords = [], fileEntries = [] } = {}) {
  const labels = onlineProjectLabels([...onlineProjects, ...archivedProjects]);
  return [
    ...onlineProjects.filter(Boolean).map(project => onlineItem(project, false, labels)),
    ...archivedProjects.filter(Boolean).map(project => onlineItem(project, true, labels)),
    ...browserRecords.filter(Boolean).map(deviceItem),
    ...fileEntries.filter(Boolean).map(fileItem),
  ];
}

const PAGE_SOURCE = { online: 'online', device: 'device', files: 'file' };
const FILTER_SOURCE = { online: 'online', device: 'device', browser: 'device', files: 'file', file: 'file' };

// page: which Home page. filter: 'all' | 'online' | 'device' | 'files'.
// hasArtwork and onCard narrow further when true.
export function filterHomeItems(items, {
  page = 'recent', query = '', filter = 'all', connectedCardId = '', readiness, hasArtwork = false, onCard = false,
} = {}) {
  const needle = String(query || '').trim().toLowerCase();
  const source = PAGE_SOURCE[page] || FILTER_SOURCE[String(filter || '').toLowerCase()] || '';
  const card = String(connectedCardId || '').toLowerCase();
  // The library remembers every project once saved to this card. Only the
  // connected card can identify which one is installed now. Resolve this
  // before search, so narrowing the list cannot turn a guess into a match.
  const projectId = card && card === String(readiness?.cardId || '').toLowerCase()
    ? installedProjectIdFromCardStatus(readiness) : '';
  const matches = projectId ? items.filter(item => item.source === 'online'
    && String(item.boundCardId || '').toLowerCase() === card
    && item.raw?.embeddedProjectId === projectId) : [];
  const installed = matches.length === 1 ? matches[0] : null;
  return items.filter(item => {
    if (page === 'archived' ? !item.archived : item.archived) return false;
    if (source && item.source !== source) return false;
    if (needle && !(item.label || item.title).toLowerCase().includes(needle)) return false;
    if (hasArtwork && !item.hasArtwork) return false;
    if (onCard && item !== installed) return false;
    return true;
  }).map(item => ({ ...item, onCard: item === installed }));
}

export function sortHomeItems(items, sort = 'recent') {
  const copy = [...items];
  if (sort === 'name') {
    return copy.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || b.updatedAt - a.updatedAt);
  }
  if (sort === 'leds') {
    return copy.sort((a, b) => (b.summary?.leds ?? -1) - (a.summary?.leds ?? -1) || b.updatedAt - a.updatedAt);
  }
  return copy.sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title));
}

export function recentHomeItems(items, n = 5) {
  const recent = sortHomeItems(items.filter(item => !item.archived), 'recent').slice(0, Math.max(0, n));
  return distinguishFileCopies(recent);
}

// Show the basename only for files whose titles collide in this view.
export function distinguishFileCopies(items) {
  const counts = new Map();
  for (const { source, title } of items) {
    if (source === 'file') counts.set(title, (counts.get(title) || 0) + 1);
  }
  return items.map(item => {
    if (item.source !== 'file' || counts.get(item.title) < 2) return item;
    const name = String(item.raw?.fileName || '').split(/[\\/]/).pop();
    if (!name) return item;
    return { ...item, label: item.raw.projectName && item.title !== name ? `${item.title} · ${name}` : name };
  });
}

// "Just now", "5 minutes ago", "Yesterday", "4 days ago", "3 months ago".
export function relativeTime(ms, now = Date.now()) {
  const then = toMs(ms);
  if (!then) return '';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 30) return plural(days, 'day');
  const months = Math.floor(days / 30);
  if (months < 12) return plural(months, 'month');
  return plural(Math.floor(days / 365) || 1, 'year');
}

import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import { readFileSync } from 'node:fs';
import { cardSoftwareToSend, customerCheckLine, dailyCheckRowLine } from './dailyCheckWords.js';
import { likelyCause, reportTitle, triedText } from './darkPiece.js';

// Render the list's actual view with the same places before and after the
// owner reports arrive. No router, account or card connection is needed.
const source = name => readFileSync(new URL(`../components/projects/${name}`, import.meta.url), 'utf8');
const list = source('ArtworksList.jsx');
const reportsView = source('DarkReports.jsx').replace(/^import .*;$/gm, '').replaceAll('export function', 'function');
const { code } = transformSync(reportsView + '\nfunction List() { return (' +
  list.slice(list.indexOf('<section className="artworks-list"'), list.lastIndexOf('</section>') + 10) + '); }', { loader: 'jsx' });
const report = { id: 'r1', artworkId: 'first', name: 'Lotus', replyEmail: 'owner@example.test' };

function render(reports, hash = '', problem = '', canAdd = true) {
  const deps = {
    React, useState: React.useState, useRef: React.useRef, useEffect: React.useEffect,
    window: { location: { hash } }, likelyCause, reportTitle, triedText,
    dark: { reports, problem, answer: assert.fail }, reportsRef: { current: null },
    canAdd, canManage: true, hasAny: true, editing: false, form: null, addRequest: null,
    connectedUnattached: false, offer: null, busy: '', justMade: null, notice: '', together: null, wallId: '',
    isCustomer: false, currentArtwork: null, library: {}, projects: [], role: 'owner', connectedCardId: '', now: 0,
    onOpenPiece: null, sendActionFor: () => null, readProjectSummary: () => null, artworkStatus: () => 'Ready',
    isOwner: true, firmwareRelease: null, cardSoftwareToSend, customerCheckLine, dailyCheckRowLine,
    PiecePicture: () => null, IconTogether: () => null, IconRefresh: () => null,
    grouped: ['first', 'second'].map(id => ({
      place: { id, name: id }, artworks: [id, id + '-other'].map(key => ({ id: key, cardId: key, projectId: key, name: key })),
    })),
  };
  const List = new Function(...Object.keys(deps), code + '\nreturn List;')(...Object.values(deps));
  return renderToStaticMarkup(React.createElement(List));
}

test('a late service report cannot push either place’s All together button down', () => {
  const pending = render(null);
  const loaded = render([report]);
  const lastPlaceControl = loaded.lastIndexOf('aria-label="All together"');
  assert.ok(lastPlaceControl > 0);
  assert.ok(loaded.indexOf('data-testid="dark-report"') > lastPlaceControl, 'full reports follow the place controls');
  assert.match(pending, /class="dark-reports-slot"/);
  assert.match(loaded, /class="dark-reports-slot"/);
  const open = loaded.indexOf('data-testid="dark-reports-open"');
  assert.ok(open > 0 && open < loaded.indexOf('aria-label="All together"'));
  assert.doesNotMatch(pending, /data-testid="dark-reports-open"/);
  assert.match(loaded, /Reports from owners, 1 open. Lotus is dark/);
  assert.match(loaded, /data-testid="artwork-told"/);
  assert.match(source('dark-reports.css'), /\.artworks-told\s*\{[^}]*position:\s*absolute/);
});

test('the count opens the linked report, otherwise the list, without answering anything', () => {
  const Button = new Function('React', 'reportTitle', code + '\nreturn DarkReportsButton;')(React, reportTitle);
  const events = [];
  const target = id => ({ focus: () => events.push('focus ' + id), scrollIntoView: () => events.push('show ' + id) });
  let linked = target('linked');
  const panelRef = { current: { ...target('reports'), querySelector: selector => selector === '[data-linked="yes"]' && linked } };
  const button = Button({ reports: [report], panelRef }).props.children;
  assert.deepEqual(events, []);
  button.props.onClick();
  linked = null;
  button.props.onClick();
  assert.deepEqual(events, ['focus linked', 'show linked', 'focus reports', 'show reports']);
});

test('linked and seen reports retain their actions and remain readable after a failed answer', () => {
  const linked = render([report], '#report=r1');
  assert.match(linked, /data-seen="no" data-linked="yes"/);
  assert.match(linked, /data-testid="dark-report-seen"/);
  const failed = render([{ ...report, seenAt: '2026-12-27T20:55:00Z' }], '#report=r1', 'Try again');
  assert.match(failed, /role="alert">Try again/);
  assert.match(failed, /data-seen="yes" data-linked="yes"/);
  assert.doesNotMatch(failed, /data-testid="dark-report-seen"/);
  assert.match(failed, /data-testid="dark-report-back"/);
  assert.match(failed, /mailto:owner@example.test/);
  assert.doesNotMatch(render([report], '', '', false), /dark-reports|artwork-told/);
});

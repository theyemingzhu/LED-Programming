// What this browser lets a page do with a piece on the local network. Tests run
// on http, where neither real check fires, so they set the two flags.
import { directProbingBlocked } from '../../lib/cardPicker.js';

const TEST_SERVER = import.meta.env?.VITE_LW_TEST_SERVER === '1';

// iPhone, iPad and Safari refuse every request from the website to a card.
export const probingBlocked = () => (TEST_SERVER && typeof globalThis.__lwProbingBlocked === 'boolean' ? globalThis.__lwProbingBlocked : directProbingBlocked());
// Only a secure page gets the browser's own question about devices on the network.
export const pageIsSecure = () => (TEST_SERVER && typeof globalThis.__lwSecure === 'boolean' ? globalThis.__lwSecure : window.location.protocol === 'https:');

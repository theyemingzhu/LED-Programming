import React from 'react';
import fonts from '@fontsource-variable/hanken-grotesk/index.css?inline';
import player from './client/client.css?inline';
import { createRoot } from 'react-dom/client';
import ClientApp from './client/ClientApp.jsx';
// Bring the player's styles with its controls. A phone may have left the
// internet for the card's network by the time a separate sheet is requested.
const style = document.createElement('style');
style.textContent = fonts + '\n' + player;
document.head.append(style);
createRoot(document.getElementById('root')).render(<ClientApp />);

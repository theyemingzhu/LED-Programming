import React from 'react';
import '@fontsource-variable/hanken-grotesk';
import { createRoot } from 'react-dom/client';
import ClientApp from './client/ClientApp.jsx';
createRoot(document.getElementById('root')).render(<ClientApp />);

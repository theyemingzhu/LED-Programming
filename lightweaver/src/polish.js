// Fit and finish, loaded once at start: the shared stylesheet and the field feel.
import './styles/polish.css';
import { installFieldFeel } from './lib/fieldFeel.js';
import { applyWorkspacePrefs } from './lib/workspacePrefs.js';

installFieldFeel();
applyWorkspacePrefs();

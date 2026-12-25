// The panel of each Stage source, shown at the right when its chip is tapped.
// A panel gets { active, strips, projectId } and stays mounted while its source
// is on, so it can keep listening while another panel is in front.
import MusicPanel from './panels/MusicPanel.jsx';
import VoicePanel from './panels/VoicePanel.jsx';
import RoomPanel from './panels/RoomPanel.jsx';
import BreathPanel from './panels/BreathPanel.jsx';

export const stagePanels = { music: MusicPanel, voice: VoicePanel, room: RoomPanel, breath: BreathPanel };

// The side panel of each Stage source. Later work puts its React component here
// (props: { active, strips, projectId }); Stage shows a placeholder until then.
// A panel stays mounted while its source is on, so it may keep listening while
// another panel is in front.
export const stagePanels = { music: null, voice: null, room: null, breath: null };

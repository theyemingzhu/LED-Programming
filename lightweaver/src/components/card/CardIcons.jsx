// Small inline icons for Card Home's tools and doors. One stroke weight, one
// grid (20 units, 1.6 stroke), drawn here instead of pulled from a library so
// the Card page does not grow a dependency for six shapes. Every icon is
// decorative on its own: the button that wears it carries the aria-label and
// the title tooltip, so a screen reader hears the name once.
function Icon({ children, size = 18, ...rest }) {
  return (
    <svg
      className="lw-icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

/** Recovery: a ring buoy. */
export function IconRecovery(props) {
  return (
    <Icon {...props}>
      <circle cx="10" cy="10" r="7" />
      <circle cx="10" cy="10" r="2.8" />
      <path d="M5 5l2.9 2.9M12.1 12.1L15 15M15 5l-2.9 2.9M7.9 12.1L5 15" />
    </Icon>
  );
}

/** Hardware: a chip with pins. */
export function IconHardware(props) {
  return (
    <Icon {...props}>
      <rect x="5.5" y="5.5" width="9" height="9" rx="1.5" />
      <path d="M8.5 2.5v3M11.5 2.5v3M8.5 14.5v3M11.5 14.5v3M2.5 8.5h3M2.5 11.5h3M14.5 8.5h3M14.5 11.5h3" />
    </Icon>
  );
}

/** Support: a question mark in a circle. */
export function IconSupport(props) {
  return (
    <Icon {...props}>
      <circle cx="10" cy="10" r="7.2" />
      <path d="M7.9 8a2.2 2.2 0 1 1 3.1 2c-.7.4-1 .8-1 1.6" />
      <path d="M10 14.2v.1" />
    </Icon>
  );
}

/** Board Manager: a board with a socket row. */
export function IconBoard(props) {
  return (
    <Icon {...props}>
      <rect x="2.8" y="4.5" width="14.4" height="11" rx="1.6" />
      <path d="M6 8h2.5M6 12h8M11.5 8H14" />
    </Icon>
  );
}

/** Layout: a placement grid. */
export function IconLayout(props) {
  return (
    <Icon {...props}>
      <rect x="3" y="3" width="14" height="14" rx="1.8" />
      <path d="M3 8.5h14M8.5 8.5V17" />
    </Icon>
  );
}

/** A saved design in a folder. */
export function IconSavedWork(props) {
  return (
    <Icon {...props}>
      <path d="M3 7V5a1.5 1.5 0 0 1 1.5-1.5h4L11 6h4.5A1.5 1.5 0 0 1 17 7.5v6.75a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.25V7Z" />
      <path d="M3 8.5h14" />
    </Icon>
  );
}

/** A disclosure chevron pointing right. */
export function IconChevron(props) {
  return (
    <Icon size={14} {...props}>
      <path d="M7.5 4.5L13 10l-5.5 5.5" />
    </Icon>
  );
}

/** Refresh: a circular arrow, for a manual re-read. */
export function IconRefresh(props) {
  return (
    <Icon {...props}>
      <path d="M16.5 10a6.5 6.5 0 1 1-2-4.7" />
      <path d="M16 3v3.6h-3.6" />
    </Icon>
  );
}

/** Play: a triangle. */
export function IconPlay(props) {
  return (
    <Icon {...props}>
      <path d="M6.5 4.5v11l9-5.5z" />
    </Icon>
  );
}

/** Pause: two bars. */
export function IconPause(props) {
  return (
    <Icon {...props}>
      <path d="M7 4.5v11M13 4.5v11" />
    </Icon>
  );
}

/** Together: three lights in a row, for a whole place at once. */
export function IconTogether(props) {
  return (
    <Icon {...props}>
      <circle cx="4.5" cy="10" r="2.2" />
      <circle cx="10" cy="10" r="2.2" />
      <circle cx="15.5" cy="10" r="2.2" />
    </Icon>
  );
}

/** Close: a cross, to remove something small. */
export function IconClose(props) {
  return (
    <Icon {...props}>
      <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
    </Icon>
  );
}

/** Off and on. */
export function IconPower(props) {
  return (
    <Icon {...props}>
      <path d="M10 3v6" />
      <path d="M6 5.6a6.4 6.4 0 1 0 8 0" />
    </Icon>
  );
}

/** Grip: two lines, for something that can be dragged. */
export function IconGrip(props) {
  return (
    <Icon {...props}>
      <path d="M4.5 7.5h11M4.5 12.5h11" />
    </Icon>
  );
}

/** Keep the text beside the mark. Shape distinguishes each state without colour. */
export function CardStatusIcon({ tone = 'idle' }) {
  return (
    <Icon size={16} className="lw-icon card-status-icon" data-tone={tone}>
      {tone === 'warning' ? <path d="M10 2 19 18H1ZM10 8v4m0 3v.1" /> : <>
        <circle cx="10" cy="10" r="8" />
        <path d={tone === 'ok' ? 'm6 10 3 3 5-6' : tone === 'waiting' ? 'M10 5v5l3 2' : 'M7 10h6'} />
      </>}
    </Icon>
  );
}

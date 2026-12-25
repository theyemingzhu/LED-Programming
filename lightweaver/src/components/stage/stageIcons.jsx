// Stage's own line icons: the same thin stroke as the tool strip (stroke currentColor).
const PATHS = {
  hands: <path d="M6 8.500V3.200a1.100 1.100 0 0 1 2.200 0V7.500l3.200.7c.9.200 1.500 1 1.300 1.900l-.6 3.200c-.1.700-.8 1.200-1.500 1.200H7.400c-.5 0-.9-.2-1.200-.6L3.500 10.300c-.9-1.200.6-2.400 1.600-1.500z"/>,
  music: <><path d="M6 12V3.500l7-1.500v8.500"/><circle cx="4.300" cy="12" r="1.700"/><circle cx="11.300" cy="10.500" r="1.700"/></>,
  voice: <><rect x="6" y="1.500" width="4" height="8" rx="2"/><path d="M3.500 7.500a4.500 4.500 0 0 0 9 0M8 12v2.500M5.500 14.500h5"/></>,
  room: <path d="M2 7.500 8 2.500l6 5M3.500 6.500v7h9v-7M6.500 13.500v-4h3v4"/>,
  breath: <path d="M1.500 5h7.700a1.800 1.800 0 1 0-1.800-1.800M1.500 8h11a1.900 1.900 0 1 1-1.900 1.900M1.500 11h5.300a1.700 1.700 0 1 1-1.7 1.7"/>,
  trail: <><path d="M2 13c3-.5 4-2 5-4.500S9.500 4.500 12 4"/><circle cx="12.500" cy="4" r="1.200"/></>,
  glow: <><circle cx="8" cy="8" r="2"/><circle cx="8" cy="8" r="5.500"/></>,
  spark: <path d="M8 1.500v3M8 11.500v3M1.500 8h3M11.500 8h3M3.400 3.400l2.100 2.100M10.500 10.500l2.100 2.100M12.600 3.400l-2.100 2.100M5.500 10.500l-2.1 2.1"/>,
  done: <path d="M3 8.500 6.500 12 13 4.500"/>,
};

export function StageIcon({ name }) {
  return (
    <svg className="stg-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name]}
    </svg>
  );
}

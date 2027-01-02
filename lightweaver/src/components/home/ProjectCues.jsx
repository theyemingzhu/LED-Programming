function ProjectIcon({ children }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

export function RecoveryTime({ lastSaved }) {
  const date = lastSaved ? new Date(lastSaved) : null;
  return (
    <span className="home-recovery-time">
      <ProjectIcon><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></ProjectIcon>
      <span>
        {date && Number.isFinite(date.getTime()) ? (
          <>Automatic recovery · <span className="home-recovery-detail">
            <time dateTime={date.toISOString()} title={date.toLocaleString()}>
              {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </time> · This browser
          </span></>
        ) : <>No recovery copy yet · <span className="home-recovery-detail">This browser</span></>}
      </span>
    </span>
  );
}

export function CopyIcon() {
  return <ProjectIcon><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></ProjectIcon>;
}

export function EmptyCollection({ children }) {
  return (
    <span className="home-empty-state">
      <ProjectIcon><path d="M3 7V5a1 1 0 0 1 1-1h6l3 3h7a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18" /></ProjectIcon>
      <span>{children}</span>
    </span>
  );
}

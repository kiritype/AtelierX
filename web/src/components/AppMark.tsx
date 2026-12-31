// The app icon and name, at the left of each screen's header.
export function AppMark({ size = 20, name = true }: { size?: number; name?: boolean }) {
  return (
    <span className="app-mark">
      <svg width={size} height={size} viewBox="0 0 64 64" fill="var(--action-bg)"
        role="img" aria-hidden={name} aria-label={name ? undefined : 'AtelierX'}>
        <rect width="64" height="64" rx="14" />
        <path d="M12 14h40a4 4 0 0 1 4 4v22a4 4 0 0 1-4 4H28l-10 8v-8h-6a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4z" fill="#fff" />
        <path d="M26 19h12l1.5 8.5L32 40l-7.5-12.5z" />
        <circle cx="32" cy="28" r="1.6" fill="#fff" />
        <path d="M32 29.5V40" stroke="#fff" strokeWidth="1.3" />
      </svg>
      {name && <span>AtelierX</span>}
    </span>
  );
}

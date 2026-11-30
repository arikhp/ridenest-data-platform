// RideNest brand mark: a map pin whose head is a wheel (rides that start and end in a neighbourhood).
// One component for the header, the welcome screen and the favicon (index.html holds the same drawing).
export function LogoMark({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="RideNest" className="logo-mark">
      <defs>
        <linearGradient id="rn-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4fd1c0" />
          <stop offset="1" stopColor="#1e9e8f" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="12" fill="url(#rn-bg)" />
      {/* pin */}
      <path d="M24 40c-6.5-7.6-11-13.3-11-19a11 11 0 0 1 22 0c0 5.7-4.5 11.4-11 19z" fill="#fff" />
      {/* wheel in the pin head */}
      <circle cx="24" cy="21" r="6.4" fill="none" stroke="#1e9e8f" strokeWidth="2.4" />
      <circle cx="24" cy="21" r="1.9" fill="#e9a23b" />
      <path d="M24 14.6v4.5M24 22.9v4.5M17.6 21h4.5M26 21h4.5" stroke="#1e9e8f" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark() {
  return <span className="wordmark">Ride<span>Nest</span></span>;
}

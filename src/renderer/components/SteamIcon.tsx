/** Simplified Steam glyph (monochrome, inherits currentColor). */
export function SteamIcon({ size = 16 }: { size?: number }): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="10" />
      <circle cx="15.2" cy="9.2" r="3.1" />
      <circle cx="15.2" cy="9.2" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="8.6" cy="15.6" r="2.2" />
      <path d="M2.6 14.2l5.1 2.1M10.6 14.7l2.6-3.7" strokeLinecap="round" />
    </svg>
  )
}

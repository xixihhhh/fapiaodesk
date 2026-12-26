export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="fd-logo-svg"
    >
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="4"
        fill="var(--surface)"
        stroke="var(--ink)"
        strokeWidth="1.8"
      />
      <line
        x1="8.5"
        y1="2.5"
        x2="8.5"
        y2="29.5"
        stroke="var(--hairline-strong)"
        strokeWidth="1.2"
        strokeDasharray="2 2"
      />
      <circle cx="5.2" cy="9" r="1.15" fill="var(--ink-muted)" />
      <circle cx="5.2" cy="16" r="1.15" fill="var(--ink-muted)" />
      <circle cx="5.2" cy="23" r="1.15" fill="var(--ink-muted)" />
      <rect
        x="11.5"
        y="6"
        width="14.5"
        height="7.5"
        rx="1"
        stroke="var(--ink)"
        strokeWidth="1.4"
      />
      <rect
        x="11.5"
        y="18.5"
        width="14.5"
        height="7.5"
        rx="1"
        stroke="var(--ink)"
        strokeWidth="1.4"
      />
      <line
        x1="11.5"
        y1="16"
        x2="26"
        y2="16"
        stroke="var(--ink-muted)"
        strokeWidth="1"
        strokeDasharray="2 1.5"
      />
      <ellipse cx="22.5" cy="9.75" rx="2.3" ry="1.65" fill="var(--vermilion)" />
    </svg>
  );
}

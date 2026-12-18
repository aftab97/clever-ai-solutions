// The Clever AI Solutions CA monogram (logo option I). One component for the console, login and client portal.
// "navy" on light backgrounds, "cobalt" on dark ones. Decorative by default: the wordmark next to it carries the name.
type Props = { size?: number; tone?: "navy" | "cobalt"; className?: string; title?: string };

export function Monogram({ size = 32, tone = "navy", className, title }: Props) {
  const bg = tone === "cobalt" ? "#1D4ED8" : "#0E1B2E";
  const a = tone === "cobalt" ? "#93C5FD" : "#60A5FA";
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className={className} role={title ? "img" : undefined}
      aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      <rect width="48" height="48" rx="12" fill={bg} />
      <path d="M27 14.5A10.5 10.5 0 1 0 27 33.5" fill="none" stroke="#FFFFFF" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M27.5 33L33.5 15L39.5 33" fill="none" stroke={a} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Display formatting shared by the admin UI and the client portal. No API or token code here.
export const formatDate = (v?: string | null) => (v ? new Date(v).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "—");
export const formatDay = (v?: string | null) => (v ? new Date(v).toLocaleDateString("en-GB", { dateStyle: "medium" }) : "—");

export function relativeTime(v?: string | null): string {
  if (!v) return "—";
  const mins = Math.floor((Date.now() - new Date(v).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDay(v);
}

export const gbp = (n: number) => `£${n.toLocaleString("en-GB")}`;

export const duration = (s: number | null | undefined) => (s == null ? "—" : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);

export const formatTime = (v?: string | null) =>
  v ? new Date(v).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

export const usd = (n: number | string | null | undefined, digits = 2) => (n == null || n === "" ? "—" : `$${Number(n).toFixed(digits)}`);

/** London clock time with seconds, for event timelines. */
export const clockTime = (v?: string | null) =>
  v ? new Date(v).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";

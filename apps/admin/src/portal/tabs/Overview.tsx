// Dashboard headline numbers, then the business profile exactly as the receptionist uses it. Read-only.
import { CalendarCheck, Moon, PhoneCall, UserPlus, Wrench } from "lucide-react";
import type { OfficeHours, PortalProfile, ViewingSchedule, WeekdayKey } from "@cas/shared/browser";
import { FieldList, SectionCard, StatTile, WeekTable } from "../components/display";
import { usePortal } from "../context";

const DAYS: { key: WeekdayKey; label: string }[] = [
  { key: "mon", label: "Mon" }, { key: "tue", label: "Tue" }, { key: "wed", label: "Wed" }, { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" }, { key: "sat", label: "Sat" }, { key: "sun", label: "Sun" },
];

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function every(schedule: ViewingSchedule): string | null {
  const day = Object.values(schedule).find((t) => t && t.length > 1);
  if (!day) return null;
  const m = toMin(day[1]!) - toMin(day[0]!);
  if (m % 60 === 0) return m === 60 ? "Every hour" : `Every ${m / 60} hours`;
  return `Every ${m} minutes`;
}

const hoursRows = (h: OfficeHours) =>
  DAYS.map((d) => ({ day: d.label, value: h[d.key] ? `${h[d.key]![0]} – ${h[d.key]![1]}` : null, empty: "Closed" }));

const viewingRows = (s: ViewingSchedule) =>
  DAYS.map((d) => {
    const t = s[d.key] ?? [];
    return { day: d.label, value: t.length ? (t.length === 1 ? t[0]! : `${t[0]} – ${t[t.length - 1]}`) : null, empty: "No viewings" };
  });

function Profile({ p, demo }: { p: PortalProfile; demo: boolean }) {
  const noViewingTimes = !Object.values(p.viewing_schedule).some((t) => t?.length);
  const site = p.website ? (p.website.startsWith("http") ? p.website : `https://${p.website}`) : null;
  return (
    <SectionCard title="Profile" subtitle="What your receptionist tells callers about you">
      <div className="space-y-6">
        <FieldList fields={[
          { label: "Name", value: p.name },
          { label: "Branch", value: p.branch_name },
          { label: "What the business does", value: p.description, wide: true },
          { label: "Address", value: p.address },
          { label: "Website", value: site && <a href={site} target="_blank" rel="noreferrer" className="text-primary-700 hover:underline">{p.website}</a> },
          { label: "Public phone", value: p.phone },
          { label: "Public email", value: p.email },
          { label: "Areas covered", value: p.areas.join(", "), wide: true },
        ]} />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <h4 className="mb-2 text-sm font-semibold text-gray-900">Opening hours</h4>
            <WeekTable rows={hoursRows(p.office_hours)} />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-gray-900">Viewing times</h4>
            <p className="mb-2 mt-0.5 text-xs text-gray-500">
              Slots the agent offers callers. When the agent can book viewings: the first and last start time each day.
              {noViewingTimes && (demo ? " None set, so this demo offers Monday to Friday, 9am to 5pm." : " None set.")}
            </p>
            <WeekTable rows={viewingRows(p.viewing_schedule)} />
          </div>
        </div>
        <FieldList fields={[
          { label: "A viewing every", value: every(p.viewing_schedule) ?? (noViewingTimes && demo ? "Every hour" : null) },
          { label: "Viewings per slot", hint: "Per property", value: String(p.viewing_capacity) },
        ]} />
      </div>
    </SectionCard>
  );
}

export function OverviewTab() {
  const { summary } = usePortal();
  const s = summary.stats;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-5">
        <StatTile icon={<PhoneCall className="h-5 w-5" />} label="Calls handled" value={s.calls} hint="Answered by your AI receptionist" />
        <StatTile icon={<CalendarCheck className="h-5 w-5" />} label="Viewings booked" value={s.viewings} />
        <StatTile icon={<Wrench className="h-5 w-5" />} label="Repairs logged" value={s.repairs} />
        <StatTile icon={<UserPlus className="h-5 w-5" />} label="Leads captured" value={s.leads} />
        <StatTile icon={<Moon className="h-5 w-5" />} label="Out-of-hours calls" value={s.outOfHoursCalls} hint="Calls outside your opening hours" />
      </div>
      <Profile p={summary.profile} demo={summary.demo} />
    </div>
  );
}

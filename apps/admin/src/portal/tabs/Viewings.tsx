// Viewings as a calendar (week, day, month or list). Opening one shows the property, who's viewing (masked)
// and the call it was booked on, without audio.
import { CallView } from "../../components/calls/CallView";
import { ViewingsCalendar } from "../../components/viewings/ViewingsCalendar";
import { Resource } from "../components/display";
import { useResource } from "../context";

export function ViewingsTab() {
  return (
    <Resource query={useResource("viewings")} empty={{ title: "No viewings booked yet", description: "Viewings your receptionist books from calls appear here." }}>
      {(rows) => <ViewingsCalendar viewings={rows} renderCall={(v) => (v.call ? <CallView call={v.call} /> : null)} />}
    </Resource>
  );
}

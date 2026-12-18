// Shown when a portal link is wrong, has been replaced, or the demo has ended. Points people to us.
import { Clock, Link2Off } from "lucide-react";
import { BrandMark, ContactCard } from "./components/notices";

const COPY = {
  invalid: { icon: Link2Off, title: "This link isn't valid", body: "It may have been mistyped or replaced with a newer link." },
  expired: { icon: Clock, title: "This demo has ended", body: "This demo link has expired. Contact Clever AI Solutions to see it again or to get started." },
  error: { icon: Link2Off, title: "Something went wrong", body: "We couldn't load this page. Please try again in a moment." },
} as const;

export function LinkProblem({ kind, businessName }: { kind: keyof typeof COPY; businessName?: string }) {
  const c = COPY[kind];
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 px-4 py-12">
      <BrandMark />
      <div className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-8 text-center shadow-sm">
        <c.icon className="mx-auto h-10 w-10 text-gray-400" />
        <h1 className="mt-4 text-lg font-semibold text-gray-900">{c.title}</h1>
        {businessName && kind === "expired" && <p className="mt-1 text-sm text-gray-500">AI receptionist demo for {businessName}</p>}
        <p className="mt-3 text-sm text-gray-600">{c.body}</p>
      </div>
      <div className="w-full max-w-md"><ContactCard /></div>
    </div>
  );
}

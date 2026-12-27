import { useEffect, useState } from "react";

interface Decision {
  artifactId: string;
  artifactTitle: string;
  threadId: string;
  question: string;
}

/** What agents are waiting for you to decide, each leading to its comment. */
export function Decisions({
  api,
}: {
  api: (path: string) => Promise<unknown>;
}) {
  const [decisions, setDecisions] = useState<Decision[]>([]);
  useEffect(() => {
    const load = () =>
      void api("/api/decisions")
        .then((value) =>
          setDecisions((value as { decisions: Decision[] }).decisions),
        )
        // The library stays usable without this list.
        .catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [api]);
  if (!decisions.length) return null;
  return (
    <section
      aria-label="Needs your decision"
      className="rounded-lg border border-amber-600/40 bg-amber-500/10 px-4 py-3 text-sm"
    >
      <h2 className="mb-1 font-semibold">
        Needs your decision ({decisions.length})
      </h2>
      <ul className="space-y-1">
        {decisions.map((decision) => (
          <li key={decision.threadId} className="truncate">
            <a
              className="underline underline-offset-2"
              href={`/?view=${decision.artifactId}&comment=${decision.threadId}`}
            >
              {decision.artifactTitle}
            </a>
            : {decision.question}
          </li>
        ))}
      </ul>
    </section>
  );
}

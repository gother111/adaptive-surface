import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { demonstrateContextPassport } from "./parser";
import type { ChatGptContextPassport, ContextPassportDemoIntent } from "./types";

const DEMO_INTENTS: Array<{ id: ContextPassportDemoIntent; label: string }> = [
  { id: "focus", label: "What should I focus on?" },
  { id: "collaboration", label: "How should you work with me?" },
  { id: "remember", label: "What do you remember?" },
];

export function ContextPassportPreview({ passport }: { passport: ChatGptContextPassport }) {
  const [intent, setIntent] = useState<ContextPassportDemoIntent>("focus");
  const demonstration = useMemo(
    () => demonstrateContextPassport(passport, intent),
    [intent, passport],
  );

  return (
    <section className="surface-subpanel p-4" aria-labelledby="context-passport-demo-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
            Try imported context
          </p>
          <h3 id="context-passport-demo-title" className="mt-1 text-base font-semibold">
            Feel the difference
          </h3>
        </div>
        <Badge variant="secondary">Deterministic preview</Badge>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" aria-label="Context demonstration prompts">
        {DEMO_INTENTS.map((item) => (
          <Button
            key={item.id}
            type="button"
            size="sm"
            variant={intent === item.id ? "secondary" : "outline"}
            aria-pressed={intent === item.id}
            onClick={() => setIntent(item.id)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      <div className="mt-4 rounded-[var(--m3-shape-md)] border border-border bg-surface-2 p-4" aria-live="polite">
        <p className="text-sm font-semibold">{demonstration.title}</p>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{demonstration.explanation}</p>
        {demonstration.cards.length ? (
          <ul className="mt-3 space-y-2">
            {demonstration.cards.map((card) => (
              <li key={card.id} className="rounded-[var(--m3-shape-sm)] border border-border/70 bg-surface-1 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{categoryLabel(card.category)}</Badge>
                  <span className="text-[11px] text-muted-foreground">
                    {card.provenance.authorRole === "user" ? "You wrote this" : "You accepted this ChatGPT reference"}
                  </span>
                </div>
                <p className="mt-2 text-sm leading-6">{card.statement}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">No accepted card matches this view yet.</p>
        )}
      </div>

      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        This preview uses only accepted cards. It does not call a model or send context anywhere.
      </p>
    </section>
  );
}

function categoryLabel(category: ChatGptContextPassport["cards"][number]["category"]): string {
  if (category === "working-style") return "Working style";
  return `${category.charAt(0).toUpperCase()}${category.slice(1)}`;
}

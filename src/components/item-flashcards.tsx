import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Layers, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";

import { TypingDots } from "@/components/thinking";
import { Button } from "@/components/ui/button";
import { NoProviderError } from "@/lib/ai/chat";
import { wordCount } from "@/lib/chunk";
import { db, type Flashcard, type Item } from "@/lib/db";
import { createCard, deleteCard, generateCards } from "@/lib/flashcards";
import { neurons } from "@/lib/neurons";

/** The form for writing a card by hand. */
export function CardForm({ itemId, onDone, autoFocus = false }: { itemId: string; onDone?: () => void; autoFocus?: boolean }) {
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const ready = front.trim() !== "" && back.trim() !== "";
  return (
    <form
      className="animate-rise grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        void createCard(itemId, front, back).then(() => {
          setFront("");
          setBack("");
          onDone?.();
        });
      }}
    >
      <label className="grid gap-1 text-fine text-muted-foreground">
        Question
        <textarea className="field w-full resize-y text-foreground" rows={2} value={front} autoFocus={autoFocus} onChange={(event) => setFront(event.target.value)} />
      </label>
      <label className="grid gap-1 text-fine text-muted-foreground">
        Answer
        <textarea className="field w-full resize-y text-foreground" rows={2} value={back} onChange={(event) => setBack(event.target.value)} />
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready}>
          Add card
        </Button>
        {onDone ? (
          <Button type="button" variant="ghost" size="sm" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

export function CardList({ cards }: { cards: Flashcard[] }) {
  return (
    <ul className="stagger overflow-hidden rounded-md border border-border">
      {cards.map((card, index) => (
        <li key={card.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-2 pr-1 pl-3 ${index > 0 ? "border-t border-border" : ""}`}>
          <div className="min-w-0">
            <p className="break-words text-caption-strong">{card.front}</p>
            <p className="mt-0.5 break-words text-caption text-muted-foreground">{card.back}</p>
          </div>
          <Button variant="ghost" size="icon" aria-label={`Delete card: ${card.front}`} onClick={() => void deleteCard(card.id)}>
            <Trash2 aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** Flashcards on an item (feature 37): made by AI from its text, or written by hand. */
export function ItemFlashcards({ item }: { item: Item }) {
  const cards = useLiveQuery(() => db.flashcards.where("itemId").equals(item.id).toArray(), [item.id]);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const hasText = wordCount(item.content) >= 8;

  const generate = async (force = false) => {
    setBusy(true);
    setNote(null);
    try {
      const made = await generateCards(item.id, force);
      setNote(made === 0 ? "No new cards came back this time. Please try again." : `${made} ${made === 1 ? "card" : "cards"} added. They're ready to review now.`);
    } catch (error) {
      if (error instanceof NoProviderError && error.reason === "all-failed") {
        neurons.set({ statuses: error.statuses, onRetry: () => void generate(true) });
      } else if (error instanceof NoProviderError) {
        setNote("Add an AI provider in Settings to make cards automatically. You can still write them by hand.");
      } else {
        setNote("That didn't work this time. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-card mt-4" aria-labelledby="flashcards-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="flashcards-heading" className="flex items-center gap-1.5 text-fine text-muted-foreground">
          <Layers className="size-3.5" aria-hidden />
          Flashcards{cards && cards.length > 0 ? ` · ${cards.length}` : ""}
        </h2>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" disabled={busy || !hasText} onClick={() => void generate()}>
            {busy ? <TypingDots className="text-primary underline underline-offset-2" /> : <Sparkles aria-hidden />}
            {busy ? "Writing cards" : "Make cards with AI"}
          </Button>
          <Button variant="ghost" size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Plus aria-hidden />
            Write one
          </Button>
        </div>
      </div>
      {adding ? (
        <div className="mt-3">
          <CardForm itemId={item.id} autoFocus onDone={() => setAdding(false)} />
        </div>
      ) : null}
      {cards && cards.length > 0 ? (
        <div className="mt-3">
          <CardList cards={cards} />
          <Link to="/review" className="mt-2 inline-block text-caption text-primary">
            Review cards
          </Link>
        </div>
      ) : null}
      {note ? (
        <p className="mt-2 text-caption text-muted-foreground" role="status">
          {note}
        </p>
      ) : null}
    </section>
  );
}

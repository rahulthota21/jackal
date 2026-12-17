import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Bell, BellRing, Check } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { db, type Item } from "@/lib/db";
import {
  activeReminder,
  askNotifications,
  clearReminder,
  completeReminder,
  describeDue,
  dueReminders,
  reminderPresets,
  setReminder,
  snoozeReminder,
} from "@/lib/reminders";
import { TYPE_META } from "@/lib/item-meta";

function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "Remind me" on an item (feature 20). */
export function RemindMenu({ item }: { item: Item }) {
  const reminder = useLiveQuery(() => activeReminder(item.id), [item.id]);
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState("");

  const set = async (at: number) => {
    await setReminder(item.id, at);
    // Asked here because it needs a click; the reminder is saved either way.
    const allowed = await askNotifications();
    toast(`Reminder set for ${describeDue(at).toLowerCase()}`, {
      description: allowed
        ? "You'll get a notification if Second Brain is open in a tab then. Otherwise it's waiting on Home."
        : "It will show on Home and as a message here when the app is open.",
    });
  };

  const presets = reminderPresets();
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={reminder ? `Reminder: ${describeDue(reminder.dueAt)}. Change` : "Remind me"}>
            {reminder ? <BellRing className="text-primary" aria-hidden /> : <Bell aria-hidden />}
            {reminder ? describeDue(reminder.dueAt) : "Remind me"}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {presets.map((preset) => (
            <DropdownMenuItem key={preset.key} className="min-h-9 justify-between gap-6 pointer-coarse:min-h-11" onSelect={() => void set(preset.at)}>
              <span>{preset.label}</span>
              <span className="text-fine text-muted-foreground">{describeDue(preset.at).replace(/^(Today|Tomorrow), /, "")}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem
            className="min-h-9 pointer-coarse:min-h-11"
            onSelect={() => {
              setCustom(toLocalInput(reminder?.dueAt ?? presets[1]?.at ?? Date.now()));
              setCustomOpen(true);
            }}
          >
            Pick a date and time…
          </DropdownMenuItem>
          {reminder ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="min-h-9 pointer-coarse:min-h-11" onSelect={() => void clearReminder(item.id)}>
                Remove the reminder
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Remind me</DialogTitle>
            <DialogDescription>Choose when to be reminded of this item.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const at = new Date(custom).getTime();
              if (Number.isNaN(at)) return;
              setCustomOpen(false);
              void set(at);
            }}
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-fine text-muted-foreground">Date and time</span>
              <input type="datetime-local" className="field" required value={custom} onChange={(event) => setCustom(event.target.value)} />
            </label>
            <DialogFooter>
              <Button type="submit">Set reminder</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Home: reminders whose time has come. Hidden when there are none. */
export function DueReminders() {
  // The minute is part of the query so a reminder appears when its time arrives.
  const due = useLiveQuery(async () => {
    await db.items.count();
    return dueReminders();
  }, [Math.floor(Date.now() / 60_000)]);
  if (!due || due.length === 0) return null;
  const tomorrow = reminderPresets()[1]?.at ?? Date.now() + 86_400_000;
  return (
    <section aria-labelledby="reminders-heading">
      <h2 id="reminders-heading" className="text-tagline">
        Reminders
      </h2>
      <ul className="mt-3 overflow-hidden rounded-lg border border-border bg-card">
        {due.map(({ reminder, item }, index) => {
          const Icon = TYPE_META[item.type].icon;
          return (
            <li key={reminder.id} className={index > 0 ? "border-t border-border" : undefined}>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 py-2">
                <Link to="/item/$id" params={{ id: item.id }} className="grid min-h-11 min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
                  <Icon className="size-[18px] shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-body-strong">{item.title || "Untitled"}</span>
                    <span className="block truncate text-caption text-muted-foreground">Due {describeDue(reminder.dueAt).toLowerCase()}</span>
                  </span>
                </Link>
                <div className="flex shrink-0 gap-1">
                  <Button variant="ghost" size="sm" onClick={() => void snoozeReminder(reminder.id, tomorrow)}>
                    Tomorrow
                  </Button>
                  <Button variant="outline" size="sm" aria-label={`Mark the reminder for ${item.title || "Untitled"} as done`} onClick={() => void completeReminder(reminder.id)}>
                    <Check aria-hidden />
                    Done
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

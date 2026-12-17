import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUi } from "@/components/ui-state";
import { SHORTCUT_GROUPS } from "@/lib/shortcuts";

export function ShortcutList() {
  return (
    <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
      {SHORTCUT_GROUPS.map((group) => (
        <section key={group.title}>
          <h3 className="text-caption-strong text-muted-foreground">{group.title}</h3>
          <ul className="mt-2">
            {group.shortcuts.map((shortcut) => (
              <li
                key={shortcut.label}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-1.5 text-caption"
              >
                <span className="min-w-0">{shortcut.label}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {shortcut.keys.map((key, index) => (
                    <kbd key={`${index}-${key}`}>{key}</kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ShortcutSheet() {
  const { shortcutsOpen, setShortcutsOpen } = useUi();
  return (
    <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <DialogContent className="max-h-[85dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Everything here works without a mouse.</DialogDescription>
        </DialogHeader>
        <ShortcutList />
      </DialogContent>
    </Dialog>
  );
}

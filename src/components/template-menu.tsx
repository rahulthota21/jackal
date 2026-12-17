import { useNavigate } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { LayoutTemplate } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Item } from "@/lib/db";
import { createFromTemplate, deleteTemplate, listTemplates, saveAsTemplate, type TemplateDef } from "@/lib/templates";

/** Makes the note and opens it, ready to fill in. */
export function useTemplateStarter(): (template: TemplateDef) => void {
  const navigate = useNavigate();
  return (template) =>
    void createFromTemplate(template)
      .then((item) => navigate({ to: "/item/$id", params: { id: item.id } }))
      .catch(() => toast("That template didn't open", { description: "Nothing was changed. Please try again." }));
}

/** The template picker next to the capture box (feature 17). */
export function TemplateMenu({ onPicked }: { onPicked?: () => void }) {
  const templates = useLiveQuery(() => listTemplates(), []) ?? [];
  const start = useTemplateStarter();
  const builtin = templates.filter((template) => template.builtin);
  const saved = templates.filter((template) => !template.builtin);
  const pick = (template: TemplateDef) => {
    onPicked?.();
    start(template);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Start from a template">
          <LayoutTemplate aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[60dvh] min-w-52 overflow-y-auto">
        <DropdownMenuLabel className="text-fine font-normal text-muted-foreground">New note from a template</DropdownMenuLabel>
        {builtin.map((template) => (
          <DropdownMenuItem key={template.id} className="min-h-9 pointer-coarse:min-h-11" onSelect={() => pick(template)}>
            {template.name}
          </DropdownMenuItem>
        ))}
        {saved.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-fine font-normal text-muted-foreground">Your templates</DropdownMenuLabel>
            {saved.map((template) => (
              <DropdownMenuItem key={template.id} className="min-h-9 pointer-coarse:min-h-11" onSelect={() => pick(template)}>
                {template.name}
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Save as template" from a note. */
export function SaveTemplateDialog({ item, open, onOpenChange }: { item: Item; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [name, setName] = useState("");
  const save = async () => {
    const row = await saveAsTemplate(item, name || item.title);
    toast("Saved as a template", { description: `“${row.name}” is now in the template list of the capture box.` });
    setName("");
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Save as template</DialogTitle>
          <DialogDescription>Keeps this note's title and text as a starting point for new notes. The note itself stays as it is.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-fine text-muted-foreground">Template name</span>
            <input className="field" value={name} autoFocus placeholder={item.title || "Untitled template"} onChange={(event) => setName(event.target.value)} />
          </label>
          <DialogFooter>
            <Button type="submit">Save template</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Settings: the built-in templates and the ones you saved. */
export function TemplateSettings() {
  const templates = useLiveQuery(() => listTemplates(), []) ?? [];
  const start = useTemplateStarter();
  return (
    <ul className="overflow-hidden rounded-md border border-border">
      {templates.map((template, index) => (
        <li key={template.id} className={index > 0 ? "border-t border-border" : undefined}>
          <div className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-1">
            <p className="min-w-0 truncate text-body">
              {template.name}
              <span className="ml-2 text-fine text-muted-foreground">{template.builtin ? "Built in" : "Yours"}</span>
            </p>
            <div className="flex shrink-0 gap-1">
              <Button variant="ghost" size="sm" onClick={() => start(template)}>
                Use
              </Button>
              {template.builtin ? null : (
                <Button variant="ghost" size="sm" aria-label={`Delete the template ${template.name}`} onClick={() => void deleteTemplate(template.id)}>
                  Delete
                </Button>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

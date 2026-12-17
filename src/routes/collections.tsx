import { createFileRoute, Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, FolderPlus, FolderTree, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import {
  createCollection,
  flattenCollections,
  removeCollection,
  renameCollection,
} from "@/lib/collections";
import { db } from "@/lib/db";

export const Route = createFileRoute("/collections")({
  head: () => ({
    meta: [
      { title: "Collections · Second Brain" },
      { name: "description", content: "Group saved items into nested collections." },
      { property: "og:title", content: "Collections · Second Brain" },
      { property: "og:description", content: "Group saved items into nested collections." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CollectionsPage,
});

function CollectionsPage() {
  const collections = useLiveQuery(() => db.collections.toArray(), []);
  const counts = useLiveQuery(async () => {
    const out = new Map<string, number>();
    await db.items.where("collectionId").above("").each((item) => {
      if (item.deletedAt === null && item.collectionId) {
        out.set(item.collectionId, (out.get(item.collectionId) ?? 0) + 1);
      }
    });
    return out;
  }, []);
  const tree = useMemo(() => flattenCollections(collections ?? []), [collections]);

  const [name, setName] = useState("");
  const [childOf, setChildOf] = useState<string | null>(null);
  const [childName, setChildName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (await createCollection(name)) setName("");
  };

  const addChild = async (event: React.FormEvent, parentId: string) => {
    event.preventDefault();
    if (await createCollection(childName, parentId)) {
      setChildName("");
      setChildOf(null);
    }
  };

  const saveRename = async (event: React.FormEvent, id: string) => {
    event.preventDefault();
    await renameCollection(id, editName);
    setEditing(null);
  };

  const remove = async (id: string, label: string) => {
    await removeCollection(id);
    toast(`Removed “${label}”`, {
      description: "Its items are still in your library, just not in a collection.",
    });
  };

  return (
    <div>
      <h1 className="text-title">Collections</h1>
      <p className="mt-1 text-caption text-muted-foreground">
        Folders for your items. A collection can hold other collections.
      </p>

      <form onSubmit={(event) => void add(event)} className="mt-4 flex gap-3">
        <input
          value={name}
          aria-label="New collection name"
          placeholder="New collection"
          className="field-pill min-w-0 flex-1"
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" disabled={!name.trim()}>
          Add
        </Button>
      </form>

      <div className="mt-4">
        {collections === undefined ? null : tree.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyState icon={FolderTree} title="No collections yet">
              Create one above, such as “Work” or “Recipes”. You can file an item into a collection
              from its page or from the Inbox.
            </EmptyState>
          </div>
        ) : (
          <ul className="overflow-hidden rounded-lg border border-border bg-card">
            {tree.map((node, index) => (
              <li key={node.id} className={index > 0 ? "border-t border-border" : undefined}>
                <div
                  className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1 pr-2"
                  style={{ paddingLeft: 24 + node.depth * 24 }}
                >
                  {editing === node.id ? (
                    <form
                      onSubmit={(event) => void saveRename(event, node.id)}
                      className="flex min-w-0 gap-2"
                    >
                      <input
                        autoFocus
                        value={editName}
                        aria-label={`Rename ${node.name}`}
                        className="field min-w-0 flex-1"
                        onChange={(event) => setEditName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") setEditing(null);
                        }}
                      />
                      <Button type="submit" variant="ghost" size="icon" aria-label="Save name">
                        <Check aria-hidden />
                      </Button>
                    </form>
                  ) : (
                    <Link
                      to="/library"
                      search={{ collection: node.id }}
                      className="flex min-h-9 pointer-coarse:min-h-11 min-w-0 items-center gap-3"
                    >
                      <span className="truncate text-body-strong">{node.name}</span>
                      <span className="shrink-0 text-fine text-muted-foreground">
                        {counts?.get(node.id) ?? 0}
                      </span>
                    </Link>
                  )}
                  <div className="flex shrink-0 items-center">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Add a collection inside ${node.name}`}
                      onClick={() => {
                        setChildOf(childOf === node.id ? null : node.id);
                        setChildName("");
                      }}
                    >
                      <FolderPlus aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Rename ${node.name}`}
                      onClick={() => {
                        setEditing(node.id);
                        setEditName(node.name);
                      }}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${node.name}`}
                      onClick={() => void remove(node.id, node.name)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </div>
                {childOf === node.id ? (
                  <form
                    onSubmit={(event) => void addChild(event, node.id)}
                    className="flex gap-2 pr-4 pb-3"
                    style={{ paddingLeft: 48 + node.depth * 24 }}
                  >
                    <input
                      autoFocus
                      value={childName}
                      aria-label={`New collection inside ${node.name}`}
                      placeholder={`New collection inside ${node.name}`}
                      className="field min-w-0 flex-1"
                      onChange={(event) => setChildName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setChildOf(null);
                      }}
                    />
                    <Button type="submit" variant="secondary" size="sm" disabled={!childName.trim()}>
                      Add
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

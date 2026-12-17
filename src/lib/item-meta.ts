import {
  BookOpen,
  Code2,
  FileText,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  Mic,
  StickyNote,
  type LucideIcon,
} from "lucide-react";
import type { ItemSource, ItemStatus, ItemType } from "./db";

export const TYPE_META: Record<ItemType, { label: string; icon: LucideIcon }> = {
  note: { label: "Note", icon: StickyNote },
  link: { label: "Link", icon: Link2 },
  message: { label: "Message", icon: MessageSquare },
  pdf: { label: "PDF", icon: FileText },
  image: { label: "Image", icon: ImageIcon },
  voice: { label: "Voice memo", icon: Mic },
  code: { label: "Code", icon: Code2 },
  journal: { label: "Journal", icon: BookOpen },
};

export const SOURCE_LABELS: Record<ItemSource, string> = {
  manual: "Typed",
  paste: "Pasted",
  share: "Shared",
  telegram: "Telegram",
  import: "Imported",
  bookmarklet: "Bookmarklet",
  extension: "Browser extension",
};

export const STATUS_LABELS: Record<ItemStatus, string> = {
  inbox: "Inbox",
  processed: "Done",
  archived: "Archived",
};

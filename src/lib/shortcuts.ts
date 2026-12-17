/* The shortcut sheet (feature 50) is generated from this list, so it never drifts from the docs. */

export interface Shortcut {
  keys: string[];
  label: string;
}

export interface ShortcutGroup {
  title: string;
  shortcuts: Shortcut[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "Everywhere",
    shortcuts: [
      { keys: ["⌘/Ctrl", "K"], label: "Open the command palette" },
      { keys: ["⌘/Ctrl", "Shift", "Space"], label: "Quick capture" },
      { keys: ["C"], label: "Quick capture (when not typing)" },
      { keys: ["/"], label: "Search" },
      { keys: ["?"], label: "Show this sheet" },
      { keys: ["Esc"], label: "Close a dialog or leave a field" },
    ],
  },
  {
    title: "Go to",
    shortcuts: [
      { keys: ["G", "H"], label: "Home" },
      { keys: ["G", "I"], label: "Inbox" },
      { keys: ["G", "A"], label: "Ask" },
      { keys: ["G", "L"], label: "Library" },
      { keys: ["G", "C"], label: "Collections" },
      { keys: ["G", "T"], label: "Tasks" },
      { keys: ["G", "R"], label: "Review" },
      { keys: ["G", "G"], label: "Graph" },
      { keys: ["G", "J"], label: "Today's journal" },
      { keys: ["G", "S"], label: "Settings" },
    ],
  },
  {
    title: "Capture",
    shortcuts: [
      { keys: ["Enter"], label: "Save" },
      { keys: ["Shift", "Enter"], label: "New line" },
    ],
  },
  {
    title: "Inbox",
    shortcuts: [
      { keys: ["J"], label: "Next item (also ↓)" },
      { keys: ["K"], label: "Previous item (also ↑)" },
      { keys: ["Enter"], label: "Open" },
      { keys: ["A"], label: "Archive" },
      { keys: ["D"], label: "Mark as done" },
      { keys: ["T"], label: "Tag" },
      { keys: ["M"], label: "Move to a collection" },
    ],
  },
  {
    title: "Library",
    shortcuts: [
      { keys: ["V"], label: "Switch between grid and list" },
      { keys: ["F"], label: "Show or hide filters" },
      { keys: ["X"], label: "Clear all filters" },
    ],
  },
  {
    title: "Review",
    shortcuts: [
      { keys: ["Enter"], label: "Start reviewing the cards that are due" },
      { keys: ["Space"], label: "Show the answer" },
      { keys: ["1"], label: "Again" },
      { keys: ["2"], label: "Hard" },
      { keys: ["3"], label: "Good" },
      { keys: ["4"], label: "Easy" },
    ],
  },
  {
    title: "Item",
    shortcuts: [
      { keys: ["P"], label: "Pin or unpin" },
      { keys: ["F"], label: "Favorite or unfavorite" },
      { keys: ["A"], label: "Archive or unarchive" },
      { keys: ["T"], label: "Add a tag" },
      { keys: ["E"], label: "Edit the content" },
      { keys: ["[", "["], label: "Link to another item while writing" },
      { keys: ["⌘/Ctrl", "Backspace"], label: "Delete" },
      { keys: ["Esc"], label: "Back" },
    ],
  },
];

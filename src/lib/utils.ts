import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The custom type-scale utilities set font size, not color; without this, tailwind-merge
// would treat `text-body` as a color and drop a real color class next to it.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [
        { text: ["display", "title", "tagline", "body", "body-strong", "caption", "caption-strong", "fine"] },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

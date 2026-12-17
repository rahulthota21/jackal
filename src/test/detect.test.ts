import { describe, expect, it } from "vitest";

import { detectCapture, normalizeTag } from "@/lib/detect";

// Smart paste (spec feature 2): URL, code, multi-line chat log or plain text.
describe("smart paste detection", () => {
  it("saves a lone URL as a link", () => {
    const d = detectCapture("  https://example.com/articles/local-first?ref=1  ");
    expect(d.type).toBe("link");
    expect(d.url).toBe("https://example.com/articles/local-first?ref=1");
  });

  it("keeps a sentence that merely contains a URL as a note", () => {
    expect(detectCapture("Read https://example.com tomorrow morning").type).toBe("note");
  });

  it("saves source code as code", () => {
    const d = detectCapture(
      'function greet(name) {\n  const msg = "hi " + name;\n  return msg;\n}',
    );
    expect(d.type).toBe("code");
  });

  it("strips a markdown fence from pasted code", () => {
    const d = detectCapture("```python\ndef add(a, b):\n    return a + b\n```");
    expect(d.type).toBe("code");
    expect(d.content).toBe("def add(a, b):\n    return a + b");
  });

  it("saves a WhatsApp-style chat log as a message with its senders", () => {
    const d = detectCapture(
      "12/03/24, 9:41 PM - Asha: are we still on for Friday?\n12/03/24, 9:42 PM - Rahul: yes, 7pm\n12/03/24, 9:42 PM - Asha: perfect",
    );
    expect(d.type).toBe("message");
    expect(d.senders).toEqual(["Asha", "Rahul"]);
  });

  it("saves a bracketed 24h chat log as a message", () => {
    const d = detectCapture("[21:41] Asha: sending the file now\n[21:43] Rahul: got it, thanks");
    expect(d.type).toBe("message");
  });

  it("saves ordinary prose as a note titled by its first line", () => {
    const d = detectCapture("Idea for the garden\n\nPlant tomatoes along the south wall.");
    expect(d.type).toBe("note");
    expect(d.title).toBe("Idea for the garden");
  });

  it("does not mistake a key: value list for a chat", () => {
    expect(detectCapture("Name: Rahul\nCity: Pune\nRole: Engineer").type).toBe("note");
  });

  it("normalizes tags", () => {
    expect(normalizeTag("  #Deep Work ")).toBe("deep-work");
  });
});

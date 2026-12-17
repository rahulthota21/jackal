import { useNavigate } from "@tanstack/react-router";
import { ArrowUp, Check, Mic, Paperclip, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { SuccessMoment } from "@/components/success-moment";
import { successFeedback } from "@/lib/success";
import { TemplateMenu } from "@/components/template-menu";
import { Button } from "@/components/ui/button";
import type { Item } from "@/lib/db";
import { detectCapture } from "@/lib/detect";
import { duplicatePrompt, findDuplicateForCapture, touchItem } from "@/lib/duplicates";
import { TYPE_META } from "@/lib/item-meta";
import { captureFile, describeImport } from "@/lib/files";
import { captureImage, captureText } from "@/lib/items";
import { cn } from "@/lib/utils";

/**
 * The capture field (features 1 and 2). Enter saves, Shift+Enter adds a line,
 * and pasting an image saves it straight away. Everything lands in the Inbox.
 */
export function CaptureBox({
  autoFocus = false,
  large = false,
  onSaved,
}: {
  autoFocus?: boolean;
  large?: boolean;
  onSaved?: (item: Item) => void;
}) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const navigate = useNavigate();
  // A tick pops on the button for a moment after a save.
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    if (!justSaved) return;
    const timer = setTimeout(() => setJustSaved(false), 1100);
    return () => clearTimeout(timer);
  }, [justSaved]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  // Grow with the content, up to a comfortable limit.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 320)}px`;
  }, [value]);

  const detected = useMemo(() => (value.trim() ? detectCapture(value) : null), [value]);

  const announce = (item: Item, startedAt: number) => {
    const ms = Math.max(1, Math.round(performance.now() - startedAt));
    toast(`Saved to Inbox as ${TYPE_META[item.type].label.toLowerCase()}`, {
      description: `Stored on this device in ${ms} ms`,
      action: {
        label: "Open",
        onClick: () => void navigate({ to: "/item/$id", params: { id: item.id } }),
      },
    });
    void successFeedback();
    setJustSaved(true);
    onSaved?.(item);
  };

  const store = async (text: string) => {
    const startedAt = performance.now();
    setValue("");
    try {
      const item = await captureText(text);
      if (item) announce(item, startedAt);
    } catch {
      setValue(text);
      toast("That didn't save", {
        description: "Your text is still in the box. Please try again.",
      });
    }
  };

  const save = async () => {
    const text = value;
    if (!text.trim()) return;
    // Same address or same text as an earlier item: ask before saving it twice (feature 19).
    const existing = await findDuplicateForCapture(text).catch(() => null);
    if (!existing) return store(text);
    duplicatePrompt.set({
      existing,
      onKeepBoth: () => void store(text),
      onMerge: () => {
        setValue("");
        void touchItem(existing.id);
        toast("Merged into the earlier item", {
          description: existing.title || "Untitled",
          action: {
            label: "Open",
            onClick: () => void navigate({ to: "/item/$id", params: { id: existing.id } }),
          },
        });
        onSaved?.(existing);
      },
      onCancel: () => ref.current?.focus(),
    });
  };

  // Files of any kind: images, PDFs, recordings, chat exports, notes (features 4, 5, 6, 9).
  const addFiles = async (files: File[], source: "manual" | "paste" = "manual") => {
    for (const file of files) {
      const startedAt = performance.now();
      try {
        const outcome = await captureFile(file, source);
        if (outcome.kind === "item") announce(outcome.item, startedAt);
        else if (outcome.kind === "import") toast("Imported", { description: describeImport(outcome.result) });
      } catch {
        toast("That file didn't save", { description: `${file.name || "The file"} couldn't be read. Please try again.` });
      }
    }
  };

  // Voice memo (feature 6): saved the moment recording stops; the transcript follows.
  const [recording, setRecording] = useState<{ stop: () => void; startedAt: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - recording.startedAt) / 1000)), 500);
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => () => recording?.stop(), [recording]);

  const record = async () => {
    if (recording) return recording.stop();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast("Recording isn't available here", { description: "This browser can't record audio. You can attach an audio file instead." });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        for (const track of stream.getTracks()) track.stop();
        setRecording(null);
        const type = recorder.mimeType || "audio/webm";
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const stamp = new Date().toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
        const blob = new Blob(chunks, { type: type.split(";")[0] ?? "audio/webm" });
        if (blob.size > 0) void addFiles([new File([blob], `Voice memo ${stamp}.${ext}`, { type: blob.type })]);
      };
      recorder.start();
      setElapsed(0);
      setRecording({ stop: () => recorder.state !== "inactive" && recorder.stop(), startedAt: Date.now() });
    } catch {
      toast("The microphone wasn't available", { description: "Allow microphone access for this site, then try again." });
    }
  };

  const fileInput = useRef<HTMLInputElement>(null);

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const image = [...event.clipboardData.files].find((file) => file.type.startsWith("image/"));
    if (!image) {
      const files = [...event.clipboardData.files];
      if (files.length === 0) return;
      event.preventDefault();
      void addFiles(files, "paste");
      return;
    }
    event.preventDefault();
    const startedAt = performance.now();
    void captureImage(image, image.name || "Pasted image")
      .then((item) => announce(item, startedAt))
      .catch(() =>
        toast("That image didn't save", { description: "Please try pasting it again." }),
      );
  };

  const TypeIcon = detected ? TYPE_META[detected.type].icon : null;

  return (
    <div
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      <div className="relative">
        <textarea
          ref={ref}
          value={value}
          rows={1}
          aria-label="Capture"
          placeholder="Capture a thought, a link, some code…"
          className={cn(
            "field-pill block w-full resize-none pr-14",
            large && "min-h-12 py-[11px] pl-5",
          )}
          onChange={(event) => setValue(event.target.value)}
          onPaste={onPaste}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void save();
            }
          }}
        />
        <button
          type="button"
          aria-label="Save to Inbox"
          disabled={!value.trim() && !justSaved}
          onClick={() => void save()}
          className={cn(
            "pressable absolute right-1 bottom-1 inline-flex size-8 pointer-coarse:size-9 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-30",
            large && "right-1.5 bottom-1.5 size-9",
            justSaved && "animate-ring",
          )}
        >
          {justSaved ? <Check className="animate-pop size-[18px]" aria-hidden /> : <ArrowUp className="size-[18px]" aria-hidden />}
        </button>
      </div>
      {justSaved ? <div className="mt-1 pl-4"><SuccessMoment label="Saved" /></div> : null}
      <div className="mt-0.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 pl-4">
        <p className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground" aria-live="polite">
          {recording ? (
            <>Recording · {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} · press stop to save</>
          ) : detected && TypeIcon ? (
            <>
              <TypeIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0">
                Saves as {TYPE_META[detected.type].label.toLowerCase()} · Enter to save, Shift+Enter for a new line
              </span>
            </>
          ) : (
            <span className="min-w-0">Enter to save · paste or drop a link, code, a chat, an image, a PDF</span>
          )}
        </p>
        <div className="flex shrink-0 items-center">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            aria-hidden
            tabIndex={-1}
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void addFiles(files);
            }}
          />
          <TemplateMenu />
          <Button variant="ghost" size="icon" aria-label="Attach a file" onClick={() => fileInput.current?.click()}>
            <Paperclip aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={recording ? "Stop recording and save" : "Record a voice memo"}
            aria-pressed={recording !== null}
            className={recording ? "text-primary" : undefined}
            onClick={() => void record()}
          >
            {recording ? <Square className="fill-current" aria-hidden /> : <Mic aria-hidden />}
          </Button>
        </div>
      </div>
    </div>
  );
}

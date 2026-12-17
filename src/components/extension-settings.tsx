import { Check, Copy, Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { downloadBlob } from "@/lib/export";

/** Settings → Browser extension (feature 23): the address to paste, the download and the steps. */
export function ExtensionSettings() {
  const address = window.location.origin;
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast("Copying isn't allowed here", { description: "Select the address and copy it by hand." });
    }
  };

  // The zip is one of the app's own files; it is read and handed over as a download.
  const download = async () => {
    setBusy(true);
    try {
      const response = await fetch("/second-brain-extension.zip");
      if (!response.ok) throw new Error(String(response.status));
      downloadBlob(await response.blob(), "second-brain-extension.zip");
    } catch {
      toast("The download didn't start", { description: "You need to be online for this one. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <div>
        <h3 className="text-fine text-muted-foreground">This app's address (paste it into the extension's options)</h3>
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <code className="field flex min-w-0 items-center truncate font-mono" data-testid="app-address">
            {address}
          </code>
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
      <div>
        <Button onClick={() => void download()} disabled={busy}>
          <Download aria-hidden />
          {busy ? "Preparing…" : "Download the extension"}
        </Button>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-caption text-muted-foreground">
        <li>Unzip the download.</li>
        <li>
          In Chrome or Edge open <span className="font-mono">chrome://extensions</span> and turn on Developer mode.
        </li>
        <li>Choose “Load unpacked” and pick the unzipped folder.</li>
        <li>Paste the address above into the options page that opens, press Save and choose Allow.</li>
      </ol>
      <p className="text-caption text-muted-foreground">
        The extension reads the page in its own tab and hands it to this app, which stores it here. Nothing passes through a server. If the app is
        locked, unlock it before saving.
      </p>
    </div>
  );
}

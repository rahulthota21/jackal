import { CaptureBox } from "@/components/capture-box";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUi } from "@/components/ui-state";

export function CaptureDialog() {
  const { captureOpen, setCaptureOpen } = useUi();
  return (
    <Dialog open={captureOpen} onOpenChange={setCaptureOpen}>
      <DialogContent className="top-auto bottom-0 max-w-xl translate-y-0 rounded-b-none md:top-[20%] md:bottom-auto md:rounded-b-lg">
        <DialogHeader>
          <DialogTitle>Quick capture</DialogTitle>
          <DialogDescription>It goes to your Inbox. Sort it out later.</DialogDescription>
        </DialogHeader>
        <CaptureBox autoFocus onSaved={() => setCaptureOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

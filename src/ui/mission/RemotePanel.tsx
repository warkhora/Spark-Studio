/* Mobile Remote pairing: a QR code for the phone, and the switches that go with it. */

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useAccount } from "@/state/account";
import { remoteUrl, setAllowDecide, startRemote, stopRemote, useRemote } from "@/state/remote";
import { IconAlert, IconCopy, IconPhone } from "../icons";
import { Button, Toggle } from "../primitives";

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

export function RemotePanel() {
  const r = useRemote();
  const signedIn = useAccount((s) => s.status === "signedIn");
  const [qr, setQr] = useState<string | null>(null);
  const url = r.link ? remoteUrl(r.link) : null;

  useEffect(() => {
    if (!url) return setQr(null);
    let live = true;
    void QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0b0b0c", light: "#ffffff" } }).then((svg) => live && setQr(svg));
    return () => {
      live = false;
    };
  }, [url]);

  if (r.status === "off" || r.status === "error") {
    return (
      <div className="rounded-xl border border-line-strong bg-raised p-4">
        <div className="flex items-start gap-3">
          <IconPhone size={18} className="mt-0.5 flex-none text-faint" />
          <div className="min-w-0 flex-1 text-[13px]">
            <div className="font-medium">Follow and steer Spark from your phone</div>
            <p className="mt-1 text-muted">
              See what every conversation is doing, send a quick prompt, and Accept or Deny what Spark (and Ghosthand) asks, from your phone's browser. Nothing to install: scan a QR code.
            </p>
            {r.error && <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-bad"><IconAlert size={13} /> {r.error}</p>}
          </div>
          <Button size="sm" variant="primary" disabled={!signedIn} onClick={() => void startRemote(true)} title={signedIn ? undefined : "Sign in to your Spark account first"}>
            Pair a phone
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-line-strong bg-raised p-4">
      <div className="flex flex-wrap items-start gap-5">
        <div className="grid size-[168px] flex-none place-items-center overflow-hidden rounded-lg bg-white p-1.5">
          {qr ? <div className="size-full [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: qr }} /> : <span className="text-[12px] text-neutral-500">Making the code…</span>}
        </div>
        <div className="min-w-[220px] flex-1 text-[13px]">
          <div className="flex items-center gap-2 font-medium">
            <span className={r.status === "live" ? "size-2 rounded-full bg-ok pulse-dot" : "size-2 rounded-full bg-warn"} />
            {r.status === "live" ? "Mobile Remote is on" : "Starting…"}
          </div>
          <p className="mt-1 text-muted">Scan the code with your phone's camera. {r.lastPhone ? `Your phone was last here ${ago(r.lastPhone)}.` : "Nothing from a phone yet."}</p>
          <div className="mt-3 flex items-center gap-3">
            <Toggle checked={r.allowDecide} onChange={setAllowDecide} label="Accept and Deny from the phone" />
            <span className="text-[12.5px] text-muted">Let the phone Accept and Deny prompts</span>
          </div>
          <p className="mt-2 flex items-start gap-1.5 text-[12px] text-faint">
            <IconAlert size={13} className="mt-px flex-none" />
            <span>
              Anyone with this code or link can see your task titles and answer prompts, Ghosthand's included, until you turn it off. Don't share it. It ends by itself at{" "}
              {new Date(r.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}; status goes through your Spark account.
            </span>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {url && (
              <Button size="sm" onClick={() => void navigator.clipboard.writeText(url).then(() => useRemote.setState({ error: null }))}>
                <IconCopy size={12} /> Copy link
              </Button>
            )}
            <Button size="sm" onClick={() => void startRemote(true)} title="A new code; the old one stops working">
              New code
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void stopRemote()}>
              Turn off
            </Button>
          </div>
          {r.error && <p className="mt-2 text-[12px] text-bad">{r.error}</p>}
        </div>
      </div>
    </div>
  );
}

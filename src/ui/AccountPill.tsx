/* Sidebar: who is signed in and whether everything is synced. Opens Settings → Account & sync. */

import { useAccount } from "@/state/account";
import { useStore } from "@/state/store";
import { IconUser } from "./icons";
import { cx } from "./primitives";
import { Avatar, SYNC_LABEL, syncDot } from "./settings/AccountTab";

export function AccountPill() {
  const user = useAccount((s) => s.user);
  const sync = useAccount((s) => s.sync);
  const setModal = useStore((s) => s.setModal);
  const open = () => setModal("settings", "account");
  if (!user)
    return (
      <button onClick={open} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted hover:bg-hover hover:text-fg">
        <IconUser size={15} />
        Sign in to sync
      </button>
    );
  return (
    <button onClick={open} title={`${user.email}: ${SYNC_LABEL[sync]}`} className="mb-1 flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left hover:bg-hover">
      <Avatar user={user} size={26} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] leading-tight text-fg">{user.name || user.email}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-tight text-faint">
          <span className={cx("size-1.5 flex-none rounded-full", syncDot(sync))} />
          {SYNC_LABEL[sync]}
        </span>
      </span>
    </button>
  );
}

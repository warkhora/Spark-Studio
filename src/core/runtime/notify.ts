import { desktop } from "../platform";

/* Native OS notifications (Windows Action Center, macOS Notification Center,
   Linux desktop). Routing — OS vs in-app toast vs nothing — lives in the
   store's notify(); this module only talks to the Notification API. */

export const notificationsSupported = () => typeof window !== "undefined" && "Notification" in window;

export const notificationPermission = (): NotificationPermission | "unsupported" =>
  notificationsSupported() ? Notification.permission : "unsupported";

/** asked once on startup (or when a spend alert is set) */
export const NOTIF_PROMPTED_KEY = "spark_os_notif_prompted";

/** ask once; resolves to the resulting permission */
export async function requestNotifications(): Promise<NotificationPermission | "unsupported"> {
  if (!notificationsSupported()) return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** the Spark Studio logo that matches the active theme (absolute URL, as the OS needs) */
export function brandIconUrl(variant: "studio" | "buddy" = "studio"): string {
  const light = typeof document !== "undefined" && document.documentElement.dataset.mode === "light";
  return `${location.origin}/icons/${variant === "studio" ? "SparkStudio" : "SparkBuddy"}_${light ? "LightTheme" : "DarkTheme"}.png`;
}

export interface OsNotifyOptions {
  /** one notification per tag: a newer one replaces the old (no spam per session / agent) */
  tag?: string;
  icon?: string;
  onClick?: () => void;
}

/** show an OS notification; returns false when it couldn't */
export function osNotify(title: string, body: string, opts: OsNotifyOptions = {}): boolean {
  if (!notificationsSupported() || Notification.permission !== "granted") return false;
  try {
    const n = new Notification(title, { body, tag: opts.tag, icon: opts.icon ?? brandIconUrl(), badge: opts.icon ?? brandIconUrl(), silent: false });
    n.onclick = (e) => {
      e.preventDefault();
      try {
        // the window may be in the tray
        if (desktop) void desktop.showWindow();
        else window.focus();
      } catch {
        /* optional */
      }
      opts.onClick?.();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

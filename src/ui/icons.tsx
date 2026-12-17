/* Minimal 1.5px stroke icon set (inline SVG, no dependency). */

import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

const make =
  (path: React.ReactNode, viewBox = "0 0 24 24") =>
  ({ size = 16, ...rest }: P) => (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {path}
    </svg>
  );

export const IconSpark = make(<path d="M13 2 4.5 14H11l-1 8 8.5-12H12l1-8z" fill="currentColor" stroke="none" />);
export const IconPlus = make(<path d="M12 5v14M5 12h14" />);
/** Ghosthand: a pointing hand */
export const IconGhosthand = make(
  <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-.5v-2a1.5 1.5 0 0 1 3 0V12m0-1.5a1.5 1.5 0 0 1 3 0V12m0-.5a1.5 1.5 0 0 1 3 0V16a6 6 0 0 1-6 6h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a1.5 1.5 0 0 1 2.1-2.1L8 16" />
);
/** two things side by side */
export const IconColumns = make(<path d="M5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11A1.5 1.5 0 0 1 5.5 5zM12 5v14" />);
export const IconSend = make(<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />);
export const IconStop = make(<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />);
export const IconCode = make(<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" />);
export const IconUsers = make(
  <>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8" />
    <path d="M16 5.2a3 3 0 0 1 0 5.6M17.5 14.6c1.7.6 2.8 2.1 3 4.4" />
  </>
);
export const IconUser = make(
  <>
    <circle cx="12" cy="8" r="3.6" />
    <path d="M4.8 20a7.2 7.2 0 0 1 14.4 0" />
  </>
);
export const IconMap = make(<path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4zM9 4v14M15 6v14" />);
export const IconChat = make(<path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4.1A8 8 0 1 1 20 12z" />);
export const IconFolder = make(<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-10z" />);
export const IconFile = make(
  <>
    <path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5l-5-5z" />
    <path d="M14 3.5v5h5" />
  </>
);
export const IconImage = make(
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="m20.5 16-5-5-8.5 8.5" />
  </>
);
export const IconGlobe = make(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.2 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.2-3.5-8.5s1.1-6.1 3.5-8.5z" />
  </>
);
export const IconSettings = make(
  <>
    <circle cx="12" cy="12" r="2.8" />
    <path d="M19.4 14.6a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V20a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3.9a2 2 0 1 1 0-4H4a1.6 1.6 0 0 0 1.1-2.7L5 6.5a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 10.6 2.7V2.6a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7h.1a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.8 1.3z" />
  </>
);
export const IconChart = make(<path d="M4 20V10M10 20V4M16 20v-7M21 20H3" />);
export const IconX = make(<path d="M6 6l12 12M18 6 6 18" />);
export const IconCheck = make(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const IconChevron = make(<path d="m9 6 6 6-6 6" />);
export const IconChevronDown = make(<path d="m6 9 6 6 6-6" />);
export const IconPanel = make(
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M14.5 4.5v15" />
  </>
);
export const IconTrash = make(<path d="M4.5 7h15M10 11v5M14 11v5M6 7l1 12a2 2 0 0 0 2 1.8h6a2 2 0 0 0 2-1.8L18 7M9 7V4.5h6V7" />);
export const IconTerminal = make(
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="m7.5 9.5 3 2.5-3 2.5M12.5 15h4" />
  </>
);
export const IconSearch = make(
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </>
);
export const IconEye = make(
  <>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
  </>
);
export const IconBrain = make(<path d="M9 4.5a3 3 0 0 0-3 3 3 3 0 0 0-1.5 5.5A3 3 0 0 0 8 18a2.5 2.5 0 0 0 4 1V5.5a2.5 2.5 0 0 0-3-1zM15 4.5a3 3 0 0 1 3 3 3 3 0 0 1 1.5 5.5A3 3 0 0 1 16 18a2.5 2.5 0 0 1-4 1" />);
export const IconWrench = make(<path d="M14.5 6.5a4 4 0 0 0 5 5L13 18a2.1 2.1 0 0 1-3-3l6.5-6.5a4 4 0 0 1-2-2zM5 19l3-3" />);
export const IconDownload = make(<path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" />);
export const IconLink = make(<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />);
export const IconKey = make(
  <>
    <circle cx="8" cy="15" r="3.5" />
    <path d="m10.5 12.5 8-8M16 7l2.5 2.5M14 9l2 2" />
  </>
);
export const IconAlert = make(<path d="M12 9v4M12 16.5v.5M10.3 4.2 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />);
export const IconRefresh = make(<path d="M20 11a8 8 0 0 0-14.3-4.3L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.3 4.3l1.7-1.8M20 20v-4.5h-4.5" />);
export const IconBot = make(
  <>
    <rect x="4.5" y="8" width="15" height="11" rx="3" />
    <path d="M12 4.5V8M9 13v1M15 13v1M2.5 12.5v3M21.5 12.5v3" />
    <circle cx="12" cy="4" r="1" fill="currentColor" stroke="none" />
  </>
);
export const IconPlay = make(<path d="M8 5.5v13l10.5-6.5L8 5.5z" fill="currentColor" stroke="none" />);
export const IconPause = make(<path d="M8.5 5.5v13M15.5 5.5v13" strokeWidth={2.4} />);
export const IconPhone = make(
  <>
    <rect x="7" y="3" width="10" height="18" rx="2.5" />
    <path d="M11 17.5h2" />
  </>
);
export const IconClock = make(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </>
);
export const IconSliders = make(<path d="M5 6h9M18 6h1M5 12h3M12 12h7M5 18h11M20 18h-1M14 4v4M8 10v4M16 16v4" />);
export const IconSidebar = make(
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
    <path d="M9.5 4.5v15" />
  </>
);
export const IconDesktop = make(
  <>
    <rect x="3" y="4.5" width="18" height="12" rx="2" />
    <path d="M9 20h6M12 16.5V20" />
  </>
);
export const IconTablet = make(<rect x="5.5" y="3" width="13" height="18" rx="2.5" />);
export const IconCursor = make(<path d="M5 4l5.6 15 2.3-6.1L19 10.6z" />);
export const IconExpand = make(<path d="M14.5 4.5h5v5M9.5 19.5h-5v-5M19.5 4.5l-6 6M4.5 19.5l6-6" />);
export const IconCube = make(<path d="M12 3l7.5 4.3v9.4L12 21l-7.5-4.3V7.3zM4.8 7.5L12 11.6l7.2-4.1M12 11.6V21" />);
export const IconMove = make(<path d="M12 3v18M3 12h18M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5" />);
export const IconUndo = make(<path d="M8.5 4.5 4 9l4.5 4.5M4 9h10a5.5 5.5 0 0 1 0 11h-3" />);
export const IconRedo = make(<path d="M15.5 4.5 20 9l-4.5 4.5M20 9H10a5.5 5.5 0 0 0 0 11h3" />);
export const IconRotate = make(<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5M19.5 3.5v4h-4" />);
export const IconScale = make(<path d="M4.5 13.5h6v6h-6zM13 11l6.5-6.5M14.5 4.5h5v5" />);
export const IconRestart = make(<path d="M5 5v14M19 6v12L9 12z" />);
export const IconFrame = make(<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" />);
export const IconRecord = make(<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none" />);
export const IconCopy = make(
  <>
    <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
    <path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
  </>
);
export const IconStore = make(<path d="M4.5 9.5l1.3-5h12.4l1.3 5M4.5 9.5a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0M5.5 12v7.5h13V12M10 19.5V15h4v4.5" />);
export const IconStar = make(<path d="M12 4l2.5 5.1 5.5.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.5-.8z" />);
export const IconUpload = make(<path d="M12 15.5V4.5M7.5 8.5L12 4l4.5 4.5M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3" />);
export const IconHeart = make(<path d="M12 19.5s-7-4.3-7-9.4A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.5c0 5.1-7 9.4-7 9.4z" />);
export const IconShield = make(<path d="M12 3.5l6.5 2.6v5.2c0 4.1-2.8 7.6-6.5 9.2-3.7-1.6-6.5-5.1-6.5-9.2V6.1z M9 12l2.2 2.2L15.2 10" />);
export const IconPuzzle = make(<path d="M9 4.5h3.2a1.8 1.8 0 1 1 3.6 0H19v4.2a1.8 1.8 0 1 1 0 3.6V19h-4.2a1.8 1.8 0 1 0-3.6 0H5v-6.7a1.8 1.8 0 1 0 0-3.6V4.5z" />);
export const IconPackage = make(<path d="M4.5 7.5L12 3.8l7.5 3.7v9L12 20.2l-7.5-3.7z M4.5 7.5L12 11.2l7.5-3.7 M12 11.2v9" />);
export const IconBug = make(
  <>
    <rect x="8" y="7" width="8" height="12" rx="4" />
    <path d="M9.5 7.2a2.5 2.5 0 0 1 5 0M12 11v8M4 13h4M16 13h4M5 8.5l3 1.8M19 8.5l-3 1.8M5 18l3-1.8M19 18l-3-1.8" />
  </>
);

export const IconTarget = make(
  <>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="4.2" />
    <circle cx="12" cy="12" r="0.9" fill="currentColor" />
  </>
);
export const IconBranch = make(
  <>
    <circle cx="7" cy="5.5" r="2" />
    <circle cx="7" cy="18.5" r="2" />
    <circle cx="17" cy="8" r="2" />
    <path d="M7 7.5v9M17 10c0 3.5-3 4.5-10 6.5" />
  </>
);
export const IconRadar = make(
  <>
    <rect x="3.5" y="4" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="4" width="7" height="4.5" rx="1.6" />
    <rect x="13.5" y="11" width="7" height="9" rx="1.6" />
    <rect x="3.5" y="13.5" width="7" height="6.5" rx="1.6" />
  </>
);
export const IconInbox = make(<path d="M4 13.5l2.2-8h11.6l2.2 8v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM4 13.5h4.5l1.2 2.5h4.6l1.2-2.5H20" />);
export const IconPulse = make(<path d="M3.5 12h4l2-5.5 4 11 2-5.5h5" />);
export const IconQr = make(
  <>
    <rect x="4" y="4" width="6" height="6" rx="1" />
    <rect x="14" y="4" width="6" height="6" rx="1" />
    <rect x="4" y="14" width="6" height="6" rx="1" />
    <path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 19.5h1.5M19.5 14v1.5" />
  </>
);

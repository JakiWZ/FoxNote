// Minimal line-icon set (Lucide-style, 24×24, stroke = currentColor).
import type { JSX } from "react";

export type IconName =
  | "files"
  | "search"
  | "graph"
  | "board"
  | "sun"
  | "moon"
  | "terminal"
  | "folder"
  | "folderOpen"
  | "file"
  | "plus"
  | "refresh"
  | "save"
  | "pen"
  | "split"
  | "eye"
  | "sparkles"
  | "chevronRight"
  | "chevronDown"
  | "x"
  | "trash"
  | "link"
  | "fox"
  | "foxFace"
  | "command"
  | "list"
  | "hash"
  | "calendar"
  | "arrowLeft"
  | "arrowRight"
  | "pin"
  | "more"
  | "grip"
  | "branch"
  | "download"
  | "code"
  | "highlight"
  | "quote"
  | "task"
  | "undo"
  | "redo"
  | "settings"
  | "lock"
  | "dashboard"
  | "table"
  | "kanban";

const paths: Record<IconName, JSX.Element> = {
  files: (
    <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7l-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2Z" />
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  table: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 10h18M3 15h18M9 4v16" />
    </>
  ),
  kanban: (
    <>
      <rect x="3" y="4" width="5" height="16" rx="1.5" />
      <rect x="9.5" y="4" width="5" height="10" rx="1.5" />
      <rect x="16" y="4" width="5" height="13" rx="1.5" />
    </>
  ),
  board: (
    <>
      <rect x="3" y="3" width="8" height="7" rx="1.5" />
      <rect x="13" y="14" width="8" height="7" rx="1.5" />
      <path d="M11 6.5h6V14" />
    </>
  ),
  graph: (
    <>
      <circle cx="18" cy="5" r="2.5" />
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="19" r="2.5" />
      <path d="m8.2 10.9 7.6-4.3M8.2 13.1l7.6 4.3" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
  terminal: <path d="m5 8 4 4-4 4M13 16h6" />,
  folder: (
    <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7l-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2Z" />
  ),
  folderOpen: (
    <path d="M4 20h13.5a2 2 0 0 0 1.9-1.4L22 11H7.3a2 2 0 0 0-1.9 1.4L3 20V6a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v2" />
  ),
  file: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z" />
      <path d="M14 3v6h6" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  refresh: <path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" />,
  save: (
    <>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" />
      <path d="M17 21v-8H7v8M7 3v5h8" />
    </>
  ),
  pen: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />,
  split: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  sparkles: (
    <path d="M12 3l1.8 4.7L18.5 9.5 13.8 11.3 12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z" />
  ),
  chevronRight: <path d="m9 6 6 6-6 6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  trash: (
    <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M10 11v6M14 11v6" />
  ),
  link: (
    <path d="M9 15l6-6M10.5 5.5 12 4a4 4 0 0 1 6 6l-1.5 1.5M13.5 18.5 12 20a4 4 0 0 1-6-6l1.5-1.5" />
  ),
  // The app icon's fox tail drawing a line, as a line icon.
  fox: (
    <>
      <path d="M5 18.5C4.2 13.1 8.3 7 17 5c-2 3.6-3.3 7.6-5.9 10.7-1.6 1.8-3.6 2.7-6.1 2.8Z" />
      <path d="M17 5c-1 1.8-1.9 3.4-2.8 4.8" />
      <path d="M4 21c3.5.4 8-.8 13.5 0" />
    </>
  ),
  foxFace: (
    <>
      <path d="M4 3l4.5 5h7L20 3v8c0 4-3.5 7.5-8 10-4.5-2.5-8-6-8-10V3Z" />
      <path d="M9 12h.01M15 12h.01M11 16h2" />
    </>
  ),
  command: (
    <path d="M15 6a3 3 0 1 1 3 3h-3V6ZM9 6a3 3 0 1 0-3 3h3V6ZM15 18a3 3 0 1 0 3-3h-3v3ZM9 18a3 3 0 1 1-3-3h3v3ZM9 9h6v6H9z" />
  ),
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  hash: <path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />,
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </>
  ),
  arrowLeft: <path d="M19 12H5M12 19l-7-7 7-7" />,
  arrowRight: <path d="M5 12h14M12 5l7 7-7 7" />,
  pin: <path d="M12 17v5M9 10.8V4h6v6.8l2 3.2H7l2-3.2Z" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" />,
  grip: <path d="M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01" />,
  branch: (
    <>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="8" r="2.5" />
      <path d="M6 8.5v7M8.5 6H14a4 4 0 0 1 4 4v.5" />
    </>
  ),
  download: <path d="M12 4v11M8 11l4 4 4-4M5 20h14" />,
  code: <path d="m8 8-4 4 4 4M16 8l4 4-4 4" />,
  highlight: <path d="M4 20h16M6 15l7-7 4 4-7 7H6v-4Z" />,
  // Blockquote: a vertical rule with indented text lines.
  quote: <path d="M5 5v14M10 8h9M10 12h9M10 16h6" />,
  task: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  undo: <path d="M9 8H5V4M5.6 15a8 8 0 1 0 1.4-8.4L5 8" />,
  redo: <path d="M15 8h4V4M18.4 15a8 8 0 1 1-1.4-8.4L19 8" />,
  // Open-ended wrench at 45°: C-shaped jaw plus a straight handle.
  settings: (
    <path d="M15.4 4.6a4.5 4.5 0 0 0-5.9 5.9l-6 6a2 2 0 0 0 2.8 2.8l6-6a4.5 4.5 0 0 0 5.9-5.9l-2.7 2.7-2.8-2.8Z" />
  ),
  lock: (
    <>
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
};

export default function Icon({
  name,
  size = 18,
}: {
  name: IconName;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: "block", flexShrink: 0 }}
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

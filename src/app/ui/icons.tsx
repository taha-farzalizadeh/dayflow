/**
 * Minimal inline SVG icon set (currentColor, 24×24, stroke-based).
 * Design-checklist rule: NO emoji as icons; icons never carry meaning alone —
 * every icon-only control ships an aria-label or visible text.
 */

import type { JSX, ReactNode } from 'react';

export interface IconProps {
  size?: number;
  className?: string;
}

type IconFactory = (props: IconProps) => JSX.Element;

/** Build a stroke icon from its inner elements. */
function makeIcon(children: ReactNode): IconFactory {
  return function Icon({ size = 20, className }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        className={className}
      >
        {children}
      </svg>
    );
  };
}

export const IconHome = makeIcon(
  <path d="M4 11.5 12 4l8 7.5M6 10v9a1 1 0 0 0 1 1h3.5v-5h3v5H17a1 1 0 0 0 1-1v-9" />,
);

export const IconSettings = makeIcon(
  <>
    <line x1="4" y1="7" x2="20" y2="7" />
    <circle cx="9" cy="7" r="2.2" />
    <line x1="4" y1="12" x2="20" y2="12" />
    <circle cx="15" cy="12" r="2.2" />
    <line x1="4" y1="17" x2="20" y2="17" />
    <circle cx="7" cy="17" r="2.2" />
  </>,
);

export const IconSearch = makeIcon(
  <>
    <circle cx="11" cy="11" r="6.5" />
    <line x1="16" y1="16" x2="20.5" y2="20.5" />
  </>,
);

export const IconPlus = makeIcon(
  <>
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </>,
);

export const IconBell = makeIcon(
  <path d="M6 9a6 6 0 0 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6M10 19a2 2 0 0 0 4 0" />,
);

export const IconWallet = makeIcon(
  <>
    <rect x="3.5" y="6" width="17" height="13" rx="2.5" />
    <path d="M3.5 9.5h17" />
    <circle cx="16.5" cy="14" r="1.4" />
  </>,
);

export const IconCheckCircle = makeIcon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m8.5 12 2.5 2.5 4.5-5" />
  </>,
);

export const IconCalendar = makeIcon(
  <>
    <rect x="4" y="5.5" width="16" height="15" rx="2" />
    <path d="M4 9.5h16M8.5 3.5v4M15.5 3.5v4" />
  </>,
);

export const IconClock = makeIcon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </>,
);

export const IconPill = makeIcon(
  <>
    <rect x="3.2" y="9.2" width="17.6" height="5.6" rx="2.8" transform="rotate(-35 12 12)" />
    <path d="M9 9.8 14.2 15" transform="rotate(0 12 12)" />
  </>,
);

export const IconNote = makeIcon(
  <>
    <path d="M6 3.5h8.5L19 8v12.5H6z" />
    <path d="M14 3.5V8h5M9 12h6M9 15.5h6" />
  </>,
);

export const IconSun = makeIcon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
  </>,
);

export const IconMoon = makeIcon(<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5" />);

export const IconMonitor = makeIcon(
  <>
    <rect x="3.5" y="5" width="17" height="11" rx="2" />
    <path d="M9 19.5h6M12 16v3.5" />
  </>,
);

export const IconGlobe = makeIcon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.8 2.6 2.8 14.4 0 17-2.8-2.6-2.8-14.4 0-17" />
  </>,
);

export const IconHash = makeIcon(<path d="M9 3.5 7.5 20.5M16.5 3.5 15 20.5M4.5 8.5h15.5M3.5 15.5H19" />);

export const IconX = makeIcon(<path d="m6 6 12 12M18 6 6 18" />);

export const IconAlert = makeIcon(<path d="M12 4 2.5 20h19zM12 10v4.5M12 17.4v.1" />);

export const IconInbox = makeIcon(<path d="M4 4.5h16v15H4zM4 13.5h4.5l1.5 2.5h4l1.5-2.5H20" />);

export const IconDatabase = makeIcon(
  <>
    <ellipse cx="12" cy="6" rx="7.5" ry="2.8" />
    <path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" />
  </>,
);
const categoryPaths: Record<string, string> = {
  Salary: 'M3 7h18v13H3ZM9 7V4h6v3M3 12h18M12 11v3',
  Freelance: 'M4 5h16v12H4ZM2 20h20',
  'Investment income': 'M3 18l7-7 4 4 7-9M15 6h6v6',
  Gifts: 'M4 11h16v10H4ZM2 7h20v4H2ZM12 7v14M12 7Q5 7 6 4T12 7Q19 7 18 4T12 7',
  transfer: 'M3 8h18l-5-5M21 16H3l5 5',
  incoming: 'M19 5 5 19M5 8v11h11',
  outgoing: 'M5 19 19 5M8 5h11v11',
  Food: 'M4 3v5q0 3 3 3t3-3V3M7 3v18M19 21V3q-5 2-5 10h5',
  Groceries: 'M2 4h3l3 12h11l3-9H6M9 20h.1M18 20h.1',
  Transportation: 'M5 17V6q0-3 7-3t7 3v11H5ZM5 12h14M8 15h.1M16 15h.1M8 17l-3 4M16 17l3 4',
  Housing: 'M3 10l9-7 9 7v11h-7v-7h-4v7H3Z',
  Utilities: 'M13 2 4 14h7l-1 8 10-13h-8Z',
  Healthcare: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z',
  Education: 'M2 9l10-5 10 5-10 5ZM6 11v6q6 5 12 0v-6M22 9v7',
  Entertainment: 'M3 6h18v14H3ZM3 10h18M8 6l3 4M15 6l3 4',
  Shopping: 'M4 7h16l1 14H3ZM8 9V6a4 4 0 0 1 8 0v3',
  Subscriptions: 'M20 10a8 8 0 1 0-2 8M20 4v6h-6',
};
export function CategoryMark({ name }: { name: string }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={categoryPaths[name.replace('dayflow.', '')] ?? 'M3 4h9l9 9-8 8-10-10ZM8 8h.1'} />
    </svg>
  );
}

export const GridIcon = makeIcon(<path d="M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z" />);
export const ListIcon = makeIcon(<path d="M4 6h16M4 12h16M4 18h16" />);
export const IconTarget = makeIcon(<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></>);

// SVG avoids automatic bidi mirroring of angle quotation marks.
const Previous = makeIcon(<path d="m15 6-6 6 6 6" />);
const Next = makeIcon(<path d="m9 6 6 6-6 6" />);
export function NavigationArrow({ next = false }: { next?: boolean }) {
  const Arrow = next ? Next : Previous;
  return <Arrow className="flip-rtl" />;
}

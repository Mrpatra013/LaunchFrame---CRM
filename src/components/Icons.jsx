const base = (size, className = '') => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  className: `ico ${className}`.trim(),
  'aria-hidden': true,
})

export function IconPlus({ size = 16, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export function IconX({ size = 18, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export function IconMenu({ size = 16, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  )
}

export function IconArrowRight({ size = 15, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

export function IconArrowUpRight({ size = 13, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  )
}

export function IconLogOut({ size = 17, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5M21 12H9" />
    </svg>
  )
}

export function IconMoreVertical({ size = 16, className }) {
  return (
    <svg {...base(size, className)} fill="currentColor" stroke="none">
      <circle cx="12" cy="5.5" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="12" cy="18.5" r="1.6" />
    </svg>
  )
}

export function IconPencil({ size = 12, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  )
}

export function IconRefresh({ size = 16, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  )
}

export function IconStar({ size = 14, className }) {
  return (
    <svg {...base(size, className)}>
      <polygon points="12 2.5 14.9 8.4 21.4 9.3 16.7 13.9 17.8 20.4 12 17.3 6.2 20.4 7.3 13.9 2.6 9.3 9.1 8.4 12 2.5" />
    </svg>
  )
}

export function IconSmile({ size = 18, className }) {
  return (
    <svg {...base(size, className)}>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2" />
      <circle cx="9" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="10" r="1" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconHash({ size = 15, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M5 9h14M4 15h14M10 4 8 20M16 4l-2 16" />
    </svg>
  )
}

export function IconLock({ size = 14, className }) {
  return (
    <svg {...base(size, className)}>
      <rect x="4.5" y="11" width="15" height="9.5" rx="2" />
      <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
    </svg>
  )
}

export function IconCheck({ size = 13, className }) {
  return (
    <svg {...base(size, className)} strokeWidth={2.2}>
      <path d="M4.5 12.5 9.5 17.5 19.5 6.5" />
    </svg>
  )
}

export function IconChecks({ size = 15, className }) {
  return (
    <svg {...base(size, className)} strokeWidth={2.1}>
      <path d="M2 12.5 6.5 17 15 7" />
      <path d="M9 17l2.2 2L21.5 7" />
    </svg>
  )
}

export function IconArrowLeft({ size = 18, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M19 12H5M12 19l-7-7 7-7" />
    </svg>
  )
}

export function IconSearch({ size = 16, className }) {
  return (
    <svg {...base(size, className)}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

export function IconPlay({ size = 14, className }) {
  return (
    <svg {...base(size, className)} fill="currentColor" strokeWidth={1.4}>
      <path d="M7 4.5v15a.5.5 0 0 0 .77.42l11.5-7.5a.5.5 0 0 0 0-.84L7.77 4.08A.5.5 0 0 0 7 4.5Z" />
    </svg>
  )
}

export function IconBell({ size = 16, className }) {
  return (
    <svg {...base(size, className)}>
      <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  )
}

export function IconCalendar({ size = 16, className }) {
  return (
    <svg {...base(size, className)}>
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
    </svg>
  )
}

export function IconChevronLeft({ size = 16, className }) {
  return <svg {...base(size, className)}><path d="m15 18-6-6 6-6" /></svg>
}

export function IconChevronRight({ size = 16, className }) {
  return <svg {...base(size, className)}><path d="m9 18 6-6-6-6" /></svg>
}

export function IconClock({ size = 16, className }) {
  return <svg {...base(size, className)}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
}

export function IconPin({ size = 16, className }) {
  return <svg {...base(size, className)}><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></svg>
}

export function IconUsers({ size = 16, className }) {
  return (
    <svg {...base(size, className)}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" />
    </svg>
  )
}

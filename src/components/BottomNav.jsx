const ITEMS = [
  {
    href: '#/',
    label: 'Home',
    path: '/',
    icon: (
      <path d="M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" />
    )
  },
  {
    href: '#/sebha',
    label: 'Sebha',
    path: '/sebha',
    icon: (
      <>
        <circle cx="12" cy="12" r="7.5" />
        <circle cx="12" cy="4.5" r="1.6" />
        <circle cx="18.5" cy="9" r="1.6" />
        <circle cx="16" cy="17" r="1.6" />
        <circle cx="8" cy="17" r="1.6" />
        <circle cx="5.5" cy="9" r="1.6" />
      </>
    )
  },
  {
    href: '#/community',
    label: 'Community',
    path: '/community',
    icon: (
      <path d="M12 3.5c2 2.6 3 5.2 3 7.5a3 3 0 1 1-6 0c0-2.3 1-4.9 3-7.5zm-7 12c1.8-.6 4.3-1 7-1s5.2.4 7 1c-1.2 2.3-3.8 4-7 4s-5.8-1.7-7-4z" />
    )
  },
  {
    href: '#/achievements',
    label: 'Honors',
    path: '/achievements',
    icon: (
      <>
        <path d="M7 4h10v3a5 5 0 0 1-10 0z" />
        <path d="M7 5H4.5a0 0 0 0 0 0 0c0 3 1.5 4.5 3.5 5M17 5h2.5c0 3-1.5 4.5-3.5 5" />
        <path d="M12 12v4m-3 4h6m-5-4h4" />
      </>
    )
  },
  {
    href: '#/groups',
    label: 'Groups',
    path: '/groups',
    icon: (
      <>
        <circle cx="8.5" cy="9" r="3" />
        <circle cx="16" cy="10" r="2.5" />
        <path d="M3.5 19c.8-2.6 2.7-4 5-4s4.2 1.4 5 4m1.5-3.5c1.9.2 3.4 1.4 4 3.5" />
      </>
    )
  }
]

export default function BottomNav({ route }) {
  return (
    <nav className="bottom-nav" aria-label="Primary">
      {ITEMS.map((item) => {
        const active = route === item.path
        return (
          <a
            key={item.href}
            href={item.href}
            className={`bottom-nav__item ${active ? 'is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            <svg
              className="bottom-nav__icon"
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {item.icon}
            </svg>
            <span className="bottom-nav__label">{item.label}</span>
            {active && <span className="bottom-nav__marker" aria-hidden="true" />}
          </a>
        )
      })}
    </nav>
  )
}

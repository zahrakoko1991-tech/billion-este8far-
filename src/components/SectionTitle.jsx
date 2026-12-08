/** Mihrab-arch section heading with arabesque hairline divider. */
export default function SectionTitle({ eyebrow, title, arabic, right }) {
  return (
    <div className="section-title">
      <div className="section-title__arch" aria-hidden="true" />
      <div className="section-title__text">
        {eyebrow && <span className="section-title__eyebrow">{eyebrow}</span>}
        <h2 className="section-title__heading">
          {title}
          {arabic && <span className="section-title__arabic" lang="ar">{arabic}</span>}
        </h2>
      </div>
      {right && <div className="section-title__right">{right}</div>}
      <div className="section-title__rule" aria-hidden="true">
        <svg viewBox="0 0 240 8" preserveAspectRatio="none" height="8" width="240">
          <path d="M0 4h108M132 4h108" stroke="currentColor" strokeWidth="1" fill="none" />
          <path d="M120 1l4 3-4 3-4-3z" fill="currentColor" />
        </svg>
      </div>
    </div>
  )
}

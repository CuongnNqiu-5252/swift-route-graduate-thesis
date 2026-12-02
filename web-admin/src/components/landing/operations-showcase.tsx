'use client';

import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { LandingCopy } from './landing-copy';
import { FragmentRows } from './fragment-rows';
import styles from './landing.module.css';

function ZoneMap() {
  return (
    <svg className={styles.zoneMap} viewBox="0 0 320 150" aria-hidden="true" focusable="false">
      <rect width="320" height="150" fill="#EFF6FF" />
      <circle cx="156" cy="74" r="66" fill="#1D4ED8" fillOpacity="0.12" stroke="#1D4ED8" strokeWidth="2" />
      {[[117, 54], [150, 48], [190, 73], [128, 94], [172, 105]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="4" fill="#1D4ED8" />
      ))}
      {[[285, 112], [52, 107], [254, 31]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="4" fill="#B91C1C" />
      ))}
    </svg>
  );
}

export function OperationsShowcase({ copy }: { copy: LandingCopy['showcase'] }) {
  const [active, setActive] = useState(0);
  const current = copy.panels[active];

  return (
    <div className={`${styles.frame} ${styles.showcaseGrid}`}>
      <div className={styles.showcaseText}>
        <h2 id="showcase-title" className={styles.sectionTitle}>{copy.title}</h2>
        <ol className={styles.showcaseOptions} aria-label={copy.region}>
          {copy.panels.map((panel, index) => (
            <li key={panel.name}>
              <button
                type="button"
                aria-pressed={active === index}
                aria-controls="operations-example"
                onClick={() => setActive(index)}
              >
                {panel.name}
                <ArrowUpRight size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div id="operations-example" className={styles.showcaseExample} aria-live="polite">
        <p className={styles.showcaseSummary}>{current.summary}</p>
        <div className={styles.panel} data-ui>
          <div className={styles.fragmentHead}><span className={styles.fragmentTitle}>{current.name}</span></div>
          <div className={styles.fragmentBody}>
            {active === 0 && <ZoneMap />}
            <FragmentRows rows={current.rows} />
            <p className={styles.fragSummary}>{current.note}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

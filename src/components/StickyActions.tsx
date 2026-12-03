import React, { useCallback, useEffect, useState } from 'react';
import { useT } from '../i18n';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';

interface StickyActionsProps {
  /** Show «new photo» and «to cleanup»: only once a photo is loaded, before that there is nothing to go to. */
  photoLoaded: boolean;
  /** Opens the drop zone's file picker. */
  onNewPhoto: () => void;
}

/** Scrolled this far, the hero with the drop zone is off screen and the buttons earn their place. */
const SHOW_AFTER_PX = 240;

/** Below this width the three buttons cover the right edge of every card; see `useScrollDirection`. */
const NARROW_MAX_PX = 640;
/** A scroll shorter than this is a wobble, not a direction. */
const DIRECTION_THRESHOLD_PX = 12;

/**
 * On a phone the stack sits over the last 60 px of every line for the whole length of section
 * 02 («Временные метаданные отсутствуют или был|и удалены»). Fixed elements always cover
 * something; what can change is when. Reading is scrolling down, so the buttons go away while
 * the page moves down and come back on the first scroll up — the moment someone is looking for
 * a way back to the top, the picker or the cleanup. Wide screens have margin to spare and keep
 * the buttons still.
 */
function useScrollDirection(): 'up' | 'down' {
  const [direction, setDirection] = useState<'up' | 'down'>('up');
  useEffect(() => {
    let last = window.scrollY;
    const update = () => {
      const y = window.scrollY;
      const delta = y - last;
      if (Math.abs(delta) < DIRECTION_THRESHOLD_PX) return;
      last = y;
      setDirection(delta > 0 ? 'down' : 'up');
    };
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  return direction;
}

function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window === 'undefined' ? false : window.innerWidth <= NARROW_MAX_PX
  );
  useEffect(() => {
    const query = window.matchMedia(`(max-width: ${NARROW_MAX_PX}px)`);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

/**
 * Three fixed buttons in the bottom-right corner, `.fy-scroll-top` in styles.css (the design
 * system's former `.v4-scroll-top`, kept here since DS v1 dropped its scroll chrome): «Наверх»
 * (the arrow) and, once a photo is loaded, «К очистке» (a downward arrow to section 03) and
 * «Загрузить новое фото» (a picture-plus pictogram that opens the drop zone's file picker). All
 * appear after the first screen has been scrolled past, stay out of the Tab order until then
 * (the class toggles visibility) and disappear in print.
 *
 * «К очистке» is navigation, not a call to action: the facts section runs long, and section 03
 * is otherwise several screens of scrolling away. It moves the viewport and nothing else.
 */
export const StickyActions: React.FC<StickyActionsProps> = ({ photoLoaded, onNewPhoto }) => {
  const t = useT();
  const reducedMotion = usePrefersReducedMotion();
  const [scrolled, setScrolled] = useState(false);
  const direction = useScrollDirection();
  const narrow = useIsNarrow();

  useEffect(() => {
    const update = () => setScrolled(window.scrollY > SHOW_AFTER_PX);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  const toCleanup = useCallback(() => {
    const heading = document.getElementById('sec-cleanup');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
    heading.focus({ preventScroll: true });
  }, [reducedMotion]);

  const visible = scrolled && !(narrow && direction === 'down') ? ' is-visible' : '';
  return (
    <>
      {photoLoaded ? (
        <button
          type="button"
          className={`fy-scroll-top fy-sticky-new${visible}`}
          onClick={onNewPhoto}
          aria-label={t('newPhotoLabel')}
          title={t('newPhotoLabel')}
        >
          {/* A picture (frame, sun, hills) with a plus in the corner: «another photo». */}
          <svg
            className="fy-sticky-icon"
            viewBox="0 0 24 24"
            width="20"
            height="20"
            aria-hidden="true"
            focusable="false"
          >
            <rect x="3" y="7" width="12" height="12" />
            <circle cx="7" cy="11" r="1.5" />
            <path d="M4 18 L8.5 13 L11 15.5 L12.5 14 L14.5 16" />
            <path d="M19.75 3.5 V10.5 M16.25 7 H23.25" />
          </svg>
        </button>
      ) : null}
      {photoLoaded ? (
        <button
          type="button"
          className={`fy-scroll-top fy-sticky-cleanup${visible}`}
          onClick={toCleanup}
          aria-label={t('toCleanupLabel')}
          title={t('toCleanupLabel')}
        >
          ↓
        </button>
      ) : null}
      <button
        type="button"
        className={`fy-scroll-top${visible}`}
        onClick={() => window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' })}
        aria-label={t('scrollTopLabel')}
        title={t('scrollTopLabel')}
      >
        ↑
      </button>
    </>
  );
};

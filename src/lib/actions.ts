/** Options configuring the {@link inView} Svelte intersection-observer action. */
export interface InViewOptions {
  delay?: number;
  threshold?: number;
  once?: boolean;
}

/**
 * Svelte action that reveals an element by adding `.is-visible` when it enters the viewport.
 *
 * @param node - Target HTML element.
 * @param options - Delay, intersection threshold, and one-shot options.
 * @returns Svelte action lifecycle object with `destroy`.
 */
export function inView(node: HTMLElement, options: InViewOptions = {}) {
  const { delay = 0, threshold = 0.05, once = true } = options;

  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  node.classList.add('reveal-item');
  if (delay > 0) {
    node.style.transitionDelay = `${delay}ms`;
  }

  if (prefersReduced || typeof IntersectionObserver === 'undefined') {
    node.classList.add('is-visible');
    return {};
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          node.classList.add('is-visible');
          if (once) {
            observer.unobserve(node);
          }
        } else if (!once) {
          node.classList.remove('is-visible');
        }
      }
    },
    {
      threshold,
      rootMargin: '0px 0px -16px 0px',
    }
  );

  observer.observe(node);

  return {
    destroy() {
      observer.disconnect();
    },
  };
}

/**
 * Svelte action that invokes `onIntersect` whenever a sentinel element approaches the viewport.
 *
 * @param node - Sentinel HTML element.
 * @param onIntersect - Callback invoked when the sentinel intersects.
 * @returns Svelte action lifecycle object with `update` and `destroy`.
 */
export function sentinelObserve(node: HTMLElement, onIntersect: () => void) {
  if (typeof IntersectionObserver === 'undefined') return {};

  let callback = onIntersect;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          callback();
        }
      }
    },
    { rootMargin: '120px' }
  );

  observer.observe(node);

  return {
    update(nextFn: () => void) {
      callback = nextFn;
    },
    destroy() {
      observer.disconnect();
    },
  };
}

/**
 * Attaches a global passive scroll listener that toggles `data-scrolling="true"` on active
 * scroll containers for custom scrollbar visibility transitions.
 *
 * @returns Cleanup function removing the scroll listener.
 */
export function setupGlobalScrollVisibility(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

  const handleScroll = (event: Event) => {
    const rawTarget = event.target;
    const el: Element =
      rawTarget === document || rawTarget === window || !(rawTarget instanceof Element)
        ? document.documentElement
        : rawTarget;

    el.setAttribute('data-scrolling', 'true');

    const prevTimer = timers.get(el);
    if (prevTimer) clearTimeout(prevTimer);

    const nextTimer = setTimeout(() => {
      el.removeAttribute('data-scrolling');
      timers.delete(el);
    }, 850);

    timers.set(el, nextTimer);
  };

  window.addEventListener('scroll', handleScroll, { passive: true, capture: true });

  return () => {
    window.removeEventListener('scroll', handleScroll, { capture: true });
  };
}

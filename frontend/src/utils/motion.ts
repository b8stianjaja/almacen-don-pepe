import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';

export const MOTION_DURATIONS = {
  micro: 0.16,
  fast: 0.24,
  base: 0.32,
  reveal: 0.42,
} as const;

export const MOTION_EASES = {
  out: 'power3.out',
  soft: 'power2.out',
  snap: 'back.out(1.4)',
} as const;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Smoothly tweens an integer (CLP or grams) toward `target` using GSAP.
 * Snaps immediately on initial mount or when reduced motion is preferred.
 */
export function useAnimatedNumber(
  target: number,
  options?: { duration?: number; snapOnMount?: boolean }
): number {
  const duration = options?.duration ?? MOTION_DURATIONS.fast;
  const snapOnMount = options?.snapOnMount ?? true;

  const [displayValue, setDisplayValue] = useState<number>(() =>
    snapOnMount ? Math.round(target) : 0
  );
  const proxyRef = useRef({ value: snapOnMount ? target : 0 });
  const mountedRef = useRef(false);
  const tweenRef = useRef<gsap.core.Tween | null>(null);

  useEffect(() => {
    const safeTarget = Number.isFinite(target) ? target : 0;

    if (!mountedRef.current) {
      mountedRef.current = true;
      if (snapOnMount || prefersReducedMotion()) {
        proxyRef.current.value = safeTarget;
        setDisplayValue(Math.round(safeTarget));
        return;
      }
    }

    tweenRef.current?.kill();

    if (prefersReducedMotion() || Math.abs(proxyRef.current.value - safeTarget) < 1) {
      proxyRef.current.value = safeTarget;
      setDisplayValue(Math.round(safeTarget));
      return;
    }

    tweenRef.current = gsap.to(proxyRef.current, {
      value: safeTarget,
      duration,
      ease: MOTION_EASES.out,
      onUpdate: () => {
        setDisplayValue(Math.round(proxyRef.current.value));
      },
      onComplete: () => {
        proxyRef.current.value = safeTarget;
        setDisplayValue(Math.round(safeTarget));
      },
    });

    return () => {
      tweenRef.current?.kill();
    };
  }, [target, duration, snapOnMount]);

  return displayValue;
}

/**
 * Smoothly slides and resizes a `.sliding-indicator` element inside `containerRef`
 * to match the bounding rect of the element matched by `activeSelector`.
 */
export function useSlidingIndicator(
  containerRef: React.RefObject<HTMLElement | null>,
  activeSelector: string,
  deps: readonly unknown[],
  options?: { indicatorSelector?: string; axis?: 'x' | 'y' | 'both' }
): void {
  const indicatorSelector = options?.indicatorSelector ?? '.sliding-indicator';
  const axis = options?.axis ?? 'both';
  const initializedRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const indicator = container.querySelector<HTMLElement>(indicatorSelector);
    if (!indicator) {
      return;
    }

    let lastRect: { x: number; y: number; width: number; height: number } | null =
      null;
    let resizeRafId: number | null = null;

    const positionIndicator = (instant: boolean) => {
      const activeEl = container.querySelector<HTMLElement>(activeSelector);
      if (!activeEl) {
        lastRect = null;
        gsap.set(indicator, { opacity: 0 });
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const activeRect = activeEl.getBoundingClientRect();

      const targetX = activeRect.left - containerRect.left + container.scrollLeft;
      const targetY = activeRect.top - containerRect.top + container.scrollTop;
      const targetW = activeRect.width;
      const targetH = activeRect.height;

      if (targetW === 0 && targetH === 0) {
        return;
      }

      if (
        lastRect !== null &&
        Math.abs(lastRect.x - targetX) < 0.5 &&
        Math.abs(lastRect.y - targetY) < 0.5 &&
        Math.abs(lastRect.width - targetW) < 0.5 &&
        Math.abs(lastRect.height - targetH) < 0.5
      ) {
        return;
      }
      lastRect = { x: targetX, y: targetY, width: targetW, height: targetH };

      const vars: gsap.TweenVars = {
        opacity: 1,
        width: targetW,
        height: targetH,
        top: 0,
        left: 0,
      };
      if (axis === 'x' || axis === 'both') {
        vars.x = targetX;
      }
      if (axis === 'y' || axis === 'both' || axis === 'x') {
        vars.y = targetY;
      }

      if (instant || prefersReducedMotion()) {
        gsap.set(indicator, vars);
      } else {
        gsap.to(indicator, {
          ...vars,
          duration: 0.28,
          ease: MOTION_EASES.out,
          overwrite: 'auto',
        });
      }
    };

    const scheduleResizePosition = () => {
      if (resizeRafId !== null) {
        window.cancelAnimationFrame(resizeRafId);
      }
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = null;
        positionIndicator(true);
      });
    };

    const shouldBeInstant = !initializedRef.current;
    initializedRef.current = true;
    const rafId = window.requestAnimationFrame(() => {
      positionIndicator(shouldBeInstant);
    });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(scheduleResizePosition)
        : null;
    resizeObserver?.observe(container);

    window.addEventListener('resize', scheduleResizePosition);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (resizeRafId !== null) {
        window.cancelAnimationFrame(resizeRafId);
      }
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleResizePosition);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, activeSelector, indicatorSelector, axis, ...deps]);
}

/**
 * Crisp fade + subtle scale/rise entrance for modals and elevated drawers.
 */
export function animateModalEntrance(
  backdropEl: HTMLElement | null,
  cardEl: HTMLElement | null
): gsap.core.Timeline | null {
  if (prefersReducedMotion()) {
    if (backdropEl) gsap.set(backdropEl, { opacity: 1 });
    if (cardEl) gsap.set(cardEl, { opacity: 1, y: 0, scale: 1 });
    return null;
  }

  const tl = gsap.timeline();
  if (backdropEl) {
    tl.fromTo(
      backdropEl,
      { opacity: 0 },
      { opacity: 1, duration: MOTION_DURATIONS.micro, ease: MOTION_EASES.soft },
      0
    );
  }
  if (cardEl) {
    tl.fromTo(
      cardEl,
      { opacity: 0, y: 14, scale: 0.97 },
      {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: MOTION_DURATIONS.fast,
        ease: MOTION_EASES.out,
        clearProps: 'transform',
      },
      0
    );
  }
  return tl;
}

/**
 * Tactile horizontal shake for invalid PIN or error feedback.
 */
export function animateShake(el: HTMLElement | null): void {
  if (!el || prefersReducedMotion()) {
    return;
  }
  gsap.fromTo(
    el,
    { x: 0 },
    {
      keyframes: [
        { x: -8, duration: 0.055 },
        { x: 8, duration: 0.055 },
        { x: -6, duration: 0.05 },
        { x: 6, duration: 0.05 },
        { x: -3, duration: 0.045 },
        { x: 0, duration: 0.045 },
      ],
      ease: 'power2.inOut',
      overwrite: 'auto',
      clearProps: 'transform',
    }
  );
}

/**
 * Fast, lightweight staggered reveal for product tiles, cards, or chart bars.
 * Total stagger delay is strictly capped at 0.24s so large lists feel instant.
 */
export function animateStaggerCards(
  containerEl: HTMLElement | null,
  itemSelector: string
): gsap.core.Tween | null {
  if (!containerEl || prefersReducedMotion()) {
    return null;
  }
  const items = Array.from(containerEl.querySelectorAll<HTMLElement>(itemSelector));
  if (items.length === 0) {
    return null;
  }
  const subset = items.slice(0, 24);
  const perItem = Math.min(0.022, 0.22 / Math.max(subset.length, 1));

  return gsap.fromTo(
    subset,
    { opacity: 0, y: 8 },
    {
      opacity: 1,
      y: 0,
      duration: MOTION_DURATIONS.fast,
      ease: MOTION_EASES.soft,
      stagger: perItem,
      clearProps: 'transform,opacity',
      overwrite: 'auto',
    }
  );
}

/**
 * Micro tactile pop when tapping a quick tile or updating a badge.
 */
export function animatePop(el: HTMLElement | null): void {
  if (!el || prefersReducedMotion()) {
    return;
  }
  gsap.fromTo(
    el,
    { scale: 1 },
    {
      keyframes: [
        { scale: 0.95, duration: 0.065 },
        { scale: 1.03, duration: 0.085 },
        { scale: 1, duration: 0.08 },
      ],
      ease: 'power2.out',
      overwrite: 'auto',
      clearProps: 'transform',
    }
  );
}

/**
 * Smooth height + opacity reveal for inline drawers (Vuelto, Filters, Daily Sales, Denominations).
 */
export function animateHeightReveal(el: HTMLElement | null, isOpen: boolean): void {
  if (!el) {
    return;
  }
  if (prefersReducedMotion()) {
    gsap.set(el, { clearProps: 'height,opacity,overflow,transform' });
    return;
  }
  if (isOpen) {
    gsap.fromTo(
      el,
      { opacity: 0, y: -6 },
      {
        opacity: 1,
        y: 0,
        duration: MOTION_DURATIONS.fast,
        ease: MOTION_EASES.out,
        clearProps: 'transform,opacity',
        overwrite: 'auto',
      }
    );
  }
}

/**
 * Celebratory receipt stamp entrance when a checkout succeeds.
 */
export function animateReceiptStamp(el: HTMLElement | null): void {
  if (!el || prefersReducedMotion()) {
    return;
  }
  gsap.fromTo(
    el,
    { opacity: 0, y: 12, scale: 0.96 },
    {
      opacity: 1,
      y: 0,
      scale: 1,
      duration: 0.34,
      ease: MOTION_EASES.snap,
      clearProps: 'transform',
    }
  );
}

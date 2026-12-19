import React, { memo, useEffect, useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

let isPluginRegistered = false;
const boundEnterEls = new WeakSet();
const boundKpiEls = new WeakSet();
const boundRevealEls = new WeakSet();
const boundHoverEls = new WeakSet();

function ensureGsapReady() {
  if (!isPluginRegistered && typeof window !== 'undefined') {
    gsap.registerPlugin(ScrollTrigger);
    ScrollTrigger.config({
      limitCallbacks: true,
      ignoreMobileResize: true
    });
    isPluginRegistered = true;
  }
}

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function canFineHover() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

/**
 * Lightweight, DOM-direct numeric counter using GSAP.
 * Never triggers React re-renders during animation frames and preserves tabular layout.
 */
export const AnimatedNumber = memo(({ value = 0, duration = 0.45, decimals = 0, suffix = '' }) => {
  const numRef = useRef(null);
  const numericValue = Number.isFinite(Number(value)) ? Number(value) : 0;
  const prevRef = useRef(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    const el = numRef.current;
    if (!el) return;

    const formatVal = (n) => {
      const formatted = decimals > 0 ? n.toFixed(decimals) : String(Math.round(n));
      return suffix ? `${formatted}${suffix}` : formatted;
    };

    if (prefersReducedMotion()) {
      prevRef.current = numericValue;
      el.textContent = formatVal(numericValue);
      mountedRef.current = true;
      return;
    }

    const startVal = mountedRef.current ? prevRef.current : 0;
    mountedRef.current = true;

    if (startVal === numericValue) {
      el.textContent = formatVal(numericValue);
      return;
    }

    const counter = { val: startVal };
    const tween = gsap.to(counter, {
      val: numericValue,
      duration,
      ease: 'power2.out',
      overwrite: 'auto',
      onUpdate: () => {
        if (numRef.current) {
          numRef.current.textContent = formatVal(counter.val);
        }
      },
      onComplete: () => {
        prevRef.current = numericValue;
        if (numRef.current) {
          numRef.current.textContent = formatVal(numericValue);
        }
      }
    });

    return () => {
      prevRef.current = numericValue;
      tween.kill();
    };
  }, [numericValue, duration, decimals, suffix]);

  const initialText = decimals > 0 ? numericValue.toFixed(decimals) : String(Math.round(numericValue));
  return React.createElement('span', { ref: numRef }, suffix ? `${initialText}${suffix}` : initialText);
});

/**
 * Smooth, GPU-only page entrance & scroll-triggered section reveal orchestrator.
 * - [data-gsap-enter]: immediate staggered fade + subtle slide-up on mount
 * - [data-gsap-kpi]: crisp KPI card stagger on mount
 * - [data-gsap-reveal]: single-shot ScrollTrigger batch reveal for below-the-fold sections
 * - [data-gsap-card] / [data-gsap-btn]: lightweight pointer hover micro-elevation on desktop pointers
 * Automatically cleans up all GSAP timelines, listeners & ScrollTriggers on unmount.
 */
export function useDashboardMotion(containerRef, deps = []) {
  useLayoutEffect(() => {
    const root = containerRef?.current;
    if (!root || prefersReducedMotion()) return;

    ensureGsapReady();

    const cleanupListeners = [];
    const addedEnter = [];
    const addedKpi = [];
    const addedReveal = [];
    const addedHover = [];

    const ctx = gsap.context(() => {
      const enterEls = gsap.utils.toArray('[data-gsap-enter]').filter(el => !boundEnterEls.has(el));
      if (enterEls.length > 0) {
        enterEls.forEach(el => {
          boundEnterEls.add(el);
          addedEnter.push(el);
        });
        gsap.fromTo(
          enterEls,
          { y: 10, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.34,
            stagger: 0.045,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
            overwrite: 'auto'
          }
        );
      }

      const kpiEls = gsap.utils.toArray('[data-gsap-kpi]').filter(el => !boundKpiEls.has(el));
      if (kpiEls.length > 0) {
        kpiEls.forEach(el => {
          boundKpiEls.add(el);
          addedKpi.push(el);
        });
        gsap.fromTo(
          kpiEls,
          { y: 12, opacity: 0, scale: 0.985 },
          {
            y: 0,
            opacity: 1,
            scale: 1,
            duration: 0.32,
            stagger: 0.04,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
            overwrite: 'auto'
          }
        );
      }

      const revealEls = gsap.utils.toArray('[data-gsap-reveal]').filter(el => !boundRevealEls.has(el));
      if (revealEls.length > 0) {
        const vh = window.innerHeight || 800;
        const inView = [];
        const belowFold = [];

        for (let i = 0; i < revealEls.length; i++) {
          const el = revealEls[i];
          boundRevealEls.add(el);
          addedReveal.push(el);
          const rect = el.getBoundingClientRect();
          if (rect.top < vh * 0.94) {
            inView.push(el);
          } else {
            belowFold.push(el);
          }
        }

        if (inView.length > 0) {
          gsap.fromTo(
            inView,
            { y: 12, opacity: 0 },
            {
              y: 0,
              opacity: 1,
              duration: 0.34,
              stagger: 0.045,
              ease: 'power2.out',
              clearProps: 'transform,opacity',
              overwrite: 'auto'
            }
          );
        }

        if (belowFold.length > 0) {
          gsap.set(belowFold, { y: 14, opacity: 0 });
          ScrollTrigger.batch(belowFold, {
            once: true,
            start: 'top 95%',
            onEnter: (batch) => {
              gsap.to(batch, {
                y: 0,
                opacity: 1,
                duration: 0.36,
                stagger: 0.05,
                ease: 'power2.out',
                clearProps: 'transform,opacity',
                overwrite: 'auto'
              });
            }
          });
        }
      }

      if (canFineHover()) {
        const cardEls = gsap.utils.toArray('[data-gsap-card]').filter(el => !boundHoverEls.has(el));
        for (let i = 0; i < cardEls.length; i++) {
          const card = cardEls[i];
          boundHoverEls.add(card);
          addedHover.push(card);
          const onEnter = () => {
            gsap.to(card, { y: -2, duration: 0.16, ease: 'power2.out', overwrite: 'auto' });
          };
          const onLeave = () => {
            gsap.to(card, { y: 0, duration: 0.16, ease: 'power2.out', clearProps: 'transform', overwrite: 'auto' });
          };
          card.addEventListener('pointerenter', onEnter, { passive: true });
          card.addEventListener('pointerleave', onLeave, { passive: true });
          cleanupListeners.push(() => {
            card.removeEventListener('pointerenter', onEnter);
            card.removeEventListener('pointerleave', onLeave);
          });
        }

        const btnEls = gsap.utils.toArray('[data-gsap-btn]').filter(el => !boundHoverEls.has(el));
        for (let i = 0; i < btnEls.length; i++) {
          const btn = btnEls[i];
          boundHoverEls.add(btn);
          addedHover.push(btn);
          const onEnter = () => {
            if (btn.disabled) return;
            gsap.to(btn, { y: -1, scale: 1.01, duration: 0.14, ease: 'power2.out', overwrite: 'auto' });
          };
          const onLeave = () => {
            gsap.to(btn, { y: 0, scale: 1, duration: 0.14, ease: 'power2.out', clearProps: 'transform', overwrite: 'auto' });
          };
          btn.addEventListener('pointerenter', onEnter, { passive: true });
          btn.addEventListener('pointerleave', onLeave, { passive: true });
          cleanupListeners.push(() => {
            btn.removeEventListener('pointerenter', onEnter);
            btn.removeEventListener('pointerleave', onLeave);
          });
        }
      }
    }, root);

    return () => {
      for (let i = 0; i < cleanupListeners.length; i++) {
        cleanupListeners[i]();
      }
      for (let i = 0; i < addedEnter.length; i++) boundEnterEls.delete(addedEnter[i]);
      for (let i = 0; i < addedKpi.length; i++) boundKpiEls.delete(addedKpi[i]);
      for (let i = 0; i < addedReveal.length; i++) boundRevealEls.delete(addedReveal[i]);
      for (let i = 0; i < addedHover.length; i++) boundHoverEls.delete(addedHover[i]);
      ctx.revert();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/**
 * Subtle, non-blocking transition when switching tabs, date ranges, or filters.
 * Skips the very first render to avoid double-animating initial mount.
 */
export function useViewTransition(targetRef, key) {
  const isFirstRef = useRef(true);

  useLayoutEffect(() => {
    if (isFirstRef.current) {
      isFirstRef.current = false;
      return;
    }
    const el = targetRef?.current;
    if (!el || prefersReducedMotion()) return;

    const tween = gsap.fromTo(
      el,
      { opacity: 0.65, y: 5 },
      {
        opacity: 1,
        y: 0,
        duration: 0.22,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
        overwrite: 'auto'
      }
    );

    return () => {
      tween.kill();
    };
  }, [targetRef, key]);
}

import React, { useRef, useState, useCallback, useEffect } from 'react';

export function usePullToRefresh(onRefresh: (opts?: { force?: boolean }) => Promise<void>) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pullStartYRef = useRef<number | null>(null);
  const wheelAccumRef = useRef<number>(0);
  const wheelResetTimerRef = useRef<number | null>(null);
  const isPullRefreshingRef = useRef<boolean>(false);

  const [pullDistance, setPullDistance] = useState(0);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const [pullJustUpdated, setPullJustUpdated] = useState(false);

  useEffect(() => {
    return () => {
      if (wheelResetTimerRef.current) {
        clearTimeout(wheelResetTimerRef.current);
      }
    };
  }, []);

  const triggerRefreshNow = useCallback(async () => {
    if (isPullRefreshingRef.current) return;
    isPullRefreshingRef.current = true;
    setIsPullRefreshing(true);
    setPullDistance(48);
    try {
      await onRefresh({ force: true });
      setPullJustUpdated(true);
      window.setTimeout(() => setPullJustUpdated(false), 1100);
    } finally {
      isPullRefreshingRef.current = false;
      setIsPullRefreshing(false);
      setPullDistance(0);
    }
  }, [onRefresh]);

  const onTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const el = scrollContainerRef.current;
    if (!el || el.scrollTop > 2 || isPullRefreshingRef.current) {
      pullStartYRef.current = null;
      return;
    }
    pullStartYRef.current = e.touches[0]?.clientY ?? null;
  }, []);

  const onTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (pullStartYRef.current === null || isPullRefreshingRef.current) return;
    const el = scrollContainerRef.current;
    if (!el || el.scrollTop > 2) {
      pullStartYRef.current = null;
      setPullDistance(0);
      return;
    }
    const currentY = e.touches[0]?.clientY ?? pullStartYRef.current;
    const deltaY = currentY - pullStartYRef.current;
    if (deltaY > 0) {
      setPullDistance(Math.min(88, Math.round(deltaY * 0.5)));
    } else if (deltaY < -8) {
      pullStartYRef.current = null;
      setPullDistance(0);
    }
  }, []);

  const onTouchEnd = useCallback(() => {
    if (pullStartYRef.current === null) return;
    pullStartYRef.current = null;
    if (pullDistance >= 52 && !isPullRefreshingRef.current) {
      void triggerRefreshNow();
    } else {
      setPullDistance(0);
    }
  }, [pullDistance, triggerRefreshNow]);

  const onWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (isPullRefreshingRef.current) return;
      const el = scrollContainerRef.current;
      if (!el || el.scrollTop > 2) {
        wheelAccumRef.current = 0;
        return;
      }
      if (e.deltaY < -12) {
        wheelAccumRef.current = Math.min(180, wheelAccumRef.current + Math.abs(e.deltaY));
        const visualDist = Math.min(84, Math.round(wheelAccumRef.current * 0.45));
        if (visualDist >= 14) {
          setPullDistance(visualDist);
        }
        if (wheelResetTimerRef.current) {
          clearTimeout(wheelResetTimerRef.current);
        }
        if (wheelAccumRef.current >= 145) {
          wheelAccumRef.current = 0;
          void triggerRefreshNow();
          return;
        }
        wheelResetTimerRef.current = window.setTimeout(() => {
          wheelAccumRef.current = 0;
          if (!isPullRefreshingRef.current) {
            setPullDistance(0);
          }
        }, 320);
      } else if (e.deltaY > 8) {
        wheelAccumRef.current = 0;
        setPullDistance(0);
      }
    },
    [triggerRefreshNow]
  );

  const showPullStatus = pullDistance > 8 || isPullRefreshing || pullJustUpdated;

  return {
    scrollContainerRef,
    pullDistance,
    isPullRefreshing,
    isRefreshing: isPullRefreshing,
    pullJustUpdated,
    showPullStatus,
    bindPullToRefresh: {
      ref: scrollContainerRef,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onWheel,
    },
    pullHandlers: {
      ref: scrollContainerRef,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onWheel,
    },
  };
}

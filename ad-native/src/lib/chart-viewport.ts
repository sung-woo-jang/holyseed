import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';

/**
 * 트레이딩뷰식 차트 조작 — 보이는 구간(start, span)과 십자선(cross)을 관리한다.
 * - 한 손가락 좌우: 이동(관성 포함). 위아래는 실패시켜 바깥 ScrollView가 스크롤한다.
 * - 두 손가락: 확대·축소(초점 기준).
 * - 길게 누르기: 십자선 켜기 → 그대로 밀면 이동. 손을 떼도 남는다.
 * - 탭: 점 가까이면 onTapIndex, 아니면 십자선 끄기. 두 번 탭: 기본 보기 ↔ 전체.
 * - 웹: 마우스를 올리면 십자선, 휠은 확대·축소.
 * 좌표: 점 i의 x = plotL + (i − start + 0.5) / span × plotW. start·span은 실수 인덱스.
 */
export interface ChartViewportOptions {
  n: number;
  plotL: number;
  plotW: number;
  /** 처음 보일 점 수(최근 기준). 없으면 전체 */
  initialSpan?: number;
  minSpan?: number;
  onTapIndex?: (i: number) => void;
}

export interface ChartViewport {
  start: number;
  span: number;
  cross: number | null;
  crossY: number | null;
  /** 보이는(약간 바깥 포함) 인덱스 범위 */
  i0: number;
  i1: number;
  x: (i: number) => number;
  atLatest: boolean;
  toLatest: () => void;
  gesture: ReturnType<typeof Gesture.Race>;
  /** 웹 휠 확대용 — 차트를 감싼 View의 ref에 붙인다 */
  webRef: (el: unknown) => void;
}

export function useChartViewport({ n, plotL, plotW, initialSpan, minSpan = 5, onTapIndex }: ChartViewportOptions): ChartViewport {
  const def = Math.min(n, initialSpan ?? n);
  const lo = Math.min(n, minSpan);
  const clampView = (start: number, span: number) => {
    const s = Math.max(lo, Math.min(n, span));
    return { start: Math.max(-s * 0.1, Math.min(n - s * 0.88, start)), span: s };
  };

  const [view, setView] = useState(() => ({ start: n - def, span: def }));
  const [crossSt, setCrossSt] = useState<{ i: number; y: number } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const geo = useRef({ n, plotL, plotW, onTapIndex, clampView, def });
  geo.current = { n, plotL, plotW, onTapIndex, clampView, def };
  const anim = useRef<number | null>(null);
  const g0 = useRef({ start: 0, span: 0, anchor: 0 });

  // 데이터 개수가 바뀌면(로딩·새 체결) 최근 기준 기본 보기로
  useEffect(() => {
    setView({ start: n - def, span: def });
    setCrossSt(null);
  }, [n]);

  useEffect(() => () => stopAnim(), []);

  function stopAnim() {
    if (anim.current != null) cancelAnimationFrame(anim.current);
    anim.current = null;
  }
  const idxAt = (px: number) => {
    const { start, span } = viewRef.current;
    return start + ((px - geo.current.plotL) / geo.current.plotW) * span - 0.5;
  };
  const nearest = (px: number) => Math.max(0, Math.min(geo.current.n - 1, Math.round(idxAt(px))));
  const apply = (start: number, span: number) => setView(geo.current.clampView(start, span));
  const setCross = (px: number, py: number) => setCrossSt({ i: nearest(px), y: py });

  function momentum(vx: number) {
    stopAnim();
    let v = vx / 1000; // px/ms
    let last = Date.now();
    const step = () => {
      const now = Date.now();
      const dt = now - last;
      last = now;
      const { start, span } = viewRef.current;
      const target = start - ((v * dt) / geo.current.plotW) * span;
      const next = geo.current.clampView(target, span);
      v *= Math.pow(0.994, dt);
      setView(next);
      // 거의 멈췄거나 끝에 닿으면(clamp로 잘림) 정지
      if (Math.abs(v) < 0.02 || Math.abs(next.start - target) > 1e-6) {
        anim.current = null;
        return;
      }
      anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }

  function animateTo(start: number, span: number) {
    stopAnim();
    const from = viewRef.current;
    const t0 = Date.now();
    const step = () => {
      const k = Math.min(1, (Date.now() - t0) / 260);
      const e = 1 - Math.pow(1 - k, 3);
      apply(from.start + (start - from.start) * e, from.span + (span - from.span) * e);
      anim.current = k < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
  }

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .runOnJS(true)
      .activeOffsetX([-10, 10])
      .failOffsetY([-10, 10])
      .maxPointers(1)
      .onStart(() => {
        stopAnim();
        g0.current.start = viewRef.current.start;
      })
      .onUpdate((e) => {
        const { span } = viewRef.current;
        apply(g0.current.start - (e.translationX / geo.current.plotW) * span, span);
      })
      .onEnd((e) => {
        if (Math.abs(e.velocityX) > 250) momentum(e.velocityX);
      });

    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart((e) => {
        stopAnim();
        g0.current.span = viewRef.current.span;
        g0.current.anchor = idxAt(e.focalX);
      })
      .onUpdate((e) => {
        const span = Math.max(lo, Math.min(geo.current.n, g0.current.span / (e.scale || 1)));
        apply(g0.current.anchor + 0.5 - ((e.focalX - geo.current.plotL) / geo.current.plotW) * span, span);
      });

    const crossPan = Gesture.Pan()
      .runOnJS(true)
      .activateAfterLongPress(250)
      .onStart((e) => {
        stopAnim();
        setCross(e.x, e.y);
      })
      .onUpdate((e) => setCross(e.x, e.y));

    const doubleTap = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .maxDistance(20)
      .onEnd((_e, ok) => {
        if (!ok) return;
        setCrossSt(null);
        const { n: count, def: d } = geo.current;
        // 기본 보기에서 두 번 탭하면 전체, 아니면 기본 보기로
        const atDefault = Math.abs(viewRef.current.span - d) < 0.5 && viewRef.current.start >= count - d - 0.5;
        if (atDefault && d < count) animateTo(0, count);
        else animateTo(count - d, d);
      });

    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(10)
      .onEnd((e, ok) => {
        if (!ok) return;
        const i = nearest(e.x);
        const { start, span } = viewRef.current;
        const px = geo.current.plotL + ((i - start + 0.5) / span) * geo.current.plotW;
        if (geo.current.onTapIndex && Math.abs(px - e.x) < 16) geo.current.onTapIndex(i);
        else setCrossSt(null);
      });

    const hover = Gesture.Hover()
      .runOnJS(true)
      .onUpdate((e) => setCross(e.x, e.y))
      .onEnd(() => setCrossSt(null));

    const main = Gesture.Race(crossPan, Gesture.Simultaneous(pan, pinch), Gesture.Exclusive(doubleTap, tap));
    return Platform.OS === 'web' ? Gesture.Simultaneous(main, hover) : main;
  }, [lo]);

  // 웹: 휠 = 확대·축소(마우스 위치 기준), 가로 휠 = 이동
  const wheelEl = useRef<HTMLElement | null>(null);
  const onWheel = useRef((e: WheelEvent) => {
    e.preventDefault();
    stopAnim();
    const el = wheelEl.current;
    if (!el) return;
    const px = e.clientX - el.getBoundingClientRect().left;
    const { start, span } = viewRef.current;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      apply(start + (e.deltaX / geo.current.plotW) * span, span);
      return;
    }
    const anchor = idxAt(px);
    const ns = Math.max(lo, Math.min(geo.current.n, span * Math.exp(e.deltaY * 0.002)));
    apply(anchor + 0.5 - ((px - geo.current.plotL) / geo.current.plotW) * ns, ns);
  });
  const webRef = (el: unknown) => {
    if (Platform.OS !== 'web') return;
    const node = el as HTMLElement | null;
    if (wheelEl.current === node) return;
    wheelEl.current?.removeEventListener('wheel', onWheel.current);
    wheelEl.current = node;
    node?.addEventListener('wheel', onWheel.current, { passive: false });
  };

  const { start, span } = view;
  const x = (i: number) => plotL + ((i - start + 0.5) / span) * plotW;
  return {
    start,
    span,
    cross: crossSt && crossSt.i < n ? crossSt.i : null,
    crossY: crossSt?.y ?? null,
    i0: Math.max(0, Math.floor(start) - 1),
    i1: Math.min(n - 1, Math.ceil(start + span) + 1),
    x,
    atLatest: start + span >= n - 0.6,
    toLatest: () => animateTo(n - span, span),
    gesture,
    webRef,
  };
}

/** 보이는 구간 값들로 적당한 눈금(1·2·2.5·5 단위)과 위아래 여백을 잡는다 — 트레이딩뷰 자동 스케일 */
export function autoScale(values: number[], ticks = 4): { lo: number; hi: number; ticks: number[] } {
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (!isFinite(lo) || !isFinite(hi)) return { lo: 0, hi: 1, ticks: [] };
  const pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.05 || 1;
  lo -= pad;
  hi += pad;
  const raw = (hi - lo) / ticks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = ([1, 2, 2.5, 5, 10].find((k) => raw / (k * mag) <= 1) ?? 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return { lo, hi, ticks: out };
}

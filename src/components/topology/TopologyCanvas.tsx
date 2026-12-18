import { clusterLabel } from '@/i18n/cluster';
import { observationText } from '@/i18n/observation';
import { getLocale, t } from '@/i18n/locale';
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { useConsole } from '@/store/console-store';
import { computeTopologyLayout, hitTestNode, type TopologyLayout } from '@/utils/geometry';
import {
  drawArrivalRipples,
  drawBackgroundField,
  drawDataCenterRegions,
  drawFluidRibbons,
  drawObservedPaths,
  drawNodes,
  drawNodeStateNotices,
  drawVirtualActorFlightLabels,
  drawVirtualActorFlights,
  getCanvasPalette,
} from './canvas-painters';
import { TopologyFluidEngine } from './fluid-engine';
import { CoordinationNotice } from './CoordinationNotice';
import { streamObservation } from '@/utils/stream';

interface ViewportTransform {
  x: number;
  y: number;
  scale: number;
}

export function TopologyCanvas() {
  const {
    activeCluster,
    selectedNodeId,
    setSelectedNodeId,
    layers,
    theme,
    isPaused,
    simSpeed,
    registerLiveFlowHandler,
  } = useConsole();

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fluidEngineRef = useRef<TopologyFluidEngine>(new TopologyFluidEngine());
  const layoutRef = useRef<TopologyLayout>({ nodes: new Map(), regions: [] });
  const clusterRef = useRef(activeCluster);
  const selectedRef = useRef(selectedNodeId);
  const hoveredRef = useRef<string | null>(null);
  const layersRef = useRef(layers);
  const themeRef = useRef(theme);
  const pausedRef = useRef(isPaused);
  const speedRef = useRef(simSpeed);

  const [size, setSize] = useState({ width: 960, height: 560 });
  const [transform, setTransform] = useState<ViewportTransform>({ x: 0, y: 0, scale: 1 });
  const transformRef = useRef(transform);
  const dragStateRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });
  const [cursorStyle, setCursorStyle] = useState<'grab' | 'grabbing' | 'pointer'>('grab');
  const observation = streamObservation(activeCluster.gateway);

  useEffect(() => {
    clusterRef.current = activeCluster;
  }, [activeCluster]);

  useEffect(() => {
    selectedRef.current = selectedNodeId;
  }, [selectedNodeId]);

  useEffect(() => {
    layersRef.current = layers;
  }, [layers]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    pausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    speedRef.current = simSpeed;
  }, [simSpeed]);

  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);

  // Connect live WebSocket EdgeFlowDelta frames directly into the 60fps fluid engine
  useEffect(() => {
    return registerLiveFlowHandler((from, to, kind, rate, visual) => {
      fluidEngineRef.current.ingestLiveFlow(from, to, kind, rate, visual, layersRef.current[kind]);
    });
  }, [registerLiveFlowHandler]);

  // Cleanly reset camera and fluid streams when switching managed clusters
  useEffect(() => {
    setTransform({ x: 0, y: 0, scale: 1 });
    fluidEngineRef.current.reset();
  }, [activeCluster.id]);

  // Observe container resize for crisp HiDPI rendering
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Recompute target layout when node topology or canvas dimensions change
  useEffect(() => {
    layoutRef.current = computeTopologyLayout(activeCluster.nodes, size.width, size.height);
  }, [activeCluster.nodes, size.width, size.height]);

  // True 60/120fps requestAnimationFrame fluid simulation & render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frameId = 0;
    let lastFrameMs = performance.now();

    const render = (nowMs: number) => {
      const dtSec = (nowMs - lastFrameMs) / 1000;
      lastFrameMs = nowMs;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.floor(size.width * dpr);
      const targetH = Math.floor(size.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const palette = getCanvasPalette(themeRef.current);
      const t = transformRef.current;
      const cluster = clusterRef.current;
      const currentLayers = layersRef.current;
      const targetLayout = layoutRef.current;
      const engine = fluidEngineRef.current;
      const timeSec = nowMs / 1000;

      // Advance pure RAF fluid ribbons, arrival ripples & damped node positions
      engine.step(
        cluster,
        targetLayout,
        dtSec,
        reducedMotion || pausedRef.current,
        speedRef.current,
        reducedMotion
      );
      const smoothLayout = engine.getSmoothedLayout(targetLayout, true);

      ctx.save();
      ctx.scale(dpr, dpr);
      drawBackgroundField(ctx, size.width, size.height, palette);

      ctx.translate(size.width / 2 + t.x, size.height / 2 + t.y);
      ctx.scale(t.scale, t.scale);
      ctx.translate(-size.width / 2, -size.height / 2);

      if (currentLayers.showDataCenters) {
        drawDataCenterRegions(ctx, smoothLayout.regions, palette);
      }

      const fieldCenter = { x: size.width / 2, y: size.height / 2 + 4 };

      drawObservedPaths(
        ctx,
        smoothLayout,
        engine,
        fieldCenter,
        selectedRef.current,
        hoveredRef.current,
        currentLayers,
        palette
      );
      drawFluidRibbons(ctx, engine.getRibbons(), smoothLayout, fieldCenter, currentLayers, palette);
      drawArrivalRipples(ctx, engine.getRipples(), smoothLayout, currentLayers, palette);
      drawVirtualActorFlights(ctx, cluster.activeFlights, smoothLayout, fieldCenter, engine, currentLayers, palette);
      drawNodes(
        ctx,
        cluster,
        smoothLayout,
        engine,
        selectedRef.current,
        hoveredRef.current,
        currentLayers.showAddresses,
        timeSec,
        reducedMotion,
        palette
      );
      drawNodeStateNotices(ctx, engine, smoothLayout, palette);
      drawVirtualActorFlightLabels(ctx, cluster.activeFlights, smoothLayout, fieldCenter, engine, currentLayers, palette);

      ctx.restore();
      frameId = window.requestAnimationFrame(render);
    };

    frameId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(frameId);
  }, [size.width, size.height]);

  const clientToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const t = transformRef.current;
    return {
      x: (sx - size.width / 2 - t.x) / t.scale + size.width / 2,
      y: (sy - size.height / 2 - t.y) / t.scale + size.height / 2,
    };
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origX: transformRef.current.x,
      origY: transformRef.current.y,
    };
    setCursorStyle('grabbing');
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (dragStateRef.current.active) {
      const dx = e.clientX - dragStateRef.current.startX;
      const dy = e.clientY - dragStateRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragStateRef.current.moved = true;
      }
      setTransform((prev) => ({
        ...prev,
        x: dragStateRef.current.origX + dx,
        y: dragStateRef.current.origY + dy,
      }));
      return;
    }

    const world = clientToWorld(e.clientX, e.clientY);
    const smoothLayout = fluidEngineRef.current.getSmoothedLayout(layoutRef.current);
    const hit = hitTestNode(smoothLayout, world.x, world.y);
    hoveredRef.current = hit?.id ?? null;
    setCursorStyle(hit ? 'pointer' : 'grab');
  };

  const handlePointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    const wasMoved = dragStateRef.current.moved;
    dragStateRef.current.active = false;
    setCursorStyle('grab');

    if (!wasMoved) {
      const world = clientToWorld(e.clientX, e.clientY);
      const smoothLayout = fluidEngineRef.current.getSmoothedLayout(layoutRef.current);
      const hit = hitTestNode(smoothLayout, world.x, world.y);
      setSelectedNodeId(hit ? hit.id : null);
    }
  };

  const handleWheel = (e: WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    setTransform((prev) => ({
      ...prev,
      scale: Math.min(2.1, Math.max(0.55, Number((prev.scale * factor).toFixed(3)))),
    }));
  };

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        style={{ cursor: cursorStyle }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          hoveredRef.current = null;
          dragStateRef.current.active = false;
        }}
        onWheel={handleWheel}
        aria-label={t('{0} 集群实时动态拓扑画布', clusterLabel(activeCluster))}
      />

      {activeCluster.coordination.enabled && activeCluster.nodes.length > 0 && <div className="pointer-events-none absolute left-3 top-3 max-w-[min(360px,75%)]"><CoordinationNotice coordination={activeCluster.coordination}/></div>}

      {activeCluster.nodes.length > 0 && !observation.healthy && (
        <div role="status" className="pointer-events-none absolute bottom-3 left-3 max-w-[min(360px,75%)] rounded-lg border px-3 py-2 text-[11px] shadow-sm backdrop-blur-md"
          style={{ backgroundColor: 'var(--bg-overlay)', borderColor: 'var(--brand-gold)', color: 'var(--text-secondary)' }}>
          <div className="font-semibold" style={{ color: 'var(--brand-gold)' }}>{observation.label}</div>
          <div className="mt-1">{observation.detail}</div>
          {activeCluster.gateway.lastFlowAt !== undefined && (
            <div className="mt-1" style={{ color: 'var(--text-muted)' }}>
               {t('最近流量样本')} {new Date(activeCluster.gateway.lastFlowAt).toLocaleTimeString(getLocale())}
            </div>
          )}
        </div>
      )}

      {activeCluster.gateway.mode === 'live' && activeCluster.nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div
            className="max-w-sm rounded-xl border px-5 py-4 text-center shadow-lg backdrop-blur-md"
            style={{
              backgroundColor: 'var(--bg-overlay)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="mb-1.5 flex items-center justify-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              <span
                className="h-2 w-2 rounded-full animate-pulse"
                style={{
                  backgroundColor:
                    activeCluster.gateway.status === 'disconnected'
                      ? 'var(--status-unreachable)'
                      : 'var(--brand-gold)',
                }}
              />
              {activeCluster.gateway.status === 'disconnected'
                ? t('Vivid Admin Gateway 连接中断')
                : t('正在连接实时集群 {0}...', clusterLabel(activeCluster))}
            </div>
            <p className="font-mono-tabular text-[11px] break-all" style={{ color: 'var(--text-muted)' }}>
              {observationText(activeCluster.gateway.lastError || activeCluster.gateway.endpointUrl)}
            </p>
          </div>
        </div>
      )}

      {/* Minimalist floating camera controls */}
      <div
        className="absolute right-3 bottom-3 flex items-center gap-1 rounded-lg border p-1 shadow-sm"
        style={{
          backgroundColor: 'var(--bg-overlay)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <button
          type="button"
          onClick={() => setTransform((p) => ({ ...p, scale: Math.min(2.1, p.scale + 0.15) }))}
          aria-label={t('放大画布')}
          className="flex h-7 w-7 items-center justify-center rounded transition-colors hover:opacity-80"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <span
          className="font-mono-tabular min-w-[40px] text-center text-[11px]"
          style={{ color: 'var(--text-muted)' }}
        >
          {Math.round(transform.scale * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setTransform((p) => ({ ...p, scale: Math.max(0.55, p.scale - 0.15) }))}
          aria-label={t('缩小画布')}
          className="flex h-7 w-7 items-center justify-center rounded transition-colors hover:opacity-80"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
        <button
          type="button"
          onClick={() => setTransform({ x: 0, y: 0, scale: 1 })}
          aria-label={t('重置视图居中')}
          className="flex h-7 w-7 items-center justify-center rounded transition-colors hover:opacity-80"
          style={{ color: 'var(--text-secondary)' }}
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

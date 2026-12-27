import { useEffect, useMemo, useRef, useState } from 'react';
import { readPlan, type PlanFile } from '../lib/sweetHome/archive';
import { bounds, inches, layout, type Background } from '../lib/sweetHome/geometry';
import { floorFurniture, type Floor, type Piece, type Point } from '../lib/sweetHome/plan';

const degrees = (angle: number) => angle * 180 / Math.PI;
const coordinates = (points: Point[]) => points.map(p => p.x + ',' + p.y).join(' ');
const dimensions = (p: Piece) => [p.width, p.depth, p.height].map(inches).join(' × ');
const control = 'min-h-[44px] min-w-[44px] rounded-lg px-2 font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-40';

export default function SweetHomePreview({ blob }: { blob: Blob }) {
  const [plan, setPlan] = useState<PlanFile>();
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    readPlan(blob).then(result => {
      if (!active) return;
      setLevel(result.selected);
      setPlan(result);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [blob]);

  if (error) return <p role="alert" className="m-auto text-center text-sm max-w-md px-5 text-white">{error}</p>;
  if (!plan) return <p role="status" className="m-auto text-sm text-white">Reading floor plan…</p>;

  return (
    <section aria-label="Sweet Home 3D preview" className="flex flex-col flex-1 min-h-0 w-full overflow-hidden bg-white rounded-xl">
      <div className="flex flex-wrap items-center justify-between border-b border-ios-gray-200 px-3 py-1 gap-2">
        <h2 className="font-bold text-base text-teal-900">2D floor plan</h2>
        {plan.floors.length > 1 ? (
          <select aria-label="Floor" className="max-w-[60%] min-h-[44px] px-2 bg-ios-gray-100 rounded-lg text-teal-800"
            value={level} onChange={e => setLevel(Number(e.target.value))}>
            {plan.floors.map((floor, i) => <option key={i} value={i}>{floor.name}</option>)}
          </select>
        ) : plan.floors[0].name !== 'Floor plan' && <span className="text-xs text-ios-gray-600 truncate">{plan.floors[0].name}</span>}
      </div>
      <FloorView key={level} floor={plan.floors[level]} plan={plan} />
    </section>
  );
}

function FloorView({ floor, plan }: { floor: Floor; plan: PlanFile }) {
  const [background, setBackground] = useState<Background>();
  const [missingImage, setMissingImage] = useState(false);
  const [list, setList] = useState(false);
  const [picked, setPicked] = useState<Piece | null>(null);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number }>();
  const drawing = useMemo(() => layout(floor, background), [floor, background]);
  const furniture = floorFurniture(floor);
  const image = floor.background;

  // Zoom the layout itself without adding scrollable blank margins on phones.
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (width && height) setSize({ width, height });
    });
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, []);
  const scale = drawing && size.width && size.height
    ? Math.max(drawing.width / size.width, drawing.height / size.height) / zoom : 0;
  const labelSize = Math.max(14, Math.min(28, scale * 11));

  useEffect(() => {
    if (!image) return;
    let active = true;
    let url: string | undefined;
    async function load() {
      if (!image) return;
      const data = await plan.background(image.image);
      if (!active) return;
      if (!data) throw new Error();
      const img = new Image();
      url = URL.createObjectURL(data);
      img.src = url;
      await img.decode();
      if (active) setBackground({ url, x: image.x, y: image.y, width: img.naturalWidth * image.scale, height: img.naturalHeight * image.scale });
    }
    load().catch(() => { if (active) setMissingImage(true); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [image, plan]);

  function changeZoom(next: number) {
    const el = area.current;
    if (!el) return;
    const x = (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth;
    const y = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight;
    setZoom(next);
    requestAnimationFrame(() => el.scrollTo(x * el.scrollWidth - el.clientWidth / 2, y * el.scrollHeight - el.clientHeight / 2));
  }

  return (
    <>
      <div className="flex items-center justify-between gap-1 px-2 border-b border-ios-gray-200 text-sm">
        <button type="button" onClick={() => setList(!list)} aria-pressed={list}
          disabled={!furniture.length} className={control}>
          {list ? 'Show plan' : `Furniture (${furniture.length})`}
        </button>
        {!list && <div className="flex items-center">
          <button type="button" aria-label="Zoom out" className={control + ' text-xl'} disabled={zoom <= 1} onClick={() => changeZoom(zoom / 1.5)}>−</button>
          <button type="button" aria-label="Fit plan" className={control} onClick={() => changeZoom(1)}>Fit</button>
          <button type="button" aria-label="Zoom in" className={control + ' text-xl'} disabled={zoom >= 7} onClick={() => changeZoom(zoom * 1.5)}>+</button>
        </div>}
        {list && <span className="text-xs text-ios-gray-600">W × D × H (inches)</span>}
      </div>
      {missingImage && <p role="status" className="text-sm text-amber-900 bg-amber-50 py-2 px-4">The background image is unavailable. Export a PDF to include it.</p>}
      {list && (
        <div className="flex-1 min-h-0 overflow-auto divide-y divide-ios-gray-200">
          {furniture.map((p, i) => (
            <button key={i} type="button" className={`flex flex-wrap items-center justify-between gap-1 w-full text-left text-sm py-3 px-4 hover:bg-teal-50 ${picked === p ? 'bg-teal-50' : ''}`}
              onClick={() => { setPicked(p); setList(false); setZoom(1); }}>
              <span className="font-semibold text-teal-900 break-words max-w-full">{p.name}</span>
              <span className="tabular-nums text-ios-gray-600">{dimensions(p)}</span>
            </button>
          ))}
        </div>
      )}
      <div ref={area} className={`flex-1 min-h-0 overflow-auto overscroll-contain bg-ios-gray-100 ${list ? 'hidden' : ''} ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
        onPointerDown={e => {
          if (zoom > 1 && e.pointerType === 'mouse' && e.button === 0) {
            drag.current = { x: e.clientX + e.currentTarget.scrollLeft, y: e.clientY + e.currentTarget.scrollTop };
          }
        }}
        onPointerMove={e => {
          if (!drag.current || e.buttons !== 1) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
        }}
        onPointerCancel={() => { drag.current = undefined; }}
        onPointerUp={() => { drag.current = undefined; }}>
        {drawing ? (
          <svg role="img" aria-label={floor.name + ' layout'} className="block bg-white select-none"
            width={scale ? Math.max(size.width, drawing.width / scale) : '100%'}
            height={scale ? Math.max(size.height, drawing.height / scale) : '100%'}
            viewBox={[drawing.x, drawing.y, drawing.width, drawing.height].join(' ')}
            onClick={() => setPicked(null)}>
            {background && <image href={background.url} x={background.x} y={background.y} width={background.width} height={background.height} />}
            {drawing.drawings.map((d, i) => d.kind === 'room' &&
              <polygon key={i} points={coordinates(d.points)} fill="#e1f1ed" fillOpacity={background ? 0.35 : 0.8} stroke="#91b6af" />)}
            {drawing.drawings.map((d, i) => {
              if (d.kind === 'wall') return <polyline key={i} points={coordinates(d.points)} fill="none" stroke="#294643" strokeWidth={d.thickness} strokeLinecap="square" strokeLinejoin="round" />;
              if (d.kind === 'polyline') return <polyline key={i} points={coordinates(d.closed ? [...d.points, d.points[0]] : d.points)} fill="none" stroke="#475f5b" strokeWidth={d.thickness} />;
              if (d.kind !== 'dimensionLine') return null;
              const y = d.offset;
              return (
                <g key={i} transform={`translate(${d.start.x} ${d.start.y}) rotate(${degrees(d.angle)})`}>
                  <path d={`M0 0 V${y} H${d.length} V0`} fill="none" stroke="#64736e" />
                  <text x={d.length / 2} y={y - 4} fontSize={labelSize * 0.9} fill="#294643" textAnchor="middle"
                    transform={Math.abs(d.angle) > Math.PI / 2 ? `rotate(180 ${d.length / 2} ${y})` : undefined}>{inches(d.length)}</text>
                </g>
              );
            })}
            {floor.pieces.map((p, i) => {
              const w = p.planWidth, h = p.planDepth;
              const selected = picked === p;
              return (
                <g key={i} transform={`translate(${p.x} ${p.y}) rotate(${degrees(p.angle)})`}
                  className="cursor-pointer" onClick={e => { e.stopPropagation(); setPicked(selected ? null : p); }}>
                  <title>{p.name} · {dimensions(p)}</title>
                  <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={p.opening ? 0 : 3}
                    fill={selected ? '#0C6B5D' : p.opening ? 'white' : '#fae7c5'}
                    stroke={selected ? '#0C6B5D' : p.opening ? '#336a86' : '#91642a'} strokeWidth="1.5" />
                  {p.opening
                    ? <line x1={-w / 2} x2={w / 2} stroke="#336a86" strokeWidth="2" />
                    : <text textAnchor="middle" dominantBaseline="central" fontSize={Math.min(labelSize, h * .55, 1.6 * w / p.name.length)}
                        fontWeight="600" fill={selected ? 'white' : '#64441c'}>{p.name}</text>}
                </g>
              );
            })}
            <g textAnchor="middle" fill="#124840" fontSize={labelSize * 1.1} fontWeight="600" pointerEvents="none" stroke="white" strokeWidth="3" paintOrder="stroke">
              {drawing.drawings.map((d, i) => {
                if (d.kind === 'label') return <text key={i} transform={`translate(${d.point.x} ${d.point.y}) rotate(${degrees(d.angle)})`}>{d.text}</text>;
                if (d.kind !== 'room' || !d.name) return null;
                const box = bounds(d.points);
                return <text key={i} x={box.x + box.width / 2 + d.offset.x} y={box.y + box.height / 2 + d.offset.y}>{d.name}</text>;
              })}
            </g>
          </svg>
        ) : (
          <p className="p-6 text-sm text-center text-ios-gray-600">
            {image && !missingImage ? 'Loading background…' : 'No visible layout on this floor.'}
          </p>
        )}
      </div>
      {!list && <p aria-live="polite" className="px-4 py-2 text-center text-xs text-teal-900 break-words">
        {picked ? `${picked.name} · ${dimensions(picked)} (W × D × H)`
          : floor.pieces.length ? 'Select a furniture outline to see its dimensions.' : '2D preview · Measurements in inches'}
      </p>}
    </>
  );
}

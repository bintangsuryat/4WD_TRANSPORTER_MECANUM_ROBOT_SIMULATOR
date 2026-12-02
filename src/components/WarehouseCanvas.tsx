import React, { useEffect, useRef } from 'react';
import { PalletTelemetry, TelemetryState } from '../adapters/RobotAdapter';

interface WarehouseCanvasProps {
  telemetry: TelemetryState;
  arenaSize: number;
  onReset?: () => void;
}

const worldToCanvas = (x: number, y: number, size: number, canvasSize: number) => {
  const margin = 13;
  const usable = canvasSize - margin * 2;
  const scale = usable / size;
  return {
    x: margin + (x + size / 2) * scale,
    y: canvasSize - margin - (y + size / 2) * scale,
    scale,
  };
};

export const WarehouseCanvas: React.FC<WarehouseCanvasProps> = ({ telemetry, arenaSize }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const telemetryRef = useRef(telemetry);

  useEffect(() => {
    telemetryRef.current = telemetry;
  }, [telemetry]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(120, rect.width);
      const height = Math.max(120, rect.height);
      const size = Math.min(width, height);

      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const ox = (width - size) / 2;
      const oy = (height - size) / 2;
      const now = telemetryRef.current;
      const pt = (x: number, y: number) => {
        const p = worldToCanvas(x, y, arenaSize, size);
        return { x: p.x + ox, y: p.y + oy, scale: p.scale };
      };

      // Arena background
      ctx.fillStyle = '#0a101b';
      ctx.fillRect(ox, oy, size, size);

      // Grid meter
      ctx.lineWidth = 1;
      for (let meter = -arenaSize / 2; meter <= arenaSize / 2; meter += 1) {
        const a = pt(meter, -arenaSize / 2);
        const b = pt(meter, arenaSize / 2);
        const c = pt(-arenaSize / 2, meter);
        const d = pt(arenaSize / 2, meter);
        ctx.strokeStyle = meter === 0 ? 'rgba(100,116,139,0.3)' : 'rgba(71,85,105,0.14)';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }

      // Pick-up zone (x -1.25..0.05, y -1.9..1.9)
      const pickA = pt(-1.25, 1.9);
      const pickB = pt(0.05, -1.9);
      ctx.fillStyle = 'rgba(14, 165, 233, 0.08)';
      ctx.fillRect(pickA.x, pickA.y, pickB.x - pickA.x, pickB.y - pickA.y);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(pickA.x, pickA.y, pickB.x - pickA.x, pickB.y - pickA.y);
      ctx.setLineDash([]);
      ctx.fillStyle = '#38bdf8';
      ctx.font = '8px ui-monospace, monospace';
      ctx.fillText('PICK-UP', pickA.x + 4, pickA.y + 10);

      // Drop-off zone
      const dropA = pt(1.85, -0.25);
      const dropB = pt(3.25, -1.95);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.1)';
      ctx.fillRect(dropA.x, dropA.y, dropB.x - dropA.x, dropB.y - dropA.y);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
      ctx.strokeRect(dropA.x, dropA.y, dropB.x - dropA.x, dropB.y - dropA.y);
      ctx.fillStyle = '#34d399';
      ctx.fillText('DROP', dropA.x + 4, dropA.y + 10);

      // Rack marker
      const rackA = pt(2.25, 1.7);
      const rackB = pt(2.95, 0.7);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.1)';
      ctx.fillRect(rackA.x, rackA.y, rackB.x - rackA.x, rackB.y - rackA.y);
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
      ctx.strokeRect(rackA.x, rackA.y, rackB.x - rackA.x, rackB.y - rackA.y);
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('RACK', rackA.x + 3, rackA.y + 9);

      // Obstacle pillars
      const obstacles = [
        { x: 1.05, y: 1.45, w: 0.28, h: 0.28 },
        { x: 1.05, y: -1.45, w: 0.28, h: 0.28 },
      ];
      for (const ob of obstacles) {
        const p = pt(ob.x, ob.y);
        const s = ob.w * p.scale;
        ctx.fillStyle = '#854d0e';
        ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
        ctx.strokeStyle = '#f59e0b';
        ctx.strokeRect(p.x - s / 2, p.y - s / 2, s, s);
      }

      // Wall boundary
      const topLeft = pt(-arenaSize / 2, arenaSize / 2);
      const bottomRight = pt(arenaSize / 2, -arenaSize / 2);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.strokeRect(topLeft.x, topLeft.y, bottomRight.x - topLeft.x, bottomRight.y - topLeft.y);

      // Pallets
      for (const pallet of now.pallets) {
        drawPallet(ctx, pallet, pt, now.pose.x, now.pose.y);
      }

      // Robot
      const rp = pt(now.pose.x, now.pose.y);
      const robotLength = 0.42 * rp.scale;
      const robotWidth = 0.34 * rp.scale;
      ctx.save();
      ctx.translate(rp.x, rp.y);
      ctx.rotate(-now.pose.yaw);

      ctx.fillStyle = '#f97316';
      ctx.strokeStyle = '#fdba74';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(-robotLength / 2, -robotWidth / 2, robotLength, robotWidth, 3);
      ctx.fill();
      ctx.stroke();

      // Direction arrow
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(robotLength / 2 + 4, 0);
      ctx.lineTo(robotLength / 2 - 1, -3.5);
      ctx.lineTo(robotLength / 2 - 1, 3.5);
      ctx.closePath();
      ctx.fill();

      // Forks projection
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = Math.max(1.5, 3 * (rp.scale / 100));
      ctx.beginPath();
      ctx.moveTo(robotLength / 2, -robotWidth * 0.24);
      ctx.lineTo(robotLength / 2 + 0.30 * rp.scale, -robotWidth * 0.24);
      ctx.moveTo(robotLength / 2, robotWidth * 0.24);
      ctx.lineTo(robotLength / 2 + 0.30 * rp.scale, robotWidth * 0.24);
      ctx.stroke();
      ctx.restore();

      // Robot heading label
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '8px ui-monospace, monospace';
      ctx.fillText('BOT', rp.x + 6, rp.y - 7);

      requestAnimationFrame(draw);
    };

    const frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [arenaSize]);

  return <canvas ref={canvasRef} className="minimap-canvas" aria-label="Minimap gudang top-down" />;
};

function drawPallet(
  ctx: CanvasRenderingContext2D,
  pallet: PalletTelemetry,
  pt: (x: number, y: number) => { x: number; y: number; scale: number },
  robotX: number,
  robotY: number
) {
  const p = pt(pallet.x, pallet.y);
  const s = p.scale;
  const w = 0.3 * s;
  const h = 0.36 * s;
  const carried = pallet.height > 0.06 && Math.hypot(pallet.x - robotX, pallet.y - robotY) < 0.65;

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(-pallet.yaw);
  ctx.fillStyle = carried ? pallet.color : '#a8794e';
  ctx.strokeStyle = pallet.delivered ? '#34d399' : pallet.color;
  ctx.lineWidth = 1.2;
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.strokeRect(-w / 2, -h / 2, w, h);

  // Crate
  ctx.fillStyle = pallet.color;
  ctx.globalAlpha = 0.82;
  ctx.fillRect(-w * 0.35, -h * 0.32, w * 0.7, h * 0.64);
  ctx.globalAlpha = 1;
  ctx.restore();

  ctx.fillStyle = '#d8dee9';
  ctx.font = '7px ui-monospace, monospace';
  ctx.fillText(pallet.id, p.x + 5, p.y + 7);
}

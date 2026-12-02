import React, { useRef, useState } from 'react';

interface VirtualJoystickProps {
  label: string;
  sublabel?: string;
  axisMode?: '2d' | 'horizontal';
  size?: number;
  externalX?: number; // -1..+1 untuk preview input keyboard/gamepad
  externalY?: number; // -1..+1
  onChange: (x: number, y: number) => void;
}

export const VirtualJoystick: React.FC<VirtualJoystickProps> = ({
  label,
  sublabel,
  axisMode = '2d',
  size = 136,
  externalX = 0,
  externalY = 0,
  onChange,
}) => {
  const padRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  const maxRadius = size * 0.36;

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    let dx = clientX - cx;
    let dy = axisMode === 'horizontal' ? 0 : clientY - cy;

    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }

    const normX = dx / maxRadius;
    const normY = -dy / maxRadius; // atas = +1

    setKnob({ x: dx, y: dy });
    onChange(normX, normY);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerUp = () => {
    setDragging(false);
    setKnob({ x: 0, y: 0 });
    onChange(0, 0);
  };

  const displayX = dragging ? knob.x : Math.max(-1, Math.min(1, externalX)) * maxRadius;
  const displayY =
    axisMode === 'horizontal'
      ? 0
      : dragging
      ? knob.y
      : -Math.max(-1, Math.min(1, externalY)) * maxRadius;

  return (
    <div className="joystick-wrapper">
      <div className="joystick-title">
        <span>{label}</span>
        {sublabel && <small>{sublabel}</small>}
      </div>
      <div
        ref={padRef}
        className={`joystick-pad ${axisMode === 'horizontal' ? 'joystick-pad-1d' : ''}`}
        style={{ width: size, height: axisMode === 'horizontal' ? 76 : size }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="joystick-crosshair-h" />
        {axisMode === '2d' && <div className="joystick-crosshair-v" />}
        <div
          className={`joystick-knob ${dragging ? 'active' : ''}`}
          style={{
            transform: `translate(calc(-50% + ${displayX}px), calc(-50% + ${displayY}px))`,
          }}
        />
      </div>
    </div>
  );
};

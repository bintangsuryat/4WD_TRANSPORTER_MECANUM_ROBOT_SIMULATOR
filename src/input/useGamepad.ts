import { useEffect, useRef, useState } from 'react';

export interface GamepadInputState {
  connected: boolean;
  name: string;
  vxNorm: number;      // -1..+1 (+ maju)
  vyNorm: number;      // -1..+1 (+ geser kiri)
  omegaNorm: number;   // -1..+1 (+ putar kiri)
  forkVel: number;     // -1..+1 (+ naik)
  estopPressed: boolean;
  active: boolean;     // true bila ada input di luar deadzone
}

const DEADZONE = 0.08;

function shapeAxis(raw: number): number {
  if (Math.abs(raw) < DEADZONE) return 0;
  const sign = Math.sign(raw);
  const mag = (Math.abs(raw) - DEADZONE) / (1 - DEADZONE);
  // Kurva kuadratik halus untuk kontrol presisi di kecepatan rendah
  return sign * (0.45 * mag + 0.55 * mag * mag);
}

export function useGamepad(): GamepadInputState {
  const [state, setState] = useState<GamepadInputState>({
    connected: false,
    name: '',
    vxNorm: 0,
    vyNorm: 0,
    omegaNorm: 0,
    forkVel: 0,
    estopPressed: false,
    active: false,
  });

  const lastUpdateRef = useRef<number>(0);

  useEffect(() => {
    let rafId = 0;

    const poll = (now: number) => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = pads.find((p) => p && p.connected) ?? null;

      // Throttle React state updates ~30Hz jika tidak berubah, atau langsung jika aktif
      if (now - lastUpdateRef.current >= 30) {
        lastUpdateRef.current = now;
        if (!pad) {
          setState((prev) =>
            prev.connected
              ? {
                  connected: false,
                  name: '',
                  vxNorm: 0,
                  vyNorm: 0,
                  omegaNorm: 0,
                  forkVel: 0,
                  estopPressed: false,
                  active: false,
                }
              : prev
          );
        } else {
          const leftX = shapeAxis(pad.axes[0] ?? 0);
          const leftY = shapeAxis(pad.axes[1] ?? 0);
          const rightX = shapeAxis(pad.axes[2] ?? 0);

          const lt = pad.buttons[6]?.value ?? 0;
          const rt = pad.buttons[7]?.value ?? 0;
          const lb = pad.buttons[4]?.pressed ? 1 : 0;
          const rb = pad.buttons[5]?.pressed ? 1 : 0;
          const estopBtn = Boolean(pad.buttons[1]?.pressed); // B / Circle

          const vxNorm = -leftY;
          const vyNorm = -leftX;
          const omegaNorm = -rightX;
          const forkUp = Math.max(rt > DEADZONE ? rt : 0, rb);
          const forkDown = Math.max(lt > DEADZONE ? lt : 0, lb);
          const forkVel = forkUp - forkDown;

          const active =
            Math.abs(vxNorm) > 0.001 ||
            Math.abs(vyNorm) > 0.001 ||
            Math.abs(omegaNorm) > 0.001 ||
            Math.abs(forkVel) > 0.001 ||
            estopBtn;

          setState({
            connected: true,
            name: pad.id,
            vxNorm,
            vyNorm,
            omegaNorm,
            forkVel,
            estopPressed: estopBtn,
            active,
          });
        }
      }

      rafId = requestAnimationFrame(poll);
    };

    rafId = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return state;
}

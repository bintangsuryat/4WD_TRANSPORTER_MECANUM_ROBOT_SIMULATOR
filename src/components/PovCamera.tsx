import React from 'react';
import { Camera, Maximize2, Minimize2, ScanEye, VideoOff } from 'lucide-react';

export type PovSource = 'simulation' | 'esp32';

interface PovCameraProps {
  source: PovSource;
  expanded: boolean;
  cameraAvailable: boolean;
  esp32StreamUrl: string;
  feedRef: React.RefObject<HTMLDivElement>;
  onToggleExpanded: () => void;
  onClose: () => void;
  onEsp32StreamUrlChange: (url: string) => void;
}

export const PovCamera: React.FC<PovCameraProps> = ({
  source,
  expanded,
  cameraAvailable,
  esp32StreamUrl,
  feedRef,
  onToggleExpanded,
  onClose,
  onEsp32StreamUrlChange,
}) => {
  const live = source === 'simulation' ? cameraAvailable : Boolean(esp32StreamUrl.trim());

  return (
    <section
      className={`pov-card pov-pip ${expanded ? 'pov-card-expanded' : ''}`}
      aria-label="Kamera depan robot"
    >
      <div className="pov-header">
        <div className="pov-title-wrap">
          <span className="pov-camera-icon"><Camera size={13} /></span>
          <div>
            <strong>FRONT CAMERA <span>· POV</span></strong>
            <small>{source === 'simulation' ? 'FRONT FORKLIFT · CENTER AXIS' : 'ESP32 CAMERA STREAM'}</small>
          </div>
        </div>
        <div className={`pov-live-pill ${live ? 'is-live' : 'is-offline'}`}>
          <i /> {source === 'simulation' ? 'SIMULATION POV' : live ? 'ESP32 CAMERA' : 'NO STREAM'}
        </div>
        <div className="pov-actions">
          <button
            type="button"
            onClick={onToggleExpanded}
            title={expanded ? 'Kecilkan tampilan POV' : 'Perbesar tampilan POV'}
          >
            {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          <button type="button" onClick={onClose} title="Tutup tampilan POV">
            ×
          </button>
        </div>
      </div>

      {source === 'simulation' ? (
        <div className="pov-feed-wrap">
          <div ref={feedRef} className="pov-feed" data-pov-feed="true" />
          <div className="pov-feed-overlay">
            <div className="pov-rec"><i /> LIVE <span>60 FPS</span></div>
            <div className="pov-crosshair"><i /><i /><b /></div>
            <div className="pov-feed-footer">
              <span><ScanEye size={11} /> FRONT FORKLIFT</span>
              <span>FRONT FORKLIFT · FIXED</span>
            </div>
          </div>
          <div className="pov-reticle" />
        </div>
      ) : (
        <div className="pov-hardware-feed">
          {esp32StreamUrl.trim() ? (
            <img src={esp32StreamUrl} alt="Live camera robot ESP32" />
          ) : (
            <div className="pov-no-stream">
              <VideoOff size={20} />
              <strong>ESP32 CAMERA BELUM DIKONFIGURASI</strong>
              <span>
                WebSocket kontrol tidak mengirim video. Masukkan URL stream kamera IP/MJPEG jika
                hardware dilengkapi modul kamera.
              </span>
            </div>
          )}
          <label className="pov-stream-input">
            <span>CAMERA STREAM URL</span>
            <input
              value={esp32StreamUrl}
              onChange={(e) => onEsp32StreamUrlChange(e.target.value)}
              placeholder="http://192.168.4.1:81/stream"
            />
          </label>
        </div>
      )}

      <div className="pov-bottom-line">
        <span>
          <i className={live ? 'green' : 'amber'} />{' '}
          {source === 'simulation'
            ? 'CENTERED FORKLIFT POV'
            : live
              ? 'IP CAMERA STREAM ACTIVE'
              : 'VIDEO STREAM NOT CONNECTED'}
        </span>
        <span>{source === 'simulation' ? 'SYNC: POSE' : 'CONTROL ≠ VIDEO'}</span>
      </div>
    </section>
  );
};

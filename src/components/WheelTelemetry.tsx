import React from 'react';
import { MecanumWheelValues } from '../kinematics/mecanum';
import { Omni3WheelValues } from '../kinematics/omni3';
import { RobotType, getWheelLabels } from '../config/robotConfig';

type WheelValues = MecanumWheelValues | Omni3WheelValues;

interface WheelCardProps {
  title: string;
  rpm: number;
  pwm: number;
  rollerSlash?: string;
}

const WheelCard: React.FC<WheelCardProps> = ({ title, rpm, pwm, rollerSlash }) => {
  const absPwm = Math.min(100, Math.abs(pwm));
  const dir = Math.abs(pwm) < 1 ? 'STOP' : pwm > 0 ? 'FWD ▲' : 'REV ▼';
  const colorClass =
    Math.abs(pwm) < 1 ? 'neutral' : pwm > 0 ? 'positive' : 'negative';

  return (
    <div className={`wheel-card ${colorClass}`}>
      <div className="wheel-card-head">
        <span className="wheel-name">
          {title} {rollerSlash && <em className="roller-tag">{rollerSlash}</em>}
        </span>
        <span className="wheel-dir">{dir}</span>
      </div>
      <div className="wheel-metrics">
        <strong>{Math.round(rpm)} RPM</strong>
        <span>{Math.round(pwm)}%</span>
      </div>
      <div className="wheel-bar-track">
        <div
          className={`wheel-bar-fill ${colorClass}`}
          style={{ width: `${absPwm}%` }}
        />
      </div>
    </div>
  );
};

interface WheelTelemetryProps {
  rpm: WheelValues;
  pwm: WheelValues;
  robotType: RobotType;
}

export const WheelTelemetry: React.FC<WheelTelemetryProps> = ({ rpm, pwm, robotType }) => {
  const labels = getWheelLabels(robotType);
  const rpmArr = Array.isArray(rpm) ? rpm : Object.values(rpm);
  const pwmArr = Array.isArray(pwm) ? pwm : Object.values(pwm);

  // Default roller slashes for mecanum
  const mecanumSlashes: Record<string, string> = {
    FL: '\\',
    FR: '/',
    RL: '/',
    RR: '\\',
  };

  return (
    <div className="panel-section">
      <div className="panel-header">
        <span>{robotType === 'mecanum4wd' ? 'Kinematika Mecanum 4WD' : 'Kinematika Omni 3WD'}</span>
        <span className="badge-subtle">{robotType === 'mecanum4wd' ? 'X-Config' : 'Kiwi Drive'}</span>
      </div>
      <div className="wheel-grid">
        {labels.map((label: string, i: number) => (
          <WheelCard
            key={label}
            title={label}
            rpm={rpmArr[i] || 0}
            pwm={pwmArr[i] || 0}
            rollerSlash={robotType === 'mecanum4wd' ? mecanumSlashes[label] : undefined}
          />
        ))}
      </div>
    </div>
  );
};
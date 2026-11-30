import type { ReactNode } from 'react';

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  disabled,
  format,
  testId,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  format?: (value: number) => number;
  testId?: string;
}) {
  const shown = format ? format(value) : Number(value.toFixed(2));
  return (
    <label className="mini-field wide" style={{ opacity: disabled ? 0.45 : 1 }}>
      {label}
      <span className="field-row">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          data-testid={testId}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={shown}
          disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value))}
          style={{ width: 62 }}
        />
      </span>
    </label>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  children,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className="effect-group" data-on={checked ? 'true' : 'false'}>
      <label className="switch effect-head">
        <span>{label}</span>
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      </label>
      {checked && children && <div className="effect-body">{children}</div>}
    </div>
  );
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="mini-field">
      {label}
      <input type="color" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

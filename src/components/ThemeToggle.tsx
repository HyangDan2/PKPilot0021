import type { ThemeMode } from '../core/theme';
import { Icons } from './Icons';

interface Props {
  theme: ThemeMode;
  onToggle: () => void;
  /** `compact` is the phone header size; `default` sits in the desktop toolbar. */
  size?: 'default' | 'compact';
  className?: string;
}

/**
 * WO-02 — the Sun/Moon slide toggle.
 *
 * A single control that is always visible in the top bar (never behind a menu):
 * the track shows the sun on the left and the moon on the right, and the knob
 * carries the active icon, so the current mode is readable without a tooltip.
 */
export function ThemeToggle({ theme, onToggle, size = 'default', className = '' }: Props) {
  const light = theme === 'light';
  return (
    <button
      type="button"
      className={`theme-toggle ${size} ${light ? 'is-light' : 'is-dark'} ${className}`}
      role="switch"
      aria-checked={light}
      aria-label={light ? '라이트 테마 사용 중 — 다크 테마로 전환' : '다크 테마 사용 중 — 라이트 테마로 전환'}
      title={light ? 'Light 테마 (클릭: Dark)' : 'Dark 테마 (클릭: Light)'}
      onClick={onToggle}
      data-testid="theme-toggle"
      data-theme-state={theme}
    >
      <span className="theme-toggle-track" aria-hidden="true">
        <span className="theme-toggle-icon sun">
          <Icons.sun size={size === 'compact' ? 12 : 11} />
        </span>
        <span className="theme-toggle-icon moon">
          <Icons.moon size={size === 'compact' ? 12 : 11} />
        </span>
        <span className="theme-toggle-knob">
          {light ? <Icons.sun size={size === 'compact' ? 15 : 13} /> : <Icons.moon size={size === 'compact' ? 14 : 12} />}
        </span>
      </span>
    </button>
  );
}

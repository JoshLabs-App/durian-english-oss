import { triggerHaptic } from '../bridge/native';

export interface TriOption<T> {
  value: T;
  label: string;
}

export function TriSlider<T extends string | number | boolean>({
  options,
  value,
  onChange,
}: {
  options: TriOption<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="tri-slider" role="radiogroup">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={active}
            className={`tri-opt ${active ? 'active' : ''}`}
            onClick={() => {
              triggerHaptic('selection');
              onChange(opt.value);
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

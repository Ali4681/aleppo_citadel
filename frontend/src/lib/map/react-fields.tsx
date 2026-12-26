'use client';
/**
 * The console's Select and DatePicker for the map's vanilla DOM panels (closures.ts), so their dropdown and calendar
 * look and behave like the console's (theme, Arabic, keyboard, top layer: the panel's own scrolling never clips them).
 * Each field is a small React root in a host element; `value` reads the current value (YYYY-MM-DD or "" for dates).
 * Call unmount() when the panel is cleared.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Select, type SelectOption } from '@/components/console/Select';
import { DatePicker } from '@/components/console/DatePicker';

export type MountedField = { host: HTMLElement; readonly value: string; unmount: () => void };

function mount(render: (value: string, set: (value: string) => void) => React.ReactNode, initial: string): MountedField {
  const host = document.createElement('div');
  host.className = 'map-react-field';
  let current = initial;
  function Field() {
    const [value, setValue] = useState(initial);
    return render(value, (next) => {
      current = next;
      setValue(next);
    });
  }
  const root = createRoot(host);
  // Rendered at once, so the id is in place for the label's htmlFor and for focus().
  flushSync(() => root.render(<Field />));
  return {
    host,
    get value() {
      return current;
    },
    unmount: () => queueMicrotask(() => root.unmount()),
  };
}

export function mountSelect(options: { id: string; value: string; options: SelectOption[] }): MountedField {
  return mount((value, set) => <Select id={options.id} value={value} options={options.options} onChange={(event) => set(event.target.value)} />, options.value);
}

export function mountDatePicker(options: { id: string; value: string; min?: string; required?: boolean }): MountedField {
  return mount(
    (value, set) => <DatePicker id={options.id} value={value} min={options.min} required={options.required} onChange={(event) => set(event.target.value)} />,
    options.value,
  );
}

'use client';

import { useEffect, useRef } from 'react';
import { mountPreferenceControls } from './preference-controls';

/**
 * React host for the shared language/theme switches. They are built in the browser (the saved theme is only known
 * there), into a box that reserves their size, so nothing shifts when they appear.
 */
export default function PreferenceControls({ className = '' }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => (host.current ? mountPreferenceControls(host.current) : undefined), []);
  return <div ref={host} className={`pref-host ${className}`} />;
}

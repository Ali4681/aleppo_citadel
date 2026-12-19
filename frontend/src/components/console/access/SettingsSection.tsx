import type { ReactNode } from 'react';
import settings from './settings.module.css';

/** A settings section outside SettingsPage itself (cost estimate, AI photo checks): the intro beside a card. */
export function SettingsSection({
  id,
  title,
  description,
  aside,
  children,
}: {
  id: string;
  title: string;
  description: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={settings.section} aria-labelledby={id}>
      <div className={settings.intro}>
        <h2 id={id}>{title}</h2>
        <p>{description}</p>
        {aside}
      </div>
      <div className={settings.card}>{children}</div>
    </section>
  );
}

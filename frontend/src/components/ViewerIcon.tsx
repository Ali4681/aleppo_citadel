import { viewerIcons, type ViewerIconName } from '@/lib/map/viewer-icons';
export default function ViewerIcon({ name }: { name: ViewerIconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {viewerIcons[name].map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

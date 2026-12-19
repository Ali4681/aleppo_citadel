import VoxelCity from '@/components/VoxelCity';
import { pageMetadata } from '@/i18n/server';

export const generateMetadata = () => pageMetadata('meta.mapTitle', 'meta.mapDescription');

export default function Page() {
  return <VoxelCity citadelSource="local_scan" />;
}

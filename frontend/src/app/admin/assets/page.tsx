import AdminConsole from '@/components/console/AdminConsole';
import { pageMetadata } from '@/i18n/server';

export const generateMetadata = () => pageMetadata('meta.adminTitle', 'meta.adminDescription');

/** The asset console (DESIGN.md §9 to §12): navbar, sidebar, command palette and the register pages. */
export default function AssetManagementPage() {
  return <AdminConsole />;
}

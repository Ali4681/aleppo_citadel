import { redirect } from 'next/navigation';

/** Everything is signed-in only: the console (which shows sign-in) is the front door. */
export default function HomePage() {
  redirect('/admin/assets');
}

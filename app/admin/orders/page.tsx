import { redirect } from 'next/navigation';

// Keep old bookmarks working without retaining the Orders page.
export default function LegacyOrdersPage() { redirect('/admin/payments'); }

import { redirect } from 'next/navigation';
import { getRoutePolicy } from '../../lib/admin-access';
import { getAuthenticatedAdminSession } from '../../lib/admin-session-server';

const workspacesPath = '/admin/stores';

export default async function AdminEntryPage() {
  const session = await getAuthenticatedAdminSession();
  if (!session) redirect('/admin/login');

  const policy = getRoutePolicy(workspacesPath);
  if (policy?.roles.includes(session.role) && policy.scopes.includes(session.scope)) {
    redirect(workspacesPath);
  }

  redirect('/admin/platform-activity');
}

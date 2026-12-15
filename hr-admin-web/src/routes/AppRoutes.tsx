import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { HrDashboard } from '../dashboard/HrDashboard';
import { Login } from '../pages/Login';

// The apply form candidates open from a job post: public, and its own code chunk.
const Apply = lazy(() => import('../pages/Apply').then((m) => ({ default: m.Apply })));

/**
 * The payroll blockers WhatsApp message's button: go.getsowaka.com/payroll/<company>/<month>
 * (a WhatsApp button link may only vary at its end). Forwards to that company's own dashboard
 * address, where its people are signed in, on the Payroll Runs page at that month.
 */
function PayrollHop() {
  const { org = '', period = '' } = useParams();
  const page = `/dashboard#payruns${/^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? `/month=${period}` : ''}`;
  const host = window.location.hostname;
  if (/^[a-z0-9-]{2,40}$/.test(org) && (host === 'getsowaka.com' || host.endsWith('.getsowaka.com'))) {
    window.location.replace(`https://${org}.getsowaka.com${page}`);
    return null;
  }
  return <Navigate to={page} replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/dashboard" element={<HrDashboard />} />
      <Route path="/apply" element={<Suspense fallback={null}><Apply /></Suspense>} />
      <Route path="/payroll/:org/:period?" element={<PayrollHop />} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

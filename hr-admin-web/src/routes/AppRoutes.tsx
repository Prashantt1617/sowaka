import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { HrDashboard } from '../dashboard/HrDashboard';
import { Login } from '../pages/Login';

// The apply form candidates open from a job post: public, and its own code chunk.
const Apply = lazy(() => import('../pages/Apply').then((m) => ({ default: m.Apply })));

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/dashboard" element={<HrDashboard />} />
      <Route path="/apply" element={<Suspense fallback={null}><Apply /></Suspense>} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

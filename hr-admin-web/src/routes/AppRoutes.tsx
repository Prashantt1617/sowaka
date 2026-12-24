import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { HrDashboard } from '../dashboard/HrDashboard';
import { Login } from '../pages/Login';

// The apply form candidates open from a job post: public, and its own code chunk.
const Apply = lazy(() => import('../pages/Apply').then((m) => ({ default: m.Apply })));
// Hiring's pages for candidates (careers, apply, pick an interview time, hand in a test): public, one chunk.
const Careers = lazy(() => import('../pages/Careers').then((m) => ({ default: m.Careers })));
const CareersApply = lazy(() => import('../pages/Careers').then((m) => ({ default: m.CareersApply })));
const InterviewPick = lazy(() => import('../pages/Careers').then((m) => ({ default: m.InterviewPick })));
const TestHandIn = lazy(() => import('../pages/Careers').then((m) => ({ default: m.TestHandIn })));

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/dashboard" element={<HrDashboard />} />
      <Route path="/apply" element={<Suspense fallback={null}><Apply /></Suspense>} />
      <Route path="/careers" element={<Suspense fallback={null}><Careers /></Suspense>} />
      <Route path="/careers/:opening" element={<Suspense fallback={null}><CareersApply /></Suspense>} />
      <Route path="/interview/:token" element={<Suspense fallback={null}><InterviewPick /></Suspense>} />
      <Route path="/hiring-test/:token" element={<Suspense fallback={null}><TestHandIn /></Suspense>} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

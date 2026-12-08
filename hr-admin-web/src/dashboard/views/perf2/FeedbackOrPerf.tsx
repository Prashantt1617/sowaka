// Performance › Performance Reviews: the new page where the company has features.performanceV2
// (Sowaka Demo first), the page every other company has had all along elsewhere.
import { useAuth } from '../../auth/AuthContext';
import { Feedback } from '../Feedback';
import { PerfReviews } from './PerfReviews';

export function FeedbackOrPerf() {
  const { user } = useAuth();
  return user?.features?.performanceV2 === true ? <PerfReviews /> : <Feedback />;
}

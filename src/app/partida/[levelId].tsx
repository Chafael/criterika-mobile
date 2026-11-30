import { Redirect, useLocalSearchParams } from 'expo-router';

import { LiveLevelAttempt } from '@/components/activities/live-level-attempt';
import { isLearningLevelId } from '@/data/learning-path-api';
import { useSession } from '@/data/session';

export default function AttemptScreen() {
  const { levelId } = useLocalSearchParams<{ levelId: string }>();
  const sessionId = useSession()?.backend?.sessionId;
  if (!sessionId || !isLearningLevelId(levelId)) return <Redirect href="/" />;
  const id = levelId.toLowerCase();
  return <LiveLevelAttempt key={`${sessionId}:${id}`} levelId={id} sessionId={sessionId} />;
}

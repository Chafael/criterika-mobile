import { Redirect, useLocalSearchParams } from 'expo-router';

import { DemoLevelAttempt } from '@/components/activities/demo-level-attempt';
import { LiveLevelPreview } from '@/components/level-path/live-level-preview';
import { findPathLevel, useDemoPlayer, useLevelPath } from '@/data/level-path';
import { isLearningLevelId } from '@/data/learning-path-api';
import { useSession } from '@/data/session';

export default function LevelScreen() {
  const { levelId } = useLocalSearchParams<{ levelId: string }>();
  const sessionId = useSession()?.backend?.sessionId;
  if (sessionId) {
    if (!isLearningLevelId(levelId)) return <Redirect href="/" />;
    return <LiveLevelPreview key={`${sessionId}:${levelId}`} sessionId={sessionId} levelId={levelId} />;
  }
  return <DemoLevel levelId={levelId} />;
}

function DemoLevel({ levelId }: { levelId: string }) {
  const path = useLevelPath();
  const player = useDemoPlayer();
  const level = findPathLevel(path, levelId);
  const preview = path.previews.find((item) => item.levelId === levelId);

  if (!level?.playable || level.status === 'locked' || !preview) return <Redirect href="/" />;
  return (
    <DemoLevelAttempt
      key={`${player}:${level.id}`}
      player={player}
      level={level}
      preview={preview}
      path={path}
    />
  );
}

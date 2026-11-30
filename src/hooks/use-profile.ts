import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { loadProfile, resumeSave } from '@/data/profile-store';

/**
 * Each time the profile comes back into view: asks the server again unless
 * the last answer is recent, and resumes an open save with its own key once
 * its Retry-After has passed. Never on every render.
 */
export function useProfileOnFocus() {
  useFocusEffect(
    useCallback(() => {
      void loadProfile();
      void resumeSave();
    }, []),
  );
}

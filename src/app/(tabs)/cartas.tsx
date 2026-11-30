import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { CardDetail } from '@/components/collection/card-detail';
import { CollectionList } from '@/components/collection/collection-list';
import { DemoCollection } from '@/components/collection/demo-collection';
import {
  closeCard,
  ensureCollectionLoaded,
  openCard,
  releaseCollection,
  retryWaitSeconds,
  useCollection,
} from '@/data/collection-store';
import { useColors } from '@/theme';

/**
 * Player collection. With a server session it shows only what the API
 * returns; the list stays mounted (hidden) while a card is open so going back
 * keeps its results and cursor.
 */
export default function Cartas() {
  const colors = useColors();
  const state = useCollection();
  const live = state.mode === 'live';
  const idle = live && state.status === 'idle';
  const detailOpen = live && state.detail.status !== 'closed';

  useFocusEffect(
    useCallback(() => {
      void ensureCollectionLoaded();
    }, []),
  );

  // After an account switch the store starts empty again: load the new account's cards.
  useEffect(() => {
    if (idle) void ensureCollectionLoaded();
  }, [idle]);

  useEffect(() => releaseCollection, []);

  useEffect(() => {
    if (!detailOpen) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeCard();
      return true;
    });
    return () => subscription.remove();
  }, [detailOpen]);

  if (state.mode === 'demo') return <DemoCollection />;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <View style={[styles.root, detailOpen && styles.hidden]}>
        <CollectionList state={state} />
      </View>
      {state.detail.status !== 'closed' && (
        <CardDetail
          detail={state.detail}
          retryWait={retryWaitSeconds(state)}
          onBack={closeCard}
          onRetry={(id) => void openCard(id)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  hidden: { display: 'none' },
});

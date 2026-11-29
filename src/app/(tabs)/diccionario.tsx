import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { DictionaryList } from '@/components/dictionary/dictionary-list';
import { TermDetail } from '@/components/dictionary/term-detail';
import { DemoNotice } from '@/components/economy/load-states';
import {
  closeTerm,
  ensureDictionaryLoaded,
  openTerm,
  retryWaitSeconds,
  useDictionary,
} from '@/data/dictionary-store';
import { spacing, useColors } from '@/theme';

/**
 * Player dictionary. The list stays mounted (hidden) while a term is open,
 * so going back keeps its query, results, cursor and scroll position.
 */
export default function Diccionario() {
  const colors = useColors();
  const state = useDictionary();
  const detailOpen = state.mode === 'live' && state.detail.status !== 'closed';

  useFocusEffect(
    useCallback(() => {
      void ensureDictionaryLoaded();
    }, []),
  );

  useEffect(() => {
    if (!detailOpen) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeTerm();
      return true;
    });
    return () => subscription.remove();
  }, [detailOpen]);

  if (state.mode === 'demo') {
    return (
      <View style={[styles.root, styles.demo, { backgroundColor: colors.background }]}>
        <DemoNotice message="El diccionario muestra solo los términos que desbloquea tu cuenta. Esta versión no está conectada a la API, así que no hay términos que mostrar." />
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <View style={[styles.root, detailOpen && styles.hidden]}>
        <DictionaryList state={state} />
      </View>
      {state.detail.status !== 'closed' && (
        <TermDetail
          detail={state.detail}
          retryWait={retryWaitSeconds(state)}
          onBack={closeTerm}
          onRetry={(id) => void openTerm(id)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  demo: { padding: spacing.screen },
  hidden: { display: 'none' },
});

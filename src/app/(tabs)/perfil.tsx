import { ScrollView, StyleSheet } from 'react-native';

import { EconomyPanel } from '@/components/economy/economy-panel';
import { devTools } from '@/dev';
import { useRefreshEconomyOnFocus } from '@/hooks/use-economy';
import { spacing, useColors } from '@/theme';

const DevSessionCloser = devTools?.DevSessionCloser;

/** "17. Perfil" (Figma 1:2328): for now only the economy and progress panel. */
export default function Perfil() {
  const colors = useColors();
  useRefreshEconomyOnFocus();
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.content}>
      <EconomyPanel />
      {DevSessionCloser ? <DevSessionCloser /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
    padding: spacing.screen,
    paddingBottom: spacing.block,
  },
});

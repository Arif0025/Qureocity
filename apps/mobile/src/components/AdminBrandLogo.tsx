import type { ComponentRef, RefObject } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';

export default function AdminBrandLogo({ frameRef, style, large = false }: {
  frameRef?: RefObject<ComponentRef<typeof View> | null>;
  style?: StyleProp<ViewStyle>;
  large?: boolean;
}) {
  const { palette } = useAppTheme();
  return (
    <View ref={frameRef} collapsable={false} style={[styles.frame, large && styles.largeFrame, style]}>
      <Image source={palette.mode === 'dark'
        ? require('../../assets/qureocity-logo-white.png')
        : require('../../assets/qureocity-logo-purple.png')}
        resizeMode="contain" accessibilityLabel="QureoCity" style={styles.logo} />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { width: 46, height: 36 },
  logo: { width: '100%', height: '100%' },
  largeFrame: { width: 83, height: 65 },
});

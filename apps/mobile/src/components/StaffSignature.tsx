import { useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useAppTheme } from '../theme/ThemeContext';

export default function StaffSignature({ value, onChange }: { value: string; onChange?: (value: string) => void }) {
  const { palette } = useAppTheme();
  const width = useRef(300);
  const drawing = useRef(value);
  const point = (x: number, y: number) =>
    Math.round(Math.min(300, Math.max(0, x * 300 / width.current))) + ' ' + Math.round(Math.min(120, Math.max(0, y)));
  return (
    <View style={{ gap: 8 }}>
      <View accessibilityLabel="Signature area" onLayout={event => { width.current = event.nativeEvent.layout.width; }}
        onStartShouldSetResponder={() => !!onChange}
        onMoveShouldSetResponder={() => !!onChange}
        onResponderTerminationRequest={() => false}
        onResponderGrant={event => {
          drawing.current = value + 'M' + point(event.nativeEvent.locationX, event.nativeEvent.locationY);
        }}
        onResponderMove={event => {
          if (drawing.current.length > 78000) return;
          drawing.current += 'L' + point(event.nativeEvent.locationX, event.nativeEvent.locationY);
          onChange?.(drawing.current);
        }}
        style={{ height: 120, borderWidth: 1, borderColor: palette.outline, borderRadius: 10, backgroundColor: palette.surfaceHigh }}>
        <View pointerEvents="none" style={{ flex: 1 }}>
          <Svg width="100%" height={120} viewBox="0 0 300 120" preserveAspectRatio="none">
            <Path d={value} stroke={palette.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </Svg>
        </View>
      </View>
      {onChange ? <Pressable accessibilityRole="button" onPress={() => { drawing.current = ''; onChange(''); }}>
        <Text style={{ color: palette.primary }}>Clear signature</Text>
      </Pressable> : null}
    </View>
  );
}

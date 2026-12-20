import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

export default function SlidingTabIndicator({ index, count, inset, gap, color }: {
  index: number;
  count: number;
  inset: number;
  gap: number;
  color: string;
}) {
  const [width, setWidth] = useState(0);
  const position = useRef(new Animated.Value(Math.max(index, 0))).current;
  const visibility = useRef(new Animated.Value(index < 0 ? 0 : 1)).current;
  const tabWidth = Math.max(0, (width - gap * (count - 1)) / count);

  useEffect(() => {
    const animations = [
      Animated.timing(visibility, { toValue: index < 0 ? 0 : 1, duration: 150, useNativeDriver: true }),
    ];
    if (index >= 0) animations.push(Animated.timing(position, {
      toValue: index, duration: 230, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    }));
    const animation = Animated.parallel(animations);
    animation.start();
    return () => animation.stop();
  }, [index, position, visibility]);

  return (
    <View pointerEvents="none" onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={[StyleSheet.absoluteFill, { top: inset, bottom: inset, left: inset, right: inset }]}>
      {tabWidth > 0 ? (
        <Animated.View style={{
          width: tabWidth, height: '100%', borderRadius: 999, backgroundColor: color, opacity: visibility,
          transform: [{ translateX: position.interpolate({ inputRange: [0, 1], outputRange: [0, tabWidth + gap] }) }],
        }} />
      ) : null}
    </View>
  );
}

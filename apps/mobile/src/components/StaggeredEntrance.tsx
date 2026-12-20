import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing } from 'react-native';

export default function StaggeredEntrance({ index = 0, children }: { index?: number; children: ReactNode }) {
  const entrance = useRef(new Animated.Value(0)).current;
  const delay = useRef(Math.min(index, 4) * 45).current;
  useEffect(() => {
    const animation = Animated.timing(entrance, {
      toValue: 1, delay, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [delay, entrance]);

  return (
    <Animated.View style={{
      opacity: entrance,
      transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
    }}>
      {children}
    </Animated.View>
  );
}

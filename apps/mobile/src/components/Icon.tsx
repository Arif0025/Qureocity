import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { colors } from '../theme/tokens';

export type IconName =
  | 'home'
  | 'personAdd'
  | 'profile'
  | 'calendarMonth'
  | 'moreTime'
  | 'overview'
  | 'customers'
  | 'plans'
  | 'planCard'
  | 'staff'
  | 'settings'
  | 'requests'
  | 'search'
  | 'bell'
  | 'refresh'
  | 'resetPassword'
  | 'pause'
  | 'renewal'
  | 'rupee'
  | 'leaveCalendar'
  | 'workClock'
  | 'phone'
  | 'message'
  | 'chevronLeft'
  | 'chevronRight'
  | 'plus'
  | 'check'
  | 'clock'
  | 'party'
  | 'cake'
  | 'help'
  | 'logout'
  | 'history'
  | 'hourglass'
  | 'more'
  | 'qr'
  | 'calendar'
  | 'eye'
  | 'eyeOff'
  | 'sun'
  | 'moon'
  | 'close'
  | 'document';

/**
 * Pure React Native geometric icon set — zero native dependencies (100% OTA-safe)
 * and renders identically across Android and iOS without font-glyph variance.
 */
export default function Icon({
  name,
  size = 18,
  color = colors.ink,
  strokeWidth = 1.8,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const s = size;
  const sw = strokeWidth;

  switch (name) {
    case 'home':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
          <Path d="m3 10 9-7 9 7M5.5 9v11h13V9M9.5 20v-6h5v6" />
        </Svg>
      );
    case 'personAdd':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
          <Path d="M15.5 20v-1.5a4.5 4.5 0 0 0-4.5-4.5H6a4.5 4.5 0 0 0-4.5 4.5V20M8.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19 8v7m-3.5-3.5h7" />
        </Svg>
      );
    case 'profile':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
          <Circle cx={12} cy={8} r={3.5} />
          <Path d="M4.5 21v-1.7a7.5 7.5 0 0 1 15 0V21Z" />
        </Svg>
      );
    case 'calendarMonth':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
          <Path d="M5 4.5h14A2.5 2.5 0 0 1 21.5 7v12a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 19V7A2.5 2.5 0 0 1 5 4.5ZM2.5 9h19M7.5 2.5v4M16.5 2.5v4" />
          <Path d="M7 12h.01M12 12h.01M17 12h.01M7 16h.01M12 16h.01M17 16h.01" strokeWidth={sw + 1.2} />
        </Svg>
      );
    case 'moreTime':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
          <Circle cx={10.5} cy={12} r={8.5} />
          <Path d="M10.5 7v5l3 2M19 4v6m-3-3h6" />
        </Svg>
      );
    case 'sun':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round">
          <Circle cx={12} cy={12} r={4} />
          <Path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19" />
        </Svg>
      );
    case 'moon':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinejoin="round">
          <Path d="M20.9 13.4A9 9 0 0 1 10.6 3.1a9 9 0 1 0 10.3 10.3Z" />
        </Svg>
      );
    case 'search':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.68, height: s * 0.68, borderRadius: s * 0.34, borderWidth: sw, borderColor: color, position: 'absolute', left: s * 0.08, top: s * 0.08 }} />
          <View style={{ width: s * 0.36, height: sw, borderRadius: sw, backgroundColor: color, position: 'absolute', right: s * 0.04, bottom: s * 0.14, transform: [{ rotate: '45deg' }] }} />
        </View>
      );

    case 'bell':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.62, height: s * 0.62, borderTopLeftRadius: s * 0.31, borderTopRightRadius: s * 0.31, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, borderWidth: sw, borderBottomWidth: 0, borderColor: color, marginTop: s * 0.08 }} />
          <View style={{ width: s * 0.82, height: sw, borderRadius: sw, backgroundColor: color }} />
          <View style={{ width: s * 0.22, height: s * 0.12, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: color, marginTop: 1 }} />
        </View>
      );

    case 'pause':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Circle cx={12} cy={12} r={10.3} stroke={color} strokeWidth={sw} fill="none" />
          <Path d="M9.6 7.5v9m4.8-9v9" stroke={color} strokeWidth={sw + 0.5} strokeLinecap="round" />
        </Svg>
      );
    case 'resetPassword':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none">
          <Path d="M21.2 13.2A9.4 9.4 0 1 1 19 5.8" stroke={color} strokeWidth={2.7} strokeLinecap="round" />
          <Path d="M21.9 1.2v8.1h-8.1z" fill={color} />
        </Svg>
      );

    case 'refresh':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
          <Path d="M20 12a8 8 0 1 1-2.34-5.66" />
          <Path d="M20 4v4.5h-4.5" />
        </Svg>
      );

    case 'renewal':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Path d="M22 9C20.4 4.5 16.8 2 12 2 7.7 2 4.1 4.6 2.6 8.3L.7 7.2 1.6 13l4.8-3.9-2.1.1C5.8 6.1 8.5 4 12 4c4.3 0 7.7 1.7 10 5ZM2 15c1.6 4.5 5.2 7 10 7 4.3 0 7.9-2.6 9.4-6.3l1.9 1.1-.9-5.8-4.8 3.9 2.1-.1C18.2 17.9 15.5 20 12 20c-4.3 0-7.7-1.7-10-5Z" fill={color} />
        </Svg>
      );

    case 'rupee':
      return (
        <Text allowFontScaling={false} style={{ color, fontSize: s, lineHeight: s, fontWeight: '700', includeFontPadding: false }}>₹</Text>
      );

    case 'workClock':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Circle cx={12} cy={12} r={10.5} stroke={color} strokeWidth={sw} fill="none" />
          <Path d="M12 5v7h5.5" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </Svg>
      );

    case 'leaveCalendar':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Path d="M4 4.5h16a2 2 0 0 1 2 2V21a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 21V6.5a2 2 0 0 1 2-2ZM2 9.5h20M7 2v5m10-5v5"
            stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <Path d="M12 13h.01M15.3 13h.01M18.6 13h.01M5.4 16.4h.01M8.7 16.4h.01M12 16.4h.01M15.3 16.4h.01M18.6 16.4h.01M5.4 19.8h.01M8.7 19.8h.01M12 19.8h.01M15.3 19.8h.01"
            stroke={color} strokeWidth={sw} strokeLinecap="round" />
        </Svg>
      );

    case 'overview':
      return (
        <View style={[styles.box, { width: s, height: s, flexDirection: 'row', flexWrap: 'wrap', gap: s * 0.14, padding: s * 0.1 }]}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={{ width: s * 0.32, height: s * 0.32, borderRadius: 2.5, borderWidth: sw * 0.9, borderColor: color }} />
          ))}
        </View>
      );

    case 'customers':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.38, height: s * 0.38, borderRadius: s * 0.19, borderWidth: sw, borderColor: color, marginBottom: s * 0.06 }} />
          <View style={{ width: s * 0.72, height: s * 0.34, borderTopLeftRadius: s * 0.32, borderTopRightRadius: s * 0.32, borderWidth: sw, borderBottomWidth: 0, borderColor: color }} />
        </View>
      );

    case 'staff':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: -s * 0.08 }}>
            <View style={{ alignItems: 'center' }}>
              <View style={{ width: s * 0.32, height: s * 0.32, borderRadius: s * 0.16, borderWidth: sw, borderColor: color, marginBottom: 2 }} />
              <View style={{ width: s * 0.52, height: s * 0.28, borderTopLeftRadius: s * 0.24, borderTopRightRadius: s * 0.24, borderWidth: sw, borderBottomWidth: 0, borderColor: color }} />
            </View>
            <View style={{ alignItems: 'center', marginBottom: 1 }}>
              <View style={{ width: s * 0.24, height: s * 0.24, borderRadius: s * 0.12, borderWidth: sw * 0.85, borderColor: color, marginBottom: 2 }} />
              <View style={{ width: s * 0.34, height: s * 0.2, borderTopRightRadius: s * 0.16, borderTopWidth: sw * 0.85, borderRightWidth: sw * 0.85, borderColor: color }} />
            </View>
          </View>
        </View>
      );

    case 'planCard':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 10h18M7 15h4"
            fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );

    case 'plans':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.78, height: s * 0.56, borderRadius: 4, borderWidth: sw, borderColor: color, justifyContent: 'center', paddingHorizontal: s * 0.12 }}>
            <View style={{ width: s * 0.36, height: sw, backgroundColor: color, borderRadius: 1, marginBottom: s * 0.1 }} />
            <View style={{ width: s * 0.22, height: sw, backgroundColor: color, borderRadius: 1 }} />
          </View>
        </View>
      );

    case 'settings':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Path d="M9.4 2.8h5.2l.7 2.5 1.7 1 2.4-.9 2.6 4.5-1.8 1.8v2l1.8 1.8-2.6 4.5-2.4-.9-1.7 1-.7 2.5H9.4l-.7-2.5-1.7-1-2.4.9L2 15.5l1.8-1.8v-2L2 9.9l2.6-4.5 2.4.9 1.7-1z"
            stroke={color} strokeWidth={sw * 1.25} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <Circle cx={12} cy={12.1} r={3.25} stroke={color} strokeWidth={sw * 1.25} fill="none" />
        </Svg>
      );

    case 'document':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
          <Path d="M14 2.5H6.5A2 2 0 0 0 4.5 4.5v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8Z" />
          <Path d="M14 2.5V8h5.5M8.5 12.5h7M8.5 16h7M8.5 9h2.5" />
        </Svg>
      );
    case 'requests':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.76, height: s * 0.72, borderRadius: 4, borderWidth: sw, borderColor: color, justifyContent: 'flex-end', overflow: 'hidden' }}>
            <View style={{ height: s * 0.28, borderTopWidth: sw, borderColor: color }} />
          </View>
        </View>
      );

    case 'phone':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Path fill={color} d="M6.2 2.2c-.7-1-2.5-.8-3.6.2C.4 4.4.8 8.2 2.6 11.3c2.5 4.3 6 7.7 10.3 10.1 3.2 1.7 7 2 8.7-.3 1.1-1.5 1.2-3 .2-3.7l-4.5-2.8c-.7-.5-1.4-.4-1.9.2l-1.2 1.3c-.4.5-.9.4-1.3.2a14.4 14.4 0 0 1-5.7-5.6c-.2-.4-.2-.9.2-1.3l1.4-1.2c.6-.6.7-1.3.2-2L6.2 2.2Z" />
        </Svg>
      );

    case 'message':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.78, height: s * 0.62, borderRadius: 5, borderBottomLeftRadius: 1, borderWidth: sw, borderColor: color, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
            <View style={{ width: s * 0.42, height: sw * 0.8, backgroundColor: color, borderRadius: 1 }} />
            <View style={{ width: s * 0.28, height: sw * 0.8, backgroundColor: color, borderRadius: 1, alignSelf: 'flex-start', marginLeft: s * 0.12 }} />
          </View>
        </View>
      );

    case 'chevronLeft':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.4, height: s * 0.4, borderLeftWidth: sw, borderBottomWidth: sw, borderColor: color, transform: [{ rotate: '45deg' }], marginLeft: s * 0.14 }} />
        </View>
      );

    case 'chevronRight':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.4, height: s * 0.4, borderRightWidth: sw, borderTopWidth: sw, borderColor: color, transform: [{ rotate: '45deg' }], marginRight: s * 0.14 }} />
        </View>
      );

    case 'plus':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.66, height: sw, borderRadius: sw, backgroundColor: color }} />
          <View style={{ width: sw, height: s * 0.66, borderRadius: sw, backgroundColor: color, position: 'absolute' }} />
        </View>
      );

    case 'close':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.64, height: sw, borderRadius: sw, backgroundColor: color, transform: [{ rotate: '45deg' }] }} />
          <View style={{ width: s * 0.64, height: sw, borderRadius: sw, backgroundColor: color, position: 'absolute', transform: [{ rotate: '-45deg' }] }} />
        </View>
      );

    case 'check':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.56, height: s * 0.3, borderLeftWidth: sw, borderBottomWidth: sw, borderColor: color, transform: [{ rotate: '-45deg' }], marginTop: -s * 0.08 }} />
        </View>
      );

    case 'clock':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw + 0.5} strokeLinecap="round" strokeLinejoin="round">
          <Circle cx={12} cy={12} r={10.3} />
          <Path d="M12 4.5V12h7.2" />
        </Svg>
      );

    case 'history':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.76, height: s * 0.76, borderRadius: s * 0.38, borderWidth: sw, borderColor: color }}>
            <View style={{ width: sw, height: s * 0.24, backgroundColor: color, position: 'absolute', left: s * 0.34 - sw * 0.5, top: s * 0.14, borderRadius: 1 }} />
            <View style={{ width: s * 0.2, height: sw, backgroundColor: color, position: 'absolute', left: s * 0.34 - sw * 0.5, top: s * 0.36 - sw * 0.5, borderRadius: 1 }} />
          </View>
        </View>
      );

    case 'cake':
    case 'party':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: sw, height: s * 0.18, backgroundColor: color, borderRadius: 1, marginBottom: 2 }} />
          <View style={{ width: s * 0.68, height: s * 0.48, borderRadius: 3, borderWidth: sw, borderColor: color, justifyContent: 'center' }}>
            <View style={{ height: sw * 0.85, backgroundColor: color, opacity: 0.6 }} />
          </View>
        </View>
      );

    case 'calendar':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.74, height: s * 0.7, borderRadius: 3, borderWidth: sw, borderColor: color, overflow: 'hidden' }}>
            <View style={{ height: s * 0.2, backgroundColor: color }} />
          </View>
        </View>
      );

    case 'qr':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.74, height: s * 0.74, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignContent: 'space-between' }}>
            <View style={{ width: s * 0.3, height: s * 0.3, borderWidth: sw, borderColor: color, borderRadius: 2 }} />
            <View style={{ width: s * 0.3, height: s * 0.3, borderWidth: sw, borderColor: color, borderRadius: 2 }} />
            <View style={{ width: s * 0.3, height: s * 0.3, borderWidth: sw, borderColor: color, borderRadius: 2 }} />
            <View style={{ width: s * 0.26, height: s * 0.26, backgroundColor: color, borderRadius: 2 }} />
          </View>
        </View>
      );

    case 'more':
      return (
        <View style={[styles.box, { width: s, height: s, flexDirection: 'row', gap: s * 0.14 }]}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ width: s * 0.17, height: s * 0.17, borderRadius: s * 0.09, backgroundColor: color }} />
          ))}
        </View>
      );

    case 'hourglass':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Path fill={color} fillRule="evenodd" d="M7 2.8h10c1.2 0 2 .9 2 2 0 3.8-2.1 6-4.1 7.6 2 1.6 4.1 3.8 4.1 7.6 0 1.1-.8 2-2 2H7c-1.2 0-2-.9-2-2 0-3.8 2.1-6 4.1-7.6C7.1 10.8 5 8.6 5 4.8c0-1.1.8-2 2-2Zm1 4.8c.7 1.3 2 2.2 3.2 3.3.6.5.8 1 .8 1.5 0 .6-.2 1-.8 1.5C9.7 15.3 8 16.8 7.4 19h9.2c-.6-2.2-2.3-3.7-3.8-5.1a2 2 0 0 1-.8-1.5c0-.5.2-1 .8-1.5 1.2-1.1 2.5-2 3.2-3.3H8Z" />
        </Svg>
      );

    case 'help':
      return (
        <Svg width={s} height={s} viewBox="0 0 24 24" accessible={false}>
          <Circle cx={12} cy={12} r={10.3} stroke={color} strokeWidth={sw} fill="none" />
          <Path d="M9.1 8.7a3 3 0 0 1 5.7.8c0 2-2.8 2.1-2.8 4.1" stroke={color} strokeWidth={sw + 0.3} strokeLinecap="round" fill="none" />
          <Circle cx={12} cy={16.9} r={1.15} fill={color} />
        </Svg>
      );

    case 'logout':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ width: s * 0.38, height: s * 0.66, borderLeftWidth: sw, borderTopWidth: sw, borderBottomWidth: sw, borderColor: color, borderTopLeftRadius: 3, borderBottomLeftRadius: 3 }} />
            <View style={{ width: s * 0.34, height: sw, backgroundColor: color, marginLeft: -s * 0.1 }} />
            <View style={{ width: s * 0.2, height: s * 0.2, borderRightWidth: sw, borderTopWidth: sw, borderColor: color, transform: [{ rotate: '45deg' }], marginLeft: -s * 0.16 }} />
          </View>
        </View>
      );

    case 'eye':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.8, height: s * 0.48, borderRadius: s * 0.38, borderWidth: sw, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: s * 0.22, height: s * 0.22, borderRadius: s * 0.11, backgroundColor: color }} />
          </View>
        </View>
      );

    case 'eyeOff':
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.8, height: s * 0.48, borderRadius: s * 0.38, borderWidth: sw, borderColor: color, opacity: 0.65 }} />
          <View style={{ width: s * 0.78, height: sw, backgroundColor: color, position: 'absolute', transform: [{ rotate: '-32deg' }], borderRadius: 1 }} />
        </View>
      );
  }
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
});

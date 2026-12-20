import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Image as SvgImage, Path, Rect, Text as SvgText } from 'react-native-svg';
import { create as createQr } from 'qrcode/lib/core/qrcode';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { supabase } from '../lib/supabase';
import { useAppTheme } from '../theme/ThemeContext';
import { PopIn } from './Motion';
import Icon from './Icon';

type SvgHandle = { toDataURL: (callback: (base64: string) => void, options?: object) => void };

let cachedOrigin: string | null = null;

/** The public web address families open. Comes from the server's push config, or EXPO_PUBLIC_SITE_URL. */
async function siteOrigin() {
  if (cachedOrigin) return cachedOrigin;
  const { data, error } = await supabase.rpc('admin_site_origin');
  const fromServer = !error && typeof data === 'string' && /^https?:\/\//.test(data) ? data : null;
  const fromEnv = process.env.EXPO_PUBLIC_SITE_URL?.replace(/\/+$/, '') || null;
  cachedOrigin = fromServer ?? fromEnv;
  return cachedOrigin;
}

function qrPath(text: string) {
  // High error correction so the logo in the middle doesn't stop the code from scanning.
  const { modules } = createQr(text, { errorCorrectionLevel: 'H' });
  let d = '';
  for (let row = 0; row < modules.size; row += 1) {
    for (let col = 0; col < modules.size; col += 1) {
      if (modules.get(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
  }
  return { d, size: modules.size };
}

export default function SpecialDayQr({ open, name, code, dates, fontsLoaded, onClose }: {
  open: boolean;
  name: string;
  code: string;
  dates: string;
  fontsLoaded: boolean;
  onClose: () => void;
}) {
  const { palette } = useAppTheme();
  const [origin, setOrigin] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);
  const [message, setMessage] = useState('');
  const svgRef = useRef<SvgHandle | null>(null);
  useEffect(() => {
    if (!open) return;
    setMessage('');
    let live = true;
    void siteOrigin().then(value => { if (live) setOrigin(value); });
    return () => { live = false; };
  }, [open]);
  const url = origin ? `${origin}/checkin/special/${code.toLowerCase()}` : null;
  const qr = useMemo(() => url ? qrPath(url) : null, [url]);
  const fileName = `${code.toLowerCase()}-registration-qr.png`;
  const body = fontsLoaded ? { fontFamily: 'InstrumentMedium' } : null;
  const heading = fontsLoaded ? { fontFamily: 'LexendBold' } : { fontWeight: '800' as const };

  const pngBase64 = () => new Promise<string>((resolve, reject) => {
    if (!svgRef.current) { reject(new Error('The QR code is not ready yet.')); return; }
    svgRef.current.toDataURL(base64 => resolve(base64), { width: 900, height: 1080 });
  });

  const share = async () => {
    setBusy('share'); setMessage('');
    try {
      const file = new File(Paths.cache, fileName);
      if (file.exists) file.delete();
      file.create();
      file.write(await pngBase64(), { encoding: 'base64' });
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
      await Sharing.shareAsync(file.uri, { mimeType: 'image/png', dialogTitle: `${name} QR code`, UTI: 'public.png' });
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Could not share the QR code.');
    } finally { setBusy(null); }
  };

  const save = async () => {
    setBusy('save'); setMessage('');
    try {
      const base64 = await pngBase64();
      if (Platform.OS === 'android') {
        // Lets the admin pick a folder such as Downloads or Pictures and saves the image there.
        const folder = await Directory.pickDirectoryAsync();
        const target = folder.createFile(fileName, 'image/png');
        target.write(base64, { encoding: 'base64' });
        setMessage('Saved to the folder you chose.');
      } else {
        // On iPhone the share sheet's "Save Image" puts it in Photos.
        const file = new File(Paths.cache, fileName);
        if (file.exists) file.delete();
        file.create();
        file.write(base64, { encoding: 'base64' });
        await Sharing.shareAsync(file.uri, { mimeType: 'image/png', dialogTitle: 'Save QR code', UTI: 'public.png' });
      }
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : '';
      if (!/cancel/i.test(text)) setMessage(text || 'Could not save the QR code.');
    } finally { setBusy(null); }
  };

  return <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
    <View style={styles.scrim}>
      <Pressable accessibilityLabel="Close QR code" style={StyleSheet.absoluteFill} onPress={onClose} />
      {open ? <PopIn style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" style={[styles.title, heading, { color: palette.text }]}>{name}</Text>
            <Text style={[styles.caption, body, { color: palette.textMuted }]}>Families scan this to register · Code {code.toUpperCase()}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close QR code" onPress={onClose} hitSlop={10}>
            <Icon name="close" size={20} color={palette.text} />
          </Pressable>
        </View>
        <View style={styles.qrFrame}>
          {origin === undefined ? <ActivityIndicator color={palette.primary} /> : !qr || !url ? (
            <Text style={[styles.caption, body, { color: palette.textMuted, textAlign: 'center' }]}>
              The website address isn't set up yet, so the QR can't be made. Ask for migration 0146 to be applied, or set EXPO_PUBLIC_SITE_URL.
            </Text>
          ) : (
            <Svg ref={ref => { svgRef.current = ref as unknown as SvgHandle | null; }} width={250} height={300} viewBox="0 0 250 300">
              <Rect x={0} y={0} width={250} height={300} fill="#FFFFFF" />
              <Path d={qr.d} fill="#15130F" transform={`translate(17 12) scale(${216 / qr.size})`} />
              <Rect x={125 - 31} y={120 - 25} width={62} height={50} rx={10} fill="#FFFFFF" />
              <SvgImage href={require('../../assets/qureocity-logo-black.png')} x={125 - 26} y={120 - 20} width={52} height={40}
                preserveAspectRatio="xMidYMid meet" />
              <SvgText x={125} y={255} fontSize={15} fontWeight="bold" fill="#15130F" textAnchor="middle">{name.length > 30 ? name.slice(0, 29) + '…' : name}</SvgText>
              <SvgText x={125} y={278} fontSize={11} fill="#57554E" textAnchor="middle">{dates.length > 44 ? dates.slice(0, 43) + '…' : dates}</SvgText>
            </Svg>
          )}
        </View>
        {url ? <Text selectable numberOfLines={2} style={[styles.caption, body, { color: palette.textMuted, textAlign: 'center' }]}>{url}</Text> : null}
        {message ? <Text accessibilityLiveRegion="polite" style={[styles.caption, body, { color: palette.text, textAlign: 'center' }]}>{message}</Text> : null}
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" disabled={!qr || !!busy} onPress={() => void save()}
            style={[styles.action, { borderColor: palette.outline }, (!qr || !!busy) && styles.disabled]}>
            {busy === 'save' ? <ActivityIndicator color={palette.text} /> : <Text style={[styles.actionText, body, { color: palette.text }]}>Download</Text>}
          </Pressable>
          <Pressable accessibilityRole="button" disabled={!qr || !!busy} onPress={() => void share()}
            style={[styles.action, { backgroundColor: palette.mode === 'dark' ? palette.accentYellow : palette.primary, borderColor: 'transparent' }, (!qr || !!busy) && styles.disabled]}>
            {busy === 'share' ? <ActivityIndicator color={palette.mode === 'dark' ? palette.onAccentYellow : palette.onPrimary} /> :
              <Text style={[styles.actionText, body, { color: palette.mode === 'dark' ? palette.onAccentYellow : palette.onPrimary }]}>Share</Text>}
          </Pressable>
        </View>
      </PopIn> : null}
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 },
  card: { width: '100%', maxWidth: 380, alignSelf: 'center', borderRadius: 24, borderWidth: 1, padding: 18, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  title: { fontSize: 18 },
  caption: { fontSize: 12, lineHeight: 17, marginTop: 3 },
  qrFrame: { alignSelf: 'center', minHeight: 300, width: 250, justifyContent: 'center', alignItems: 'center', borderRadius: 16, overflow: 'hidden' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  action: { flex: 1, minHeight: 46, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 14 },
  disabled: { opacity: 0.45 },
});

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View, type AlertButton } from 'react-native';
import { useFonts } from 'expo-font';
import { useAppTheme } from '../theme/ThemeContext';
import { usePlanFormTheme } from '../theme/planFormTheme';
import Icon from './Icon';
import StaggeredEntrance from './StaggeredEntrance';

type Request = { title: string; message?: string; buttons: AlertButton[] };
type ConfirmationContextValue = {
  request: Request | null;
  currentLayer: string | undefined;
  confirm: (title: string, message: string | undefined, buttons: AlertButton[]) => void;
  dismissConfirmation: () => boolean;
  registerLayer: (id: string) => () => void;
};
const ConfirmationContext = createContext<ConfirmationContextValue | null>(null);

export function useConfirmation() {
  const value = useContext(ConfirmationContext);
  if (!value) throw new Error('ConfirmationProvider is required.');
  return value;
}

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const latestRequest = useRef<Request | null>(null);
  const [layers, setLayers] = useState<string[]>([]);
  const confirm = useCallback((title: string, message: string | undefined, buttons: AlertButton[]) => {
    const next = { title, message, buttons };
    latestRequest.current = next;
    setRequest(next);
  }, []);
  const dismissConfirmation = useCallback(() => {
    if (!latestRequest.current) return false;
    latestRequest.current = null;
    setRequest(null);
    return true;
  }, []);
  const registerLayer = useCallback((id: string) => {
    setLayers(current => [...current, id]);
    return () => setLayers(current => current.filter(layer => layer !== id));
  }, []);
  useEffect(() => {
    if (!request) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', dismissConfirmation);
    return () => subscription.remove();
  }, [request, dismissConfirmation]);

  const currentLayer = layers[layers.length - 1];
  const value = useMemo(() => ({ request, currentLayer, confirm, dismissConfirmation, registerLayer }),
    [request, currentLayer, confirm, dismissConfirmation, registerLayer]);

  return <ConfirmationContext.Provider value={value}>
    <View style={styles.root}>
      {children}
      {request && currentLayer === undefined ? <ConfirmationPopup request={request} /> : null}
    </View>
  </ConfirmationContext.Provider>;
}

// Keep an overlay inside the native window that owns the confirmation.
export function ConfirmationLayer({ active }: { active: boolean }) {
  const id = useId();
  const { currentLayer, request, registerLayer } = useConfirmation();
  useEffect(() => {
    if (active) return registerLayer(id);
  }, [active, id, registerLayer]);
  return active && currentLayer === id && request ? <ConfirmationPopup request={request} /> : null;
}

function ConfirmationPopup({ request }: { request: Request }) {
  const { dismissConfirmation } = useConfirmation();
  const { palette } = useAppTheme();
  const form = usePlanFormTheme();
  const [fontsLoaded] = useFonts({
    LexendBold: require('../../assets/Lexend-Bold.ttf'),
    InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf'),
  });
  const cancel = () => {
    if (dismissConfirmation()) request.buttons.find(button => button.style === 'cancel')?.onPress?.();
  };

  return <View style={styles.overlay}>
    <Pressable accessible={false} onPress={cancel} style={styles.backdrop} />
    <View accessibilityViewIsModal style={styles.frame}>
      <StaggeredEntrance>
        <View style={[styles.panel, { backgroundColor: palette.mode === 'dark' ? palette.bg : palette.surface, borderColor: palette.outline }]}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={[styles.title, { color: palette.text }, fontsLoaded && styles.heading]}>{request.title}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close confirmation" onPress={cancel} style={styles.close}>
              <Icon name="close" size={21} color={palette.text} />
            </Pressable>
          </View>
          {request.message ? <ScrollView style={styles.description}>
            <Text style={[styles.message, { color: palette.textMuted }, fontsLoaded && styles.body]}>{request.message}</Text>
          </ScrollView> : null}
          <View style={styles.actions}>
            {request.buttons.map(button => {
              const secondary = button.style === 'cancel';
              const destructive = button.style === 'destructive';
              return <Pressable key={button.text} accessibilityRole="button"
                onPress={() => { if (dismissConfirmation()) button.onPress?.(); }}
                style={[secondary ? form.option : form.save, styles.action, !secondary && {
                  backgroundColor: destructive ? palette.crimsonBg : '#FFFFFF', borderWidth: 1, borderColor: palette.outline,
                }]}>
                <Text style={[form.saveText, fontsLoaded && styles.body, {
                  color: secondary ? palette.text : destructive ? palette.crimson : '#161616',
                }]}>{button.text}</Text>
              </Pressable>;
            })}
          </View>
        </View>
      </StaggeredEntrance>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // The transparent wrapper stacks above Android menus without casting a shadow from the scrim.
  overlay: { ...StyleSheet.absoluteFill, zIndex: 100, elevation: 11, shadowColor: 'transparent', justifyContent: 'center', padding: 22 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: '#0007' },
  frame: { width: '100%', maxWidth: 380, alignSelf: 'center' },
  panel: { borderWidth: 1, borderRadius: 24, padding: 18, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontSize: 18, fontWeight: '800' },
  heading: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  body: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  message: { fontSize: 14, lineHeight: 21 },
  description: { maxHeight: 220, flexGrow: 0 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginTop: 6 },
  action: { minHeight: 44, flexShrink: 1 },
});

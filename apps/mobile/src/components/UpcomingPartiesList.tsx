import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { StitchPalette } from '../theme/ThemeContext';
import type { ReminderParty } from '../lib/usePartyReminders';
import { AutoHeight, Collapsible, TurningChevron } from './Motion';
import Icon from './Icon';

const DAY = 86_400_000;
const istDay = (time: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(time));
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const areaLabel = (area: string) => (area === 'entire_play_area' ? 'Entire play area' : 'Party room');
function dayName(iso: string) {
  const day = istDay(Date.parse(iso));
  if (day === istDay(Date.now())) return 'Today';
  if (day === istDay(Date.now() + DAY)) return 'Tomorrow';
  return new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
}

/**
 * Parties for the floor: `today` shows only today's confirmed parties (Overview),
 * `week` shows the next 7 days including cancellations (staff home).
 * Rows sit on the background with hairline dividers; tap one to see the notes.
 */
export default function UpcomingPartiesList({ parties, palette, mode, title, fontsLoaded = false, onOpenAll }: {
  parties: ReminderParty[];
  palette: StitchPalette;
  mode: 'today' | 'week';
  title?: string;
  fontsLoaded?: boolean;
  onOpenAll?: () => void;
}) {
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [openId, setOpenId] = useState<string | null>(null);
  const now = Date.now();
  const rows = useMemo(() => parties.filter(party => {
    const start = Date.parse(party.starts_at);
    const end = Date.parse(party.ends_at);
    if (mode === 'today') return party.status === 'confirmed' && istDay(start) === istDay(now) && end > now - 30 * 60_000;
    return end > now && start < now + 7 * DAY;
  }), [mode, now, parties]);

  const heading = fontsLoaded && styles.lexend;
  const body = fontsLoaded && styles.instrument;

  return (
    <AutoHeight>
      {rows.length === 0 ? null : <View style={styles.section}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[styles.title, heading]}>{title ?? (mode === 'today' ? 'Parties Today' : 'Upcoming Parties')}</Text>
          {onOpenAll ? <Pressable accessibilityRole="button" onPress={onOpenAll} hitSlop={8}>
            <Text style={[styles.link, body]}>View all</Text>
          </Pressable> : <Text style={[styles.count, body]}>{rows.length} {rows.length === 1 ? 'party' : 'parties'}</Text>}
        </View>
        {rows.map((party, index) => {
          const cancelled = party.status === 'cancelled';
          const open = openId === party.id;
          const start = Date.parse(party.starts_at);
          const live = !cancelled && start <= now && Date.parse(party.ends_at) > now;
          const minutesAway = Math.round((start - now) / 60_000);
          const tag = cancelled ? 'Cancelled' : live ? 'On now' : mode === 'today' && minutesAway <= 120 && minutesAway > 0
            ? (minutesAway < 60 ? `In ${minutesAway} min` : `In ${Math.floor(minutesAway / 60)} hr ${minutesAway % 60 ? `${minutesAway % 60} min` : ''}`.trim()) : null;
          const tagTone = cancelled ? { bg: palette.crimsonBg, fg: palette.crimson } : live ? { bg: palette.emeraldBg, fg: palette.emerald } : { bg: palette.amberBg, fg: palette.mode === 'dark' ? '#FCD34D' : '#92400E' };
          const hasMore = Boolean(party.special_notes?.trim() || party.request_message?.trim());
          return (
            <View key={party.id} style={index > 0 && styles.divider}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={!hasMore && !party.phone}
                onPress={() => setOpenId(current => (current === party.id ? null : party.id))}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                <View style={[styles.dot, { backgroundColor: cancelled ? palette.crimson : palette.accentYellow }]} />
                <View style={styles.copy}>
                  <Text numberOfLines={1} style={[styles.name, heading, cancelled && styles.struck]}>{party.child_name}’s party</Text>
                  <Text numberOfLines={1} style={[styles.meta, body]}>
                    {mode === 'week' ? `${dayName(party.starts_at)} · ` : ''}{clock(party.starts_at)} – {clock(party.ends_at)} · {areaLabel(party.area_type)} · {party.kids_count} kids
                  </Text>
                </View>
                {tag ? <View style={[styles.tag, { backgroundColor: tagTone.bg }]}><Text style={[styles.tagText, body, { color: tagTone.fg }]}>{tag}</Text></View> : null}
                {hasMore || party.phone ? <TurningChevron open={open} closedDeg={90} openDeg={-90}>
                  <Icon name="chevronRight" size={12} color={palette.textMuted} />
                </TurningChevron> : null}
              </Pressable>
              <Collapsible open={open}>
                <View style={styles.more}>
                  <Text style={[styles.meta, body]}>{party.plan_name} · {party.adults_count} adults · Parent {party.parent_name}</Text>
                  {party.special_notes?.trim() ? <Text style={[styles.note, body]}>Note: {party.special_notes.trim()}</Text> : null}
                  {party.request_message?.trim() ? <Text style={[styles.meta, body]}>Request: {party.request_message.trim()}</Text> : null}
                </View>
              </Collapsible>
            </View>
          );
        })}
      </View>}
    </AutoHeight>
  );
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  section: { marginTop: 20 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  title: { color: palette.text, fontSize: 18, fontWeight: '800' },
  count: { color: palette.textMuted, fontSize: 13 },
  link: { color: palette.mode === 'dark' ? palette.accentYellow : palette.primary, fontSize: 13, fontWeight: '700' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  copy: { flex: 1, minWidth: 0 },
  name: { color: palette.text, fontSize: 15, fontWeight: '700' },
  struck: { textDecorationLine: 'line-through', color: palette.textMuted },
  meta: { color: palette.textMuted, fontSize: 12, lineHeight: 17 },
  note: { color: palette.text, fontSize: 13, lineHeight: 18 },
  tag: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  tagText: { fontSize: 11, fontWeight: '800' },
  more: { paddingLeft: 20, paddingBottom: 10, gap: 4 },
  pressed: { opacity: 0.75 },
});

import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { formatRevenue, shiftRevenueDay } from '../lib/revenue';
import { useAppTheme } from '../theme/ThemeContext';

type Decision = 'day_pass' | 'membership' | 'both';
type Finding = {
  kind: 'staff' | 'visits' | 'revenue' | 'pending_membership' | 'missing_price';
  subject_id: string;
  subject_name: string;
  details: {
    punches?: { in: string; out: string | null }[];
    visits?: { in: string; out: string | null; status: string }[];
    visit_ids?: string[];
    registration_ids?: string[];
    day_pass?: number | null;
    membership?: number | null;
    decision?: Decision | null;
    price_items?: number;
  };
};

const decisions: { value: Decision; label: string }[] = [
  { value: 'day_pass', label: 'Day pass only' },
  { value: 'membership', label: 'Membership only' },
  { value: 'both', label: 'Both' },
];

const time = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit',
});

export default function AdminDailyChecks({ today, refresh, onReviewed }: {
  today: string;
  refresh: number;
  onReviewed: () => void;
}) {
  const { palette } = useAppTheme();
  const [day, setDay] = useState(today);
  const [rows, setRows] = useState<Finding[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [previousCount, setPreviousCount] = useState(0);

  useEffect(() => {
    let active = true;
    setRows(null);
    setError('');
    void supabase.rpc('admin_daily_checks', { p_day: day }).then(result => {
      if (!active) return;
      if (result.error) setError(result.error.message);
      else setRows(result.data as Finding[]);
    });
    return () => { active = false; };
  }, [day, refresh, reload]);

  useEffect(() => {
    let active = true;
    const yesterday = shiftRevenueDay(today, -1);
    void supabase.rpc('admin_daily_checks', { p_day: yesterday }).then(result => {
      if (active && !result.error) setPreviousCount((result.data as Finding[]).filter(row => !row.details.decision).length);
    });
    return () => { active = false; };
  }, [today, refresh, reload]);

  useEffect(() => {
    const timer = setInterval(() => setReload(value => value + 1), 60000);
    return () => clearInterval(timer);
  }, []);

  async function review(row: Finding, decision: Decision) {
    setBusy(true);
    setError('');
    try {
      const { error: reviewError } = await supabase.rpc('admin_review_daily_revenue', {
        p_day: day, p_child_id: row.subject_id, p_decision: decision,
        p_visit_ids: row.details.visit_ids, p_registration_ids: row.details.registration_ids,
      });
      if (reviewError) throw reviewError;
      setReload(value => value + 1);
      onReviewed();
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Could not save the decision.');
    } finally {
      setBusy(false);
    }
  }

  const ink = { color: palette.text };
  const action = { color: palette.primary, fontWeight: '700' as const };
  const openCount = rows?.filter(row => !row.details.decision).length;
  return (
    <View style={{ backgroundColor: palette.surface, borderColor: palette.outline, borderWidth: 1, borderRadius: 18, padding: 14, gap: 10 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}>
        <Text style={{ ...ink, fontSize: 16, fontWeight: '800' }}>Daily Checks{openCount ? ` · ${openCount}` : ''}</Text>
      </Pressable>
      {previousCount > 0 && day === today ? <Pressable accessibilityRole="button" onPress={() => {
        setDay(shiftRevenueDay(today, -1));
        setExpanded(true);
      }}><Text style={action}>{previousCount} finding{previousCount === 1 ? '' : 's'} from yesterday</Text></Pressable> : null}
      {expanded ? <>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => setDay(value => shiftRevenueDay(value, -1))}><Text style={action}>Previous</Text></Pressable>
          <Text style={ink}>{day}</Text>
          <Pressable accessibilityRole="button" disabled={busy || day >= today} onPress={() => setDay(value => shiftRevenueDay(value, 1))}><Text style={day >= today ? ink : action}>Next</Text></Pressable>
        </View>
        {error ? <Text accessibilityRole="alert" style={ink}>{error}</Text> : null}
        {!rows && !error ? <Text style={ink}>Checking records…</Text> : null}
        {rows?.length === 0 ? <Text style={ink}>No findings for this day.</Text> : null}
        {rows?.map(row => (
          <View key={row.kind + row.subject_id} style={{ borderTopWidth: 1, borderTopColor: palette.outline, paddingTop: 10, gap: 5 }}>
            <Text style={{ ...ink, fontWeight: '700' }}>{row.subject_name} · {row.kind === 'staff' ? 'Review punches' : row.kind === 'visits' ? 'Review check-ins' : row.kind === 'missing_price' ? 'Missing revenue price' : 'Day pass and membership'}</Text>
            {row.details.punches?.map((punch, index) => <Text key={index} style={ink}>{time.format(new Date(punch.in))} → {punch.out ? time.format(new Date(punch.out)) : 'No punch-out'}</Text>)}
            {row.details.visits?.map((visit, index) => <Text key={index} style={ink}>{time.format(new Date(visit.in))} → {visit.out ? time.format(new Date(visit.out)) : visit.status}</Text>)}
            {row.kind === 'missing_price' ? <Text style={ink}>{row.details.price_items} billable record(s) need a price in Estimated Revenue.</Text> : null}
            {row.kind === 'pending_membership' ? <Text style={ink}>Membership awaiting approval. Revenue selection is available once confirmed.</Text> : null}
            {row.kind === 'revenue' ? <>
              <Text style={ink}>Day pass {row.details.day_pass == null ? 'price missing' : formatRevenue(row.details.day_pass)} · Membership {row.details.membership == null ? 'price missing' : formatRevenue(row.details.membership)}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                {decisions.map(option => <Pressable key={option.value} accessibilityRole="button" accessibilityState={{ selected: row.details.decision === option.value }} disabled={busy} onPress={() => void review(row, option.value)}><Text style={action}>{option.label}{row.details.decision === option.value ? ' ✓' : ''}</Text></Pressable>)}
              </View>
            </> : null}
          </View>
        ))}
      </> : null}
    </View>
  );
}

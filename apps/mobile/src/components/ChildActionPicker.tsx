import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import type { StitchPalette } from '../theme/ThemeContext';
import { supabase } from '../lib/supabase';
import { dayPassDuration, type DayPassOptions } from '../lib/dayPass';
import { formatRevenue } from '../lib/revenue';
import { toggleVisit, visitMode, type ChildChoice, type MembershipOption } from '../lib/childVisit';
import Icon from './Icon';

type Option = {id: string; name: string; detail: string; plan?: MembershipOption};
type Props = {
  value: ChildChoice;
  onChange: (value: ChildChoice) => void;
  palette: StitchPalette;
  disabled: boolean;
  staff: boolean;
  member?: boolean;
  onSite?: boolean;
  customerId?: string;
  childId?: string;
};

async function loadOptions(kind: 'membership' | 'day-pass', customerId?: string, childId?: string): Promise<Option[]> {
  if (kind === 'membership') {
    const {data, error} = await supabase.from('membership_plans').select('id,name,price')
      .eq('active', true).eq('plan_type', 'recurring').order('name');
    if (error) throw error;
    return (data ?? []).map(plan => ({
      id: plan.id, name: plan.name, detail: plan.price == null ? '' : formatRevenue(Number(plan.price)),
      plan: {...plan, plan_type: 'recurring' as const, event_date: null},
    }));
  }
  let passes: DayPassOptions['plans'];
  if (customerId && childId) {
    const {data, error} = await supabase.rpc('checkin_day_pass_options', {p_customer_id: customerId, p_child_ids: [childId]});
    if (error || !data) throw error;
    if (data.covered_child_ids.includes(childId)) return [{id: '', name: 'Already covered', detail: 'No day pass needed'}];
    passes = data.plans;
  } else {
    const {data, error} = await supabase.from('day_pass_plans').select('id,name,price,duration_mins')
      .eq('active', true).is('archived_at', null).order('duration_mins', {nullsFirst:false}).order('name');
    if (error) throw error;
    passes = data ?? [];
  }
  return passes.map(pass => ({
    id: pass.id, name: pass.name,
    detail: [dayPassDuration(pass.duration_mins), formatRevenue(Number(pass.price))].join(' · '),
  }));
}

export default function ChildActionPicker({value, onChange, palette, disabled, staff, member=false, onSite=false, customerId, childId}: Props) {
  const mode = visitMode(value, member, staff);
  const deferredPass = mode === 'day-pass' && staff && !childId;
  const kind = value.membership ? 'membership' : mode === 'day-pass' && !deferredPass ? 'day-pass' : null;
  const [attempt, retry] = useState(0);
  const [editing, setEditing] = useState(false);
  const [options, setOptions] = useState<{key:string; items:Option[] | null}>();
  const key = [kind, customerId, childId, attempt].join('|');
  useEffect(() => {
    if (!kind) return;
    let active = true;
    setOptions(undefined);
    loadOptions(kind, customerId, childId).then(items => {
      if (active) setOptions({key, items});
    }).catch(() => { if (active) setOptions({key, items:null}); });
    return () => { active = false; };
  }, [kind, customerId, childId, key]);

  const selectedId = kind === 'membership' ? value.plan?.id : value.passId;
  const selectedOption = options?.key === key && selectedId
    ? options.items?.find(item => item.id === selectedId) : undefined;
  const hint = {color:palette.textMuted, fontSize:13, lineHeight:18};
  const blocked = staff && !member && value.membership;
  const toggle = (field: 'checkIn' | 'membership', label: string, locked = false) => (
    <View style={styles.row}>
      <Text style={[styles.title, {color:locked ? palette.textMuted : palette.text}]}>{label}</Text>
      <Switch accessibilityLabel={label} disabled={disabled || locked} value={value[field]}
        trackColor={{false:palette.outline, true:palette.primary}}
        onValueChange={() => { setEditing(false); onChange(toggleVisit(value, field, member, staff)); }} />
    </View>
  );
  return <View style={styles.root}>
    {toggle('checkIn', onSite ? 'Already on site' : 'Check in now', onSite || blocked)}
    {toggle('membership', staff ? 'Request membership' : member ? 'Renew membership' : 'Membership')}
    {blocked ? <Text style={hint}>Check in after an admin approves the membership. No day pass will be charged.</Text>
      : deferredPass ? <Text style={hint}>Save the child first, then choose a day pass.</Text>
      : mode === 'membership' ? <Text style={hint}>This check-in uses a membership visit. Choose the visit length after saving.</Text> : null}
    {selectedOption && !editing ? <Pressable accessibilityRole="button" accessibilityState={{expanded:false}}
      disabled={disabled} onPress={() => setEditing(true)} style={[styles.row,styles.list,{borderColor:palette.outline}]}>
      <View style={{flex:1}}>
        <Text style={[styles.title,{flex:undefined,color:palette.text}]}>{selectedOption.name}</Text>
        {!!selectedOption.detail && <Text style={hint}>{selectedOption.detail}</Text>}
      </View>
      <Text style={{color:palette.primary}}>Change</Text>
    </Pressable> : kind && <View style={[styles.list, {borderColor:palette.outline}]}>
      <Text style={hint}>{kind === 'membership' ? 'Choose a membership' : 'Choose a day pass'}</Text>
      {options?.key !== key ? <ActivityIndicator color={palette.primary}/> :
        !options.items ? <Pressable disabled={disabled} onPress={() => retry(n => n+1)} accessibilityRole="button">
          <Text style={{color:palette.primary}}>Couldn’t load options. Tap to retry.</Text>
        </Pressable> : options.items.length === 0 ? <Text style={hint}>No active options available.</Text> :
        options.items.map(option => {
          const selected = option.id === selectedId;
          return <Pressable key={option.id} accessibilityRole="radio" accessibilityState={{checked:selected}}
            disabled={disabled || !option.id}
            onPress={() => {
              setEditing(false);
              onChange(option.plan ? {...value, plan:option.plan} : {...value, passId:option.id});
            }}
            style={[styles.row, {borderTopWidth:StyleSheet.hairlineWidth,borderColor:palette.outline}]}>
            <View style={{flex:1, paddingVertical:7}}>
              <Text style={{color:palette.text, fontSize:15, fontWeight:selected ? '700' : '500'}}>{option.name}</Text>
              {!!option.detail && <Text style={hint}>{option.detail}</Text>}
            </View>
            {selected && <Icon name="check" size={18} color={palette.primary}/>}
          </Pressable>;
        })}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  root:{marginTop:10},
  row:{minHeight:44, flexDirection:'row', alignItems:'center', gap:8},
  title:{flex:1, fontSize:15, fontWeight:'600'},
  list:{marginTop:10, paddingHorizontal:12, paddingVertical:8, borderWidth:StyleSheet.hairlineWidth, borderRadius:14, gap:5},
});

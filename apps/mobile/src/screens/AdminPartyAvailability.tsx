import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { usePlanFormTheme } from '../theme/planFormTheme';
import { useFonts } from 'expo-font';

type Settings = { party_booking_open_time: string; party_booking_close_time: string; party_booking_gap_minutes: number };
const initial: Settings = { party_booking_open_time:'10:00', party_booking_close_time:'20:00', party_booking_gap_minutes:60 };
export default function AdminPartyAvailability() {
  const form = usePlanFormTheme();
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf') });
  const [settings,setSettings]=useState(initial); const [loading,setLoading]=useState(true); const [saving,setSaving]=useState(false); const [notice,setNotice]=useState('');
  useEffect(()=>{ let alive=true; void supabase.from('app_settings').select('party_booking_open_time,party_booking_close_time,party_booking_gap_minutes').eq('id',true).maybeSingle().then(({data,error})=>{if(!alive)return;if(error)setNotice(error.message);if(data)setSettings({party_booking_open_time:String(data.party_booking_open_time).slice(0,5),party_booking_close_time:String(data.party_booking_close_time).slice(0,5),party_booking_gap_minutes:Number(data.party_booking_gap_minutes)});setLoading(false);});return()=>{alive=false;};},[]);
  const save=async()=>{setNotice('');const validTime=(value:string)=>{if(!/^\d{2}:\d{2}$/.test(value))return false;const [hours,minutes]=value.split(':').map(Number);return hours<24&&minutes<60;};if(!validTime(settings.party_booking_open_time)||!validTime(settings.party_booking_close_time)||settings.party_booking_open_time>=settings.party_booking_close_time){setNotice('Enter valid 24-hour times, with closing after opening.');return;}setSaving(true);const {error}=await supabase.from('app_settings').update(settings).eq('id',true);setSaving(false);setNotice(error?error.message:'Party booking hours saved.');};
  return <View style={form.card}><Text style={[form.title, fontsLoaded && { fontFamily: 'LexendBold', fontWeight: 'normal' }]}>Party booking availability</Text><Text style={form.optionText}>Venue hours and reset gap between bookings · IST</Text><View style={styles.row}><View style={styles.field}><Text style={form.label}>Opens · HH:MM</Text><TextInput value={settings.party_booking_open_time} editable={!loading} onChangeText={party_booking_open_time=>setSettings(v=>({...v,party_booking_open_time}))} placeholder="10:00" keyboardType="numbers-and-punctuation" style={form.input}/></View><View style={styles.field}><Text style={form.label}>Closes · HH:MM</Text><TextInput value={settings.party_booking_close_time} editable={!loading} onChangeText={party_booking_close_time=>setSettings(v=>({...v,party_booking_close_time}))} placeholder="20:00" keyboardType="numbers-and-punctuation" style={form.input}/></View></View><Text style={form.label}>Gap after each booking</Text><View style={styles.row}>{([60,90,120] as const).map(value=><Pressable key={value} onPress={()=>setSettings(v=>({...v,party_booking_gap_minutes:value}))} style={[form.option, styles.field,settings.party_booking_gap_minutes===value&&form.selected]}><Text style={[form.optionText,settings.party_booking_gap_minutes===value&&form.selectedText]}>{value===60?'1 hr':value===90?'1.5 hr':'2 hr'}</Text></Pressable>)}</View><Text style={form.optionText}>{loading?'Loading settings…':notice}</Text><Pressable disabled={loading||saving} onPress={()=>void save()} style={[form.save,(loading||saving)&&{opacity:.55}]}>{saving?<ActivityIndicator color={form.saveText.color}/>:<Text style={form.saveText}>Save availability</Text>}</Pressable></View>;
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  field: { flex: 1 },
});

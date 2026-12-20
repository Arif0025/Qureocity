// Shipped in the JS bundle. Keep these fields compatible with the 1.0.6 renderer.
type Palette = {
  background: string; text: string; button: string; buttonText: string;
  normal: string; warning: string; overdue: string;
};
export type WidgetConfig = {
  theme: 'light' | 'dark' | 'system';
  backgroundOpacity: number;
  light: Palette;
  dark: Palette;
  sizes: Record<'brand' | 'refresh' | 'total' | 'heading' | 'name' | 'timer' | 'action', number>;
  labels: Record<'brand' | 'refresh' | 'total' | 'kids' | 'staff' | 'attention' | 'punchIn' | 'punchOut', string>;
  show: Record<'brand' | 'refresh' | 'total' | 'kids' | 'staff' | 'timers' | 'action', boolean>;
  actionPosition: 'top' | 'bottom';
  staffFirst: boolean;
  kidOrder: 'urgency' | 'name' | 'source';
  staffOrder: 'name' | 'reverse' | 'source';
  warningMinutes: number;
  backgroundMinutes: number | null;
  refreshOnResume: boolean;
};

const common: WidgetConfig = {
  theme: 'dark',
  backgroundOpacity: 0.85,
  light: {
    background: '#FFFFFF', text: '#191921', button: '#FFDA56', buttonText: '#191921',
    normal: '#067950', warning: '#A55500', overdue: '#C62832',
  },
  dark: {
    background: '#26232D', text: '#FAFAFA', button: '#FFDA56', buttonText: '#191921',
    normal: '#62DF7D', warning: '#FDE68A', overdue: '#FECACA',
  },
  sizes: {brand: 16, refresh: 12, total: 20, heading: 13, name: 14, timer: 14, action: 14},
  labels: {
    brand: 'QureoCity', refresh: '↻', total: 'check-ins today', kids: 'Kids On Site',
    staff: 'Staff On Site', attention: 'Needs attention', punchIn: 'Punch In', punchOut: 'Punch Out',
  },
  show: {brand: true, refresh: true, total: true, kids: true, staff: true, timers: true, action: true},
  actionPosition: 'bottom', staffFirst: false, kidOrder: 'name', staffOrder: 'name',
  warningMinutes: 15, backgroundMinutes: 15, refreshOnResume: true,
};

// Override individual settings here, e.g. sizes: {...common.sizes, name: 16}.
export const widgetConfig: Record<'admin' | 'staff', WidgetConfig> = {
  admin: {...common, kidOrder: 'urgency'},
  staff: {...common, kidOrder: 'urgency', show: {...common.show, staff: false}},
};

export function refreshInterval(config: WidgetConfig) {
  const value = config.backgroundMinutes;
  return value === null ? null : Number.isFinite(value) ? Math.min(60, Math.max(15, Math.round(value))) : 15;
}

import type { ViewStyle } from 'react-native';

const planCardTones: ViewStyle[] = [
  { backgroundColor: '#F1EBF5', borderColor: '#DCCFE5', borderLeftColor: '#8E6AA2' },
  { backgroundColor: '#EEF4E9', borderColor: '#D0DFC5', borderLeftColor: '#789663' },
  { backgroundColor: '#F9ECE8', borderColor: '#EAD0C8', borderLeftColor: '#C66E62' },
  { backgroundColor: '#F8F1E4', borderColor: '#E8DABD', borderLeftColor: '#B28C4D' },
];

export function planCardTone(index: number): ViewStyle {
  return planCardTones[index % planCardTones.length];
}

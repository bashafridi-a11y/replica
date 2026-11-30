import type { ReactNode } from 'react';
import { Pressable, Text, View, type ViewStyle } from 'react-native';
import { C, R } from '../theme';

export function Btn({ label, onPress, primary, disabled, testID, style }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; testID?: string; style?: ViewStyle }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        { paddingVertical: 10, paddingHorizontal: 16, borderRadius: R.md, backgroundColor: primary ? C.accent : C.panel3, opacity: disabled ? 0.4 : pressed ? 0.75 : 1, alignItems: 'center' },
        style,
      ]}
    >
      <Text style={{ color: '#fff', fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, on, onPress, testID }: { label: string; on?: boolean; onPress: () => void; testID?: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!on }}
      onPress={onPress}
      style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: on ? C.accent : C.panel3, marginRight: 8, marginBottom: 8 }}
    >
      <Text style={{ color: '#fff', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

/** A tool on the bottom bar: a glyph over a short label. */
export function Tool({ glyph, label, onPress, testID, disabled }: { glyph: string; label: string; onPress: () => void; testID?: string; disabled?: boolean }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={{ width: 68, alignItems: 'center', paddingVertical: 8, opacity: disabled ? 0.35 : 1 }}>
      <Text style={{ color: C.text, fontSize: 20 }}>{glyph}</Text>
      <Text style={{ color: C.dim, fontSize: 11, marginTop: 2 }}>{label}</Text>
    </Pressable>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <View testID="sheet" style={{ backgroundColor: C.panel2, borderTopLeftRadius: R.lg, borderTopRightRadius: R.lg, padding: 16, borderTopWidth: 1, borderColor: C.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
        <Text style={{ color: C.text, fontSize: 16, fontWeight: '700', flex: 1 }}>{title}</Text>
        <Pressable testID="sheet-done" accessibilityRole="button" accessibilityLabel="Done" onPress={onClose} hitSlop={12}>
          <Text style={{ color: C.accent, fontWeight: '700', fontSize: 15 }}>Done</Text>
        </Pressable>
      </View>
      {children}
    </View>
  );
}

export const Row = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>{children}</View>;
export const Label = ({ children }: { children: ReactNode }) => <Text style={{ color: C.dim, fontSize: 12, marginBottom: 6, marginTop: 4 }}>{children}</Text>;

import { StyleSheet, View } from 'react-native';

export function ThemeColorDot({ color }: { color: string }) {
  return (
    <View style={[styles.ring, { backgroundColor: `${color}24` }]}>
      <View style={[styles.core, { backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  ring: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  core: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
});

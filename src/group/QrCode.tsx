import { useMemo } from 'react';
import { PixelRatio, View } from 'react-native';
import qrcode from 'qrcode-generator';
import { themed } from '../theme';

/** Scanners need this many empty cells around the code. */
const quietZone = 4;

export function QrCode({ value, label, size = 220 }: { value: string; label: string; size?: number }) {
  const styles = useStyles();
  const { rows, count } = useMemo(() => darkRuns(value), [value]);
  // Whole pixels of the screen, because hairline gaps between cells stop scanners.
  const cell = Math.floor(PixelRatio.getPixelSizeForLayoutSize(size) / (count + quietZone * 2)) / PixelRatio.get();

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={[styles.code, { padding: cell * quietZone }]}>
      <View style={{ width: cell * count, height: cell * count }}>
        {rows.flatMap((runs, row) => runs.map(({ from, length }) => (
          <View
            key={`${row}-${from}`}
            style={[styles.dark, { top: row * cell, left: from * cell, width: length * cell, height: cell }]}
          />
        )))}
      </View>
    </View>
  );
}

/** Neighbouring dark cells become one view, which keeps the code light to draw. */
function darkRuns(value: string) {
  const code = qrcode(0, 'M');
  code.addData(value);
  code.make();
  const count = code.getModuleCount();
  const rows = Array.from({ length: count }, (_, row) => {
    const runs: { from: number; length: number }[] = [];
    for (let column = 0; column < count; column += 1) {
      if (!code.isDark(row, column)) continue;
      const last = runs.at(-1);
      if (last && last.from + last.length === column) last.length += 1;
      else runs.push({ from: column, length: 1 });
    }
    return runs;
  });
  return { rows, count };
}

const useStyles = themed((color) => ({
  code: { alignSelf: 'center', backgroundColor: color.white, borderRadius: 12 },
  dark: { position: 'absolute', backgroundColor: '#000000' },
}));

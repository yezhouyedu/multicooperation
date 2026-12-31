type Column = 'own' | 'mentioned' | 'other';
type Direction = 'opportunity' | 'risk';
type Cell = { selected: number[]; zeroSelected: boolean };
export type Normal48 = Record<Column, Record<Direction, Cell>>;
const columns: Column[] = ['own', 'mentioned', 'other'];
export function count48(cell: Cell) {
  return cell.zeroSelected ? 0 : cell.selected.length || null;
}
export function total48(state: Normal48, direction: Direction) {
  let sum = 0;
  for (const column of columns) {
    const count = count48(state[column][direction]);
    if (count === null) return null;
    sum += count;
  }
  return sum;
}
export function toggle48(state: Normal48, column: Column, direction: Direction,
  number: number, unlocked: boolean, at: string) {
  if (!Number.isInteger(number) || number < 0 || number > 6) throw new RangeError('material');
  if (column !== 'own' && !unlocked) return { state, moves: [] };
  const next: Normal48 = JSON.parse(JSON.stringify(state));
  const cell = next[column][direction];
  const moves: { from: Column; to: Column; direction: Direction; number: number; at: string }[] = [];
  if (number === 0) {
    cell.selected = [];
    cell.zeroSelected = !cell.zeroSelected;
  } else if (cell.selected.includes(number)) {
    cell.selected = cell.selected.filter(n => n !== number);
  } else {
    for (const from of columns) {
      if (from === column || (number !== 1 && (column === 'own' || from === 'own'))) continue;
      const prior = next[from][direction];
      if (!prior.selected.includes(number)) continue;
      prior.selected = prior.selected.filter(n => n !== number);
      moves.push({ from, to: column, direction, number, at });
    }
    cell.zeroSelected = false;
    cell.selected.push(number);
    cell.selected.sort((a, b) => a - b);
  }
  return { state: next, moves };
}

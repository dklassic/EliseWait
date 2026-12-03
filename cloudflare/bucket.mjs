// Bound timetable reads to one small file per stop, including non-hex municipal IDs.
export function bucket(id) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (hash % 256).toString(16).padStart(2, "0");
}

export function hasId(text: string, id: string): boolean {
  let from = 0;
  for (;;) {
    const i = text.indexOf(id, from);
    if (i < 0) return false;
    const word = /[\p{L}\p{N}_-]/u;
    const before = i === 0 ? "" : text[i - 1];
    const after = text[i + id.length] ?? "";
    if ((!before || !word.test(before)) && (!after || !word.test(after)))
      return true;
    from = i + 1;
  }
}

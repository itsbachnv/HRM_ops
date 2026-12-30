// Mã vạch Code 128 (bộ B, đoạn số dài dùng bộ C). Trả độ rộng các vạch xen kẽ đen – trắng; null khi có ký tự ngoài ASCII in được.
const P = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
  '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
  '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ')
const B = 104, C = 105, TO_B = 100, TO_C = 99, STOP = 106

export function code128Values(text: string): number[] | null {
  if (!text || !/^[\x20-\x7e]+$/.test(text)) return null
  const out: number[] = []
  let set = 0
  for (let i = 0; i < text.length;) {
    const digits = /^\d+/.exec(text.slice(i))?.[0].length ?? 0
    const long = digits >= 6 || (digits >= 4 && (i === 0 || i + digits === text.length)) || (digits === text.length && digits % 2 === 0)
    if (set === C ? digits >= 2 : long && digits % 2 === 0) {
      if (set !== C) { out.push(set ? TO_C : C); set = C }
      out.push(Number(text.slice(i, i + 2))); i += 2
    } else {
      if (set !== B) { out.push(set ? TO_B : B); set = B }
      out.push(text.charCodeAt(i) - 32); i++
    }
  }
  out.push(out.reduce((a, v, i) => a + v * (i || 1), 0) % 103, STOP)
  return out
}

export function code128(text: string): number[] | null {
  return code128Values(text)?.flatMap((v) => [...P[v]].map(Number)) ?? null
}

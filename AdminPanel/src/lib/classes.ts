// Sınıf adından seviye ve şube düzeni. Veritabanında aynı şube farklı yazılabiliyor ("12/A", "12-a",
// "Hazırlık Sınıfı / B Şubesi", yalnızca "Hazırlık"); gruplama tek biçime çevrilmiş şube adıyla yapılır ("12/A", "Hazırlık/B").
// Öğrenciler, Canlı durum ve Günlük rapor aynı sırayı kullanır: sayı olmayan seviyeler (Hazırlık) önce, sonra 9, 10, 11, 12.

const SEPARATORS = /[\s\-/.]+/g;
// "Sınıfı", "Şubesi" gibi açıklama sözcükleri şube harfinden ayıklanır.
const FILLER_WORDS = /s[ıiİ]n[ıiİ]f[ıiİ]?|şubes[ıiİ]?/giu;

/** Seviye: baştaki sayı ("9/A" → "9") ya da ilk sözcük, büyük-küçük harf düzeltilmiş ("HAZIRLIK" → "Hazırlık"). */
export function gradeOf(className: string): string {
  const name = className.trim();
  const number = name.match(/^\d+/)?.[0];
  if (number) return number;
  const word = name.split(SEPARATORS)[0];
  return word.charAt(0).toLocaleUpperCase("tr") + word.slice(1).toLocaleLowerCase("tr");
}

/** Tek biçime çevrilmiş şube adı: "12-a" → "12/A", "Hazırlık Sınıfı / K Şubesi" → "Hazırlık/K", "Hazırlık" → "Hazırlık". */
export function classLabel(className: string): string {
  const grade = gradeOf(className);
  const section = className.trim().slice(grade.length).replace(FILLER_WORDS, "").replace(SEPARATORS, "").toLocaleUpperCase("tr");
  return section ? `${grade}/${section}` : grade;
}

export function compareGrades(a: string, b: string): number {
  const aNumeric = /^\d+$/.test(a);
  if (aNumeric !== /^\d+$/.test(b)) return aNumeric ? 1 : -1;
  return a.localeCompare(b, "tr", { numeric: true });
}

/** Şubeye göre gruplar (anahtar classLabel); gruplar seviye, sonra şube sırasında, her grubun içi gelen sırada kalır. */
export function groupByClass<T extends { className: string }>(items: T[]): [string, T[]][] {
  return [...Map.groupBy(items, (item) => classLabel(item.className))].sort(
    ([a], [b]) => compareGrades(gradeOf(a), gradeOf(b)) || a.localeCompare(b, "tr", { numeric: true }),
  );
}

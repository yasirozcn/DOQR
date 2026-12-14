// Günlük rapor: seçilen günde (Türkiye saati) giriş-çıkış yapan öğrenciler, sınıf sınıf; öğrenci başına ilk giriş, son çıkış
// ve o günün tüm hareketleri. "Excel'e aktar" aynı tabloyu CSV olarak indirir.
import { Icon } from "@/components/Icon";
import { groupByClass } from "@/lib/classes";
import { config } from "@/lib/config";
import { toCsv } from "@/lib/csv";
import { listEvents, type EventRow } from "@/lib/db/repo";
import { requireWebAdmin } from "@/lib/session";
import { formatTime } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

// Bir okulun bir günlük hareketinden çok fazla; sınırsız sorgu açılmasın diye üst sınır.
const MAX_REPORT_EVENTS = 20_000;

const todayInSchool = () => new Intl.DateTimeFormat("sv-SE", { timeZone: config.timeZone }).format(new Date());

// ?tarih=YYYY-MM-DD; geçersiz veya takvimde olmayan gün (2026-02-31) bugüne döner.
function dayFrom(raw: string | string[] | undefined): string {
  const day = Array.isArray(raw) ? raw[0] : raw;
  const valid = !!day && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
  return valid ? day : todayInSchool();
}

type ReportRow = { studentId: string; className: string; schoolNo: string; firstName: string; lastName: string; firstIn: string | null; lastOut: string | null; moves: EventRow[] };

// Olaylar saat sırasına konur ve öğrenci başına toplanır.
function buildRows(events: EventRow[]): ReportRow[] {
  const rows = new Map<string, ReportRow>();
  for (const e of [...events].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))) {
    const row = rows.get(e.studentId) ?? { studentId: e.studentId, ...e.student, firstIn: null, lastOut: null, moves: [] };
    if (e.direction === "IN") row.firstIn ??= e.occurredAt;
    else row.lastOut = e.occurredAt;
    row.moves.push(e);
    rows.set(e.studentId, row);
  }
  return [...rows.values()].sort((a, b) => a.lastName.localeCompare(b.lastName, "tr"));
}

const moveText = (e: EventRow) =>
  `${formatTime(e.occurredAt)} ${e.direction === "IN" ? "Giriş" : "Çıkış"}${e.kioskName ? ` · ${e.kioskName}` : ""}${e.source === "MANUAL" ? " (manuel)" : ""}`;

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ tarih?: string | string[] }> }) {
  await requireWebAdmin();
  const day = dayFrom((await searchParams).tarih);
  const events = await listEvents({ day, limit: MAX_REPORT_EVENTS });
  const groups = groupByClass(buildRows(events));
  const studentCount = groups.reduce((sum, [, rows]) => sum + rows.length, 0);
  const csv = toCsv([
    ["Sınıf", "Okul no", "Ad", "Soyad", "İlk giriş", "Son çıkış", "Hareket sayısı", "Hareketler"],
    ...groups.flatMap(([, rows]) =>
      rows.map((r) => [r.className, r.schoolNo, r.firstName, r.lastName, r.firstIn ? formatTime(r.firstIn) : "", r.lastOut ? formatTime(r.lastOut) : "", String(r.moves.length), r.moves.map(moveText).join(", ")]),
    ),
  ]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Günlük rapor</h1>
        <p className="page-sub">Seçilen günde giriş veya çıkış yapan öğrenciler, sınıf sınıf. Saatler Türkiye saatidir.</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <form className="flex flex-wrap items-center gap-3">
          <input name="tarih" type="date" defaultValue={day} max={todayInSchool()} aria-label="Gün" className="input w-auto" />
          <button className="btn btn-primary">Göster</button>
          <span className="text-sm text-slate-500 tabular-nums">
            {studentCount} öğrenci · {events.length} hareket
          </span>
        </form>
        {/* shortcut: CSV sayfanın içinde data: bağlantısı olarak gelir; rapor çok büyürse (on binlerce satır) ayrı bir indirme route'una taşınır. */}
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`} download={`gunluk-rapor-${day}.csv`} className="btn btn-secondary">
          <Icon name="download" />
          Excel&apos;e aktar (CSV)
        </a>
      </div>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Öğrenci</th>
              <th>İlk giriş</th>
              <th>Son çıkış</th>
              <th>Hareketler</th>
            </tr>
          </thead>
          {groups.map(([className, rows]) => (
            <tbody key={className}>
              <tr className="bg-slate-50">
                <td colSpan={4} className="text-sm font-bold text-slate-700">
                  {className} <span className="font-medium text-slate-500 tabular-nums">· {rows.length} öğrenci</span>
                </td>
              </tr>
              {rows.map((r) => (
                <tr key={r.studentId}>
                  <td>
                    <div className="font-bold whitespace-nowrap">
                      {r.firstName} {r.lastName}
                    </div>
                    <div className="text-[13px] text-slate-500">No {r.schoolNo}</div>
                  </td>
                  <td className="font-mono text-sm tabular-nums">{r.firstIn ? formatTime(r.firstIn) : "—"}</td>
                  <td className="font-mono text-sm tabular-nums">{r.lastOut ? formatTime(r.lastOut) : "—"}</td>
                  <td className="text-[13px] text-slate-600">{r.moves.map(moveText).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          ))}
          {groups.length === 0 && (
            <tbody>
              <tr>
                <td colSpan={4} className="py-8 text-center text-sm text-slate-500">
                  Bu gün için giriş-çıkış kaydı yok.
                </td>
              </tr>
            </tbody>
          )}
        </table>
      </div>
    </div>
  );
}

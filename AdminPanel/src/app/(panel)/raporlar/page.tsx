// Günlük rapor: seçilen günde (Türkiye saati) tüm aktif öğrenciler, sınıf sınıf; öğrenci başına ilk giriş, son çıkış, o günün
// tüm hareketleri ve gün durumu. Filtreler: giriş yapmayanlar, çıkış yapmayanlar, hareket yapanlar. "Excel'e aktar" seçili
// filtrenin tablosunu CSV olarak indirir.
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { groupByClass } from "@/lib/classes";
import { config } from "@/lib/config";
import { toCsv } from "@/lib/csv";
import { listEvents, listStudents, type EventRow, type StudentRow } from "@/lib/db/repo";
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

/** Gün durumu: hiç girişi yok · girdi ama son hareketi giriş (çıkış yapmadı) · girdi ve çıktı. */
type DayStatus = "NO_ENTRY" | "NO_EXIT" | "DONE";

const STATUS_LABELS: Record<DayStatus, string> = { NO_ENTRY: "Giriş yok", NO_EXIT: "Çıkış yok", DONE: "Çıktı" };
const STATUS_BADGES: Record<DayStatus, string> = { NO_ENTRY: "bg-amber-50 text-amber-700", NO_EXIT: "bg-emerald-50 text-emerald-700", DONE: "bg-slate-100 text-slate-600" };

type ReportRow = Pick<StudentRow, "className" | "schoolNo" | "firstName" | "lastName"> & {
  studentId: string;
  firstIn: string | null;
  lastOut: string | null;
  moves: EventRow[];
  status: DayStatus;
};

// ?durum= filtreleri.
const FILTERS = [
  { key: "", label: "Tümü", keep: () => true },
  { key: "girmeyen", label: "Giriş yapmayanlar", keep: (r: ReportRow) => r.status === "NO_ENTRY" },
  { key: "cikmayan", label: "Çıkış yapmayanlar", keep: (r: ReportRow) => r.status === "NO_EXIT" },
  { key: "hareketli", label: "Hareket yapanlar", keep: (r: ReportRow) => r.moves.length > 0 },
] as const;

// Aktif öğrencilerin hepsi (o gün hiç hareketi olmayan da) + o gün hareketi olan pasif öğrenciler; hareketler saat sırasında.
function buildRows(students: StudentRow[], events: EventRow[]): ReportRow[] {
  const movesOf = Map.groupBy([...events].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)), (e) => e.studentId);
  return students
    .filter((s) => s.isActive || movesOf.has(s.id))
    .sort((a, b) => a.lastName.localeCompare(b.lastName, "tr") || a.firstName.localeCompare(b.firstName, "tr"))
    .map((s) => {
      const moves = movesOf.get(s.id) ?? [];
      const firstIn = moves.find((e) => e.direction === "IN")?.occurredAt ?? null;
      const lastOut = moves.findLast((e) => e.direction === "OUT")?.occurredAt ?? null;
      const status: DayStatus = !firstIn ? "NO_ENTRY" : moves.at(-1)?.direction === "IN" ? "NO_EXIT" : "DONE";
      return { studentId: s.id, className: s.className, schoolNo: s.schoolNo, firstName: s.firstName, lastName: s.lastName, firstIn, lastOut, moves, status };
    });
}

const moveText = (e: EventRow) =>
  `${formatTime(e.occurredAt)} ${e.direction === "IN" ? "Giriş" : "Çıkış"}${e.kioskName ? ` · ${e.kioskName}` : ""}${e.source === "MANUAL" ? " (manuel)" : ""}`;

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ tarih?: string | string[]; durum?: string | string[] }> }) {
  await requireWebAdmin();
  const params = await searchParams;
  const day = dayFrom(params.tarih);
  const durum = Array.isArray(params.durum) ? params.durum[0] : params.durum;
  const filter = FILTERS.find((f) => f.key === durum) ?? FILTERS[0];
  const [students, events] = await Promise.all([listStudents(), listEvents({ day, limit: MAX_REPORT_EVENTS })]);
  const allRows = buildRows(students, events);
  const groups = groupByClass(allRows.filter(filter.keep));
  const shownCount = groups.reduce((sum, [, rows]) => sum + rows.length, 0);
  const filterHref = (key: string) => `/raporlar?${new URLSearchParams(key ? { tarih: day, durum: key } : { tarih: day })}`;
  const csv = toCsv([
    ["Sınıf", "Okul no", "Ad", "Soyad", "Durum", "İlk giriş", "Son çıkış", "Hareket sayısı", "Hareketler"],
    ...groups.flatMap(([, rows]) =>
      rows.map((r) => [
        r.className,
        r.schoolNo,
        r.firstName,
        r.lastName,
        STATUS_LABELS[r.status],
        r.firstIn ? formatTime(r.firstIn) : "",
        r.lastOut ? formatTime(r.lastOut) : "",
        String(r.moves.length),
        r.moves.map(moveText).join(", "),
      ]),
    ),
  ]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Günlük rapor</h1>
        <p className="page-sub">
          Seçilen günde tüm öğrenciler, sınıf sınıf. <b>Giriş yapmayanlar</b>: o gün hiç giriş kaydı olmayanlar. <b>Çıkış yapmayanlar</b>: giriş yapıp günün son hareketi giriş olanlar. Saatler Türkiye
          saatidir.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <form className="flex flex-wrap items-center gap-3">
          {filter.key && <input type="hidden" name="durum" value={filter.key} />}
          <input name="tarih" type="date" defaultValue={day} max={todayInSchool()} aria-label="Gün" className="input w-auto" />
          <button className="btn btn-primary">Göster</button>
          <span className="text-sm text-slate-500 tabular-nums">
            {shownCount} öğrenci · {events.length} hareket
          </span>
        </form>
        {/* shortcut: CSV sayfanın içinde data: bağlantısı olarak gelir; rapor çok büyürse (on binlerce satır) ayrı bir indirme route'una taşınır. */}
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`} download={`gunluk-rapor-${day}${filter.key ? `-${filter.key}` : ""}.csv`} className="btn btn-secondary">
          <Icon name="download" />
          Excel&apos;e aktar (CSV)
        </a>
      </div>

      <div role="group" aria-label="Durum filtresi" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link key={f.key} href={filterHref(f.key)} aria-current={f === filter ? "true" : undefined} className={`btn btn-sm ${f === filter ? "btn-primary" : "btn-secondary"}`}>
            {f.label}
            <span className="tabular-nums opacity-70">{allRows.filter(f.keep).length}</span>
          </Link>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Öğrenci</th>
              <th>Durum</th>
              <th>İlk giriş</th>
              <th>Son çıkış</th>
              <th>Hareketler</th>
            </tr>
          </thead>
          {groups.map(([className, rows]) => (
            <tbody key={className}>
              <tr className="bg-slate-50">
                <td colSpan={5} className="text-sm font-bold text-slate-700">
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
                  <td>
                    <span className={`badge ${STATUS_BADGES[r.status]}`}>{STATUS_LABELS[r.status]}</span>
                  </td>
                  <td className="font-mono text-sm tabular-nums">{r.firstIn ? formatTime(r.firstIn) : "—"}</td>
                  <td className="font-mono text-sm tabular-nums">{r.lastOut ? formatTime(r.lastOut) : "—"}</td>
                  <td className="text-[13px] text-slate-600">{r.moves.length ? r.moves.map(moveText).join(", ") : "—"}</td>
                </tr>
              ))}
            </tbody>
          ))}
          {groups.length === 0 && (
            <tbody>
              <tr>
                <td colSpan={5} className="py-8 text-center text-sm text-slate-500">
                  Bu filtrede öğrenci yok.
                </td>
              </tr>
            </tbody>
          )}
        </table>
      </div>
    </div>
  );
}

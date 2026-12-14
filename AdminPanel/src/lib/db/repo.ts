// VERİ ERİŞİM KATMANI (repository)
// Uygulamanın tüm veritabanı erişimi bu dosyadaki fonksiyonlardan geçer (PostgreSQL, bkz. pg.ts).
// Tablo ve kolonlar db/schema.sql'de; satırlar camelCase'e çevrilip types.ts'teki tiplerle döner.

import { randomBytes } from "crypto";
import type { PoolClient } from "pg";
import { camel, insertRow, q, tx } from "./pg";
import type {
  AdminRole,
  AdminUser,
  AttendanceEvent,
  AuditLog,
  Device,
  Direction,
  Feedback,
  Guardian,
  Kiosk,
  ScanAttempt,
  Student,
  WhatsAppMessage,
} from "./types";

export const newId = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;
const nowIso = () => new Date().toISOString();
const first = <T>(rows: T[]): T | null => rows[0] ?? null;

// ---------------------------------------------------------------- öğrenciler

export type StudentRow = Student & {
  guardians: (Guardian & { relation: string; notifyEntry: boolean; notifyExit: boolean })[];
  activeDevice: Device | null;
};

/** `phone` normalizePhone ile +905XXXXXXXXX biçimine çevrilmiş olmalı. */
export async function findStudentByPhone(phone: string): Promise<Student | null> {
  return first(await q<Student>("SELECT * FROM students WHERE phone = $1", [phone]));
}

export async function getStudent(id: string): Promise<Student | null> {
  return first(await q<Student>("SELECT * FROM students WHERE id = $1", [id]));
}

export async function listStudents(): Promise<StudentRow[]> {
  const [students, guardians, devices] = await Promise.all([
    q<Student>("SELECT * FROM students"),
    q<Guardian & { studentId: string; relation: string; notifyEntry: boolean; notifyExit: boolean }>(
      `SELECT g.*, sg.student_id, sg.relation, sg.notify_entry, sg.notify_exit
       FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id`,
    ),
    q<Device>("SELECT * FROM devices WHERE status = 'ACTIVE'"),
  ]);
  // numeric: "9-A" "10-A"dan önce gelir.
  students.sort((a, b) => a.className.localeCompare(b.className, "tr", { numeric: true }) || a.lastName.localeCompare(b.lastName, "tr"));
  return students.map((s) => ({
    ...s,
    guardians: guardians.filter((g) => g.studentId === s.id),
    activeDevice: devices.find((d) => d.studentId === s.id) ?? null,
  }));
}

export type NewStudent = {
  schoolNo: string;
  firstName: string;
  lastName: string;
  /** normalizePhone ile +905XXXXXXXXX biçiminde. */
  phone: string;
  email: string | null;
  className: string;
  /** En fazla iki veli; her birine giriş-çıkış WhatsApp mesajı gider. */
  guardians: { fullName: string; phone: string }[];
};

async function insertStudent(c: PoolClient, input: NewStudent): Promise<Student> {
  const dup = await c.query("SELECT 1 FROM students WHERE phone = $1", [input.phone]);
  if (dup.rows.length) throw new Error("Bu telefon numarası ile kayıtlı bir öğrenci var.");
  const student: Student = {
    id: newId("stu"),
    schoolNo: input.schoolNo.trim(),
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    email: input.email?.trim().toLowerCase() || null,
    phone: input.phone,
    className: input.className.trim(),
    passwordHash: null,
    presenceStatus: "OUT",
    isActive: true,
    createdAt: nowIso(),
  };
  await insertRow(c, "students", student);
  for (const g of input.guardians) {
    const guardian: Guardian = { id: newId("gua"), fullName: g.fullName.trim() || "Veli", phone: g.phone };
    await insertRow(c, "guardians", guardian);
    await insertRow(c, "student_guardians", { studentId: student.id, guardianId: guardian.id, relation: "Veli", notifyEntry: true, notifyExit: true });
  }
  return student;
}

export function createStudent(input: NewStudent): Promise<Student> {
  return tx((c) => insertStudent(c, input));
}

/** CSV ile toplu ekleme: hepsi tek transaction'da; bir satır bile eklenemezse hiçbiri eklenmez. */
export function createStudents(inputs: NewStudent[]): Promise<Student[]> {
  return tx(async (c) => {
    const students: Student[] = [];
    for (const input of inputs) students.push(await insertStudent(c, input));
    return students;
  });
}

/** Öğrencinin velileri; düzenleme formu ve updateStudent aynı sırayı (id) kullanır. */
export function listStudentGuardians(studentId: string): Promise<Guardian[]> {
  return q<Guardian>(
    "SELECT g.* FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id WHERE sg.student_id = $1 ORDER BY g.id",
    [studentId],
  );
}

/**
 * Öğrenci bilgilerini günceller (şifre, cihaz ve durum değişmez). Veliler yerinde güncellenir: veli satırı silinseydi
 * WhatsApp geçmişi de silinirdi (wp_messages FK CASCADE). Fazla kalan veli yalnızca öğrenciden ayrılır.
 * Öğrenci yoksa null döner; telefon başka öğrencideyse insertStudent ile aynı hatayı fırlatır.
 */
export function updateStudent(id: string, input: NewStudent): Promise<{ before: Student; after: Student } | null> {
  return tx(async (c) => {
    const beforeRow = (await c.query("SELECT * FROM students WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!beforeRow) return null;
    const dup = await c.query("SELECT 1 FROM students WHERE phone = $1 AND id <> $2", [input.phone, id]);
    if (dup.rows.length) throw new Error("Bu telefon numarası ile kayıtlı bir öğrenci var.");
    const afterRow = (
      await c.query(
        `UPDATE students SET school_no = $2, first_name = $3, last_name = $4, email = $5, phone = $6, class_name = $7
         WHERE id = $1 RETURNING *`,
        [id, input.schoolNo.trim(), input.firstName.trim(), input.lastName.trim(), input.email?.trim().toLowerCase() || null, input.phone, input.className.trim()],
      )
    ).rows[0];
    const current = (
      await c.query("SELECT sg.guardian_id FROM student_guardians sg WHERE sg.student_id = $1 ORDER BY sg.guardian_id", [id])
    ).rows.map((r) => r.guardian_id as string);
    // shortcut: veli satırı yerinde güncellenir; panel veliyi öğrenciler arasında paylaştırmaz (insertStudent hep yenisini açar).
    // Veritabanında elle iki öğrenciye bağlanmış bir veli olursa düzenleme ikisini de değiştirir; o zaman paylaşılan veliye yeni satır açılmalı.
    for (const [i, g] of input.guardians.entries()) {
      const fullName = g.fullName.trim() || "Veli";
      if (current[i]) {
        await c.query("UPDATE guardians SET full_name = $2, phone = $3 WHERE id = $1", [current[i], fullName, g.phone]);
        continue;
      }
      const guardian: Guardian = { id: newId("gua"), fullName, phone: g.phone };
      await insertRow(c, "guardians", guardian);
      await insertRow(c, "student_guardians", { studentId: id, guardianId: guardian.id, relation: "Veli", notifyEntry: true, notifyExit: true });
    }
    const removed = current.slice(input.guardians.length);
    if (removed.length) await c.query("DELETE FROM student_guardians WHERE student_id = $1 AND guardian_id = ANY($2)", [id, removed]);
    return { before: camel<Student>(beforeRow), after: camel<Student>(afterRow) };
  });
}

/** Verilen telefonlardan zaten bir öğrenciye ait olanlar. */
export async function findTakenStudentPhones(phones: string[]): Promise<string[]> {
  const rows = await q<{ phone: string }>("SELECT phone FROM students WHERE phone = ANY($1)", [phones]);
  return rows.map((r) => r.phone);
}

/**
 * Öğrenciyi kalıcı siler. Cihazları, giriş-çıkış kayıtları ve WhatsApp kayıtları da silinir (FK ON DELETE CASCADE);
 * okutma denemeleri kalır (student_id NULL olur). Başka öğrenciye bağlı olmayan velileri de silinir. Öğrenci yoksa null döner.
 */
export function deleteStudent(id: string): Promise<Student | null> {
  return tx(async (c) => {
    const guardianIds = (await c.query("SELECT guardian_id FROM student_guardians WHERE student_id = $1", [id])).rows.map((r) => r.guardian_id as string);
    const row = (await c.query("DELETE FROM students WHERE id = $1 RETURNING *", [id])).rows[0];
    if (!row) return null;
    await c.query(
      "DELETE FROM guardians g WHERE g.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM student_guardians sg WHERE sg.guardian_id = g.id)",
      [guardianIds],
    );
    return camel<Student>(row);
  });
}

export async function setStudentPassword(studentId: string, passwordHash: string | null): Promise<void> {
  await q("UPDATE students SET password_hash = $2 WHERE id = $1", [studentId, passwordHash]);
}

// ---------------------------------------------------------------- cihazlar

export async function getActiveDevice(deviceId: string): Promise<Device | null> {
  return first(await q<Device>("SELECT * FROM devices WHERE id = $1 AND status = 'ACTIVE'", [deviceId]));
}

export async function getActiveDeviceForStudent(studentId: string): Promise<Device | null> {
  return first(await q<Device>("SELECT * FROM devices WHERE student_id = $1 AND status = 'ACTIVE'", [studentId]));
}

/**
 * İlk giriş (veya yönetici şifreyi sıfırladıktan sonraki giriş): şifreyi kaydeder ve cihazı hesaba bağlar — tek transaction'da.
 * Kurallar: öğrenci başına tek aktif cihaz, cihaz başına tek öğrenci. Hesap zaten bir cihaza bağlıysa yalnızca o cihazdan şifre belirlenebilir.
 * Hata kodları: ALREADY_HAS_PASSWORD, NOT_FOUND, DEVICE_TAKEN, WRONG_DEVICE.
 */
export async function setFirstPasswordAndBindDevice(input: {
  studentId: string;
  passwordHash: string;
  deviceId: string;
  deviceSecret: string;
  platform: string;
}): Promise<void> {
  await tx(async (c) => {
    // Öğrenciyi kilitle: aynı hesap için eş zamanlı iki "şifre oluştur" isteğinden yalnızca biri geçer.
    const student = (await c.query("SELECT id, password_hash FROM students WHERE id = $1 FOR UPDATE", [input.studentId])).rows[0];
    if (!student) throw new BindError("NOT_FOUND", "Öğrenci bulunamadı.");
    if (student.password_hash) throw new BindError("ALREADY_HAS_PASSWORD", "Bu hesabın şifresi zaten oluşturulmuş. Şifrenizle giriş yapın.");
    const active = (await c.query("SELECT id, student_id FROM devices WHERE status = 'ACTIVE' AND (id = $1 OR student_id = $2)", [input.deviceId, input.studentId])).rows;
    if (active.some((d) => d.id === input.deviceId && d.student_id !== input.studentId))
      throw new BindError("DEVICE_TAKEN", "Bu telefon başka bir öğrenci hesabına bağlı. Bir telefonda yalnızca bir öğrenci hesabı kullanılabilir.");
    if (active.some((d) => d.student_id === input.studentId && d.id !== input.deviceId))
      throw new BindError("WRONG_DEVICE", "Hesabınız başka bir telefona bağlı. Telefon değiştirdiyseniz okul yönetiminden cihaz sıfırlaması isteyin.");
    await c.query("UPDATE students SET password_hash = $2 WHERE id = $1", [input.studentId, input.passwordHash]);
    await c.query(
      `INSERT INTO devices (id, student_id, platform, device_secret, attestation_info, status, bound_at, revoked_at, revoked_by)
       VALUES ($1, $2, $3, $4, NULL, 'ACTIVE', now(), NULL, NULL)
       -- Aynı telefon zaten bağlıysa (şifre sıfırlama sonrası) ya da daha önce sıfırlanmışsa satır güncellenir.
       ON CONFLICT (id) DO UPDATE SET student_id = EXCLUDED.student_id, platform = EXCLUDED.platform, device_secret = EXCLUDED.device_secret,
         status = 'ACTIVE', bound_at = CASE WHEN devices.status = 'ACTIVE' THEN devices.bound_at ELSE now() END, revoked_at = NULL, revoked_by = NULL`,
      [input.deviceId, input.studentId, input.platform, input.deviceSecret],
    );
  });
}

export class BindError extends Error {
  constructor(public code: "NOT_FOUND" | "ALREADY_HAS_PASSWORD" | "DEVICE_TAKEN" | "WRONG_DEVICE", message: string) {
    super(message);
  }
}

/** Panelden "şifreyi sıfırla": şifreyi siler, cihaz bağlı kalır. Öğrenci aynı telefonda yeni şifre oluşturur. */
export async function resetStudentPassword(studentId: string): Promise<void> {
  await q("UPDATE students SET password_hash = NULL WHERE id = $1", [studentId]);
}

/** Panelden "cihazı sıfırla": aktif cihazı iptal eder ve şifreyi siler; öğrenci yeni telefonunda ilk kez giriş yapar gibi şifre oluşturur. */
export async function resetStudentDevice(studentId: string, adminId: string): Promise<void> {
  await tx(async (c) => {
    await c.query("UPDATE devices SET status = 'REVOKED', revoked_at = now(), revoked_by = $2 WHERE student_id = $1 AND status = 'ACTIVE'", [studentId, adminId]);
    await c.query("UPDATE students SET password_hash = NULL WHERE id = $1", [studentId]);
  });
}

// ---------------------------------------------------------------- yöneticiler

export async function findAdminByEmail(email: string): Promise<AdminUser | null> {
  return first(await q<AdminUser>("SELECT * FROM admin_users WHERE lower(email) = lower($1)", [email.trim()]));
}

export async function getAdmin(id: string): Promise<AdminUser | null> {
  return first(await q<AdminUser>("SELECT * FROM admin_users WHERE id = $1", [id]));
}

/** Panelden yönetilen hesap rolleri: kiosk tableti ve görevli. ADMIN panelden açılmaz/değiştirilmez. */
export type ManagedRole = Extract<AdminRole, "KIOSK" | "STAFF">;

/** Kiosk tableti (veya görevli) hesapları (şifre özeti olmadan). */
export function listKioskAccounts(role: ManagedRole = "KIOSK"): Promise<Pick<AdminUser, "id" | "fullName" | "email">[]> {
  return q("SELECT id, full_name, email FROM admin_users WHERE role = $1 ORDER BY full_name", [role]);
}

export async function createKioskAccount(fullName: string, email: string, passwordHash: string, role: ManagedRole = "KIOSK"): Promise<AdminUser> {
  const account: AdminUser = { id: newId("adm"), fullName: fullName.trim(), email: email.trim(), role, passwordHash, twoFactorEnabled: false };
  await tx((c) => insertRow(c, "admin_users", account));
  return account;
}

/** Yalnızca KIOSK veya STAFF rolündeki hesabın şifresini değiştirir (ADMIN asla); hesap yoksa false döner. */
export async function setKioskAccountPassword(id: string, passwordHash: string): Promise<boolean> {
  const rows = await q("UPDATE admin_users SET password_hash = $2 WHERE id = $1 AND role IN ('KIOSK', 'STAFF') RETURNING id", [id, passwordHash]);
  return rows.length > 0;
}

// ---------------------------------------------------------------- kiosklar

export function listKiosks(): Promise<Kiosk[]> {
  return q<Kiosk>("SELECT * FROM kiosks ORDER BY name");
}

export async function getKiosk(id: string): Promise<Kiosk | null> {
  return first(await q<Kiosk>("SELECT * FROM kiosks WHERE id = $1", [id]));
}

export async function touchKiosk(id: string): Promise<void> {
  await q("UPDATE kiosks SET last_seen_at = now() WHERE id = $1", [id]);
}

export async function createKiosk(name: string): Promise<Kiosk> {
  const kiosk: Kiosk = { id: newId("kiosk"), name: name.trim(), secret: randomBytes(32).toString("hex"), status: "ACTIVE", lastSeenAt: null, whatsappEnabled: true };
  await tx((c) => insertRow(c, "kiosks", kiosk));
  return kiosk;
}

export async function setKioskStatus(id: string, status: Kiosk["status"]): Promise<void> {
  await q("UPDATE kiosks SET status = $2 WHERE id = $1", [id, status]);
}

export async function setKioskWhatsApp(id: string, enabled: boolean): Promise<void> {
  await q("UPDATE kiosks SET whatsapp_enabled = $2 WHERE id = $1", [id, enabled]);
}

/** Kiosku siler. Geçmiş hareket ve okutma kayıtları korunur (kiosk_id NULL olur, FK ON DELETE SET NULL). */
export async function deleteKiosk(id: string): Promise<boolean> {
  const rows = await q("DELETE FROM kiosks WHERE id = $1 RETURNING id", [id]);
  return rows.length > 0;
}

// ---------------------------------------------------------------- okutmalar ve olaylar

export async function insertScanAttempt(a: Omit<ScanAttempt, "id" | "createdAt">): Promise<ScanAttempt> {
  const row: ScanAttempt = { ...a, id: newId("att"), createdAt: nowIso() };
  // Aynı dilimin kabul edilmiş ikinci kaydı veritabanı kısıtına takılır (scan_attempts_no_replay): tekrar oynatma olarak reddedilir.
  try {
    await tx((c) => insertRow(c, "scan_attempts", row));
    return row;
  } catch (e) {
    if ((e as { code?: string }).code === "23505" && row.result === "ACCEPTED") {
      const rejected: ScanAttempt = { ...row, id: newId("att"), result: "REJECTED", rejectReason: "REPLAY" };
      await tx((c) => insertRow(c, "scan_attempts", rejected));
      return rejected;
    }
    throw e;
  }
}

export async function isReplay(deviceId: string, kioskId: string, slot: number): Promise<boolean> {
  const rows = await q("SELECT 1 FROM scan_attempts WHERE device_id = $1 AND kiosk_id = $2 AND time_slot = $3 AND result = 'ACCEPTED' LIMIT 1", [
    deviceId,
    kioskId,
    slot,
  ]);
  return rows.length > 0;
}

/** Öğrencinin bu kioskta (kapıda) son hareketi; her kapının giriş-çıkış durumu birbirinden bağımsızdır. */
export async function lastEventForStudent(studentId: string, kioskId: string): Promise<AttendanceEvent | null> {
  return first(
    await q<AttendanceEvent>("SELECT * FROM attendance_events WHERE student_id = $1 AND kiosk_id = $2 ORDER BY occurred_at DESC LIMIT 1", [studentId, kioskId]),
  );
}

/** Her öğrencinin her kapıdaki son hareketi (kapısı silinmiş kayıtlar hariç). */
export function listDoorPresence(): Promise<{ studentId: string; kioskId: string; direction: Direction }[]> {
  return q(
    `SELECT DISTINCT ON (student_id, kiosk_id) student_id, kiosk_id, direction
     FROM attendance_events
     WHERE kiosk_id IS NOT NULL
     ORDER BY student_id, kiosk_id, occurred_at DESC`,
  );
}

export type OutTodayRow = Pick<Student, "firstName" | "lastName" | "className" | "schoolNo"> & { studentId: string; kioskId: string; kioskName: string; occurredAt: string };

/** Bugün (Türkiye saati) bir kapıdan çıkıp o kapıda henüz giriş yapmamış aktif öğrenciler; kapı başına bir satır. */
export function listOutToday(): Promise<OutTodayRow[]> {
  return q(
    `WITH last AS (
       SELECT DISTINCT ON (student_id, kiosk_id) student_id, kiosk_id, direction, occurred_at
       FROM attendance_events WHERE kiosk_id IS NOT NULL
       ORDER BY student_id, kiosk_id, occurred_at DESC
     )
     SELECT l.student_id, l.kiosk_id, l.occurred_at, k.name AS kiosk_name, s.first_name, s.last_name, s.class_name, s.school_no
     FROM last l JOIN students s ON s.id = l.student_id JOIN kiosks k ON k.id = l.kiosk_id
     WHERE l.direction = 'OUT' AND s.is_active
       AND l.occurred_at >= (date_trunc('day', now() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')
     ORDER BY l.occurred_at`,
  );
}

/** Kabul edilen bir giriş/çıkışı kaydeder: olay + öğrenci durumu + veli WhatsApp mesajları tek transaction'da. */
/** Gönderilecek mesaj: kayıtla birlikte WhatsApp şablonunun gövde parametreleri (yalnızca bellekte; veritabanına yazılmaz). */
export type OutgoingWhatsApp = WhatsAppMessage & { templateParams: string[] };

export async function createEventWithWhatsApp(input: {
  studentId: string;
  direction: Direction;
  source: AttendanceEvent["source"];
  kioskId: string | null;
  scanAttemptId: string | null;
  note?: string | null;
  /** Kioskun WhatsApp ayarı; false ise veliye mesaj yazılmaz. */
  notifyGuardians: boolean;
  /** Her veli için mesaj metni (wp_messages.body) ve şablon parametreleri. */
  buildMessage: (student: Student, guardianName: string) => { body: string; templateParams: string[] };
}): Promise<{ event: AttendanceEvent; messages: OutgoingWhatsApp[] }> {
  return tx(async (c) => {
    const s = (await c.query("SELECT * FROM students WHERE id = $1 FOR UPDATE", [input.studentId])).rows[0];
    if (!s) throw new Error("Öğrenci bulunamadı.");
    const student = camel<Student>(s);
    const now = nowIso();
    const event: AttendanceEvent = {
      id: newId("evt"),
      studentId: student.id,
      direction: input.direction,
      occurredAt: now,
      source: input.source,
      kioskId: input.kioskId,
      scanAttemptId: input.scanAttemptId,
      reviewStatus: "UNREVIEWED",
      reviewedBy: null,
      note: input.note ?? null,
    };
    await insertRow(c, "attendance_events", event);
    await c.query("UPDATE students SET presence_status = $2 WHERE id = $1", [student.id, input.direction]);
    student.presenceStatus = input.direction;

    const messages: OutgoingWhatsApp[] = [];
    if (!input.notifyGuardians) return { event, messages };
    const guardians = (
      await c.query(
        `SELECT g.id, g.phone, g.full_name FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id
         WHERE sg.student_id = $1 AND (CASE WHEN $2 = 'IN' THEN sg.notify_entry ELSE sg.notify_exit END)`,
        [student.id, input.direction],
      )
    ).rows as { id: string; phone: string; full_name: string }[];
    for (const g of guardians) {
      const { body, templateParams } = input.buildMessage(student, g.full_name);
      const msg: WhatsAppMessage = {
        id: newId("wpm"),
        eventId: event.id,
        guardianId: g.id,
        phone: g.phone,
        body,
        providerMessageId: null,
        status: "QUEUED",
        attemptCount: 0,
        sentAt: null,
        deliveredAt: null,
        createdAt: now,
      };
      await insertRow(c, "wp_messages", msg);
      messages.push({ ...msg, templateParams });
    }
    return { event, messages };
  });
}

const WHATSAPP_COLUMNS: Record<string, string> = {
  providerMessageId: "provider_message_id",
  status: "status",
  attemptCount: "attempt_count",
  sentAt: "sent_at",
  deliveredAt: "delivered_at",
  body: "body",
};

export async function updateWhatsAppMessage(id: string, patch: Partial<WhatsAppMessage>): Promise<void> {
  const entries = Object.entries(patch).filter(([k]) => k in WHATSAPP_COLUMNS);
  if (!entries.length) return;
  const sets = entries.map(([k], i) => `${WHATSAPP_COLUMNS[k]} = $${i + 2}`).join(", ");
  await q(`UPDATE wp_messages SET ${sets} WHERE id = $1`, [id, ...entries.map(([, v]) => v)]);
}

export async function getEvent(id: string): Promise<AttendanceEvent | null> {
  return first(await q<AttendanceEvent>("SELECT * FROM attendance_events WHERE id = $1", [id]));
}

export async function reviewEvent(eventId: string, status: AttendanceEvent["reviewStatus"], adminId: string): Promise<void> {
  await q("UPDATE attendance_events SET review_status = $2, reviewed_by = $3 WHERE id = $1", [eventId, status, adminId]);
}

export type EventRow = AttendanceEvent & { student: Pick<Student, "id" | "firstName" | "lastName" | "className" | "schoolNo">; kioskName: string | null };

export async function listEvents(
  filter: { studentId?: string; review?: AttendanceEvent["reviewStatus"]; onlyFlagged?: boolean; kioskId?: string; since?: string; day?: string; limit?: number; offset?: number } = {},
): Promise<EventRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (filter.studentId) add("e.student_id = ?", filter.studentId);
  if (filter.review) add("e.review_status = ?", filter.review);
  if (filter.onlyFlagged) where.push("(e.review_status = 'SUSPICIOUS' OR e.source <> 'APP')");
  if (filter.kioskId) add("e.kiosk_id = ?", filter.kioskId);
  if (filter.since) add("e.occurred_at > ?", filter.since);
  // day: "YYYY-MM-DD", Türkiye saatine göre o günün tamamı (Günlük rapor).
  if (filter.day) {
    add("e.occurred_at >= (?::date::timestamp AT TIME ZONE 'Europe/Istanbul')", filter.day);
    add("e.occurred_at < ((?::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul')", filter.day);
  }
  params.push(filter.limit ?? 200, filter.offset ?? 0);
  const rows = await q<AttendanceEvent & { sFirstName: string; sLastName: string; sClassName: string; sSchoolNo: string; kioskName: string | null }>(
    `SELECT e.*, s.first_name AS s_first_name, s.last_name AS s_last_name, s.class_name AS s_class_name, s.school_no AS s_school_no, k.name AS kiosk_name
     FROM attendance_events e
     JOIN students s ON s.id = e.student_id
     LEFT JOIN kiosks k ON k.id = e.kiosk_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY e.occurred_at DESC, e.id
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows.map(({ sFirstName, sLastName, sClassName, sSchoolNo, kioskName, ...e }) => ({
    ...e,
    student: { id: e.studentId, firstName: sFirstName, lastName: sLastName, className: sClassName, schoolNo: sSchoolNo },
    kioskName,
  }));
}

/** Sayfalama için toplam hareket sayısı (Giriş-çıkışlar sayfası). */
export async function countEvents(): Promise<number> {
  const [r] = await q<{ count: number }>("SELECT count(*)::int AS count FROM attendance_events");
  return r.count;
}

export type AttemptRow = ScanAttempt & { studentName: string | null; kioskName: string | null };

export function listScanAttempts(onlyRejected = true, limit = 200): Promise<AttemptRow[]> {
  return q<AttemptRow>(
    `SELECT a.*, CASE WHEN s.id IS NULL THEN NULL ELSE s.first_name || ' ' || s.last_name END AS student_name, k.name AS kiosk_name
     FROM scan_attempts a
     LEFT JOIN students s ON s.id = a.student_id
     LEFT JOIN kiosks k ON k.id = a.kiosk_id
     WHERE NOT $1 OR a.result = 'REJECTED'
     ORDER BY a.created_at DESC
     LIMIT $2`,
    [onlyRejected, limit],
  );
}

/** Bir kioskun belirli andan sonraki tüm okutma denemeleri (kabul + red); kiosk/test ekranındaki log için. */
export function listKioskAttempts(kioskId: string, since: string, limit = 20): Promise<AttemptRow[]> {
  return q<AttemptRow>(
    `SELECT a.*, CASE WHEN s.id IS NULL THEN NULL ELSE s.first_name || ' ' || s.last_name END AS student_name, k.name AS kiosk_name
     FROM scan_attempts a
     LEFT JOIN students s ON s.id = a.student_id
     LEFT JOIN kiosks k ON k.id = a.kiosk_id
     WHERE a.kiosk_id = $1 AND a.created_at > $2
     ORDER BY a.created_at DESC
     LIMIT $3`,
    [kioskId, since, limit],
  );
}

export function listWhatsAppMessages(limit = 200, offset = 0): Promise<(WhatsAppMessage & { studentName: string })[]> {
  return q(
    `SELECT m.*, COALESCE(s.first_name || ' ' || s.last_name, '-') AS student_name
     FROM wp_messages m
     LEFT JOIN attendance_events e ON e.id = m.event_id
     LEFT JOIN students s ON s.id = e.student_id
     ORDER BY m.created_at DESC, m.id
     LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
}

export async function countWhatsAppMessages(): Promise<number> {
  const [r] = await q<{ count: number }>("SELECT count(*)::int AS count FROM wp_messages");
  return r.count;
}

export async function dashboardStats(): Promise<{ total: number; inside: number; outside: number; todayEvents: number; unreviewed: number; rejectedToday: number }> {
  // "Bugün" Türkiye saatine göre hesaplanır.
  const [r] = await q<Record<string, number>>(
    `WITH t AS (SELECT (date_trunc('day', now() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul') AS start)
     SELECT
       (SELECT count(*) FROM students WHERE is_active)::int AS total,
       (SELECT count(*) FROM students WHERE is_active AND presence_status = 'IN')::int AS inside,
       (SELECT count(*) FROM students WHERE is_active AND presence_status = 'OUT')::int AS outside,
       (SELECT count(*) FROM attendance_events, t WHERE occurred_at >= t.start)::int AS today_events,
       (SELECT count(*) FROM attendance_events, t WHERE occurred_at >= t.start AND review_status = 'UNREVIEWED')::int AS unreviewed,
       (SELECT count(*) FROM scan_attempts, t WHERE created_at >= t.start AND result = 'REJECTED')::int AS rejected_today`,
  );
  return r as Awaited<ReturnType<typeof dashboardStats>>;
}

// ---------------------------------------------------------------- geri bildirimler

export async function createFeedback(studentId: string, message: string): Promise<Feedback> {
  const feedback: Feedback = { id: newId("fbk"), studentId, message, status: "TODO", createdAt: nowIso(), completedAt: null, completedBy: null };
  await tx((c) => insertRow(c, "feedbacks", feedback));
  return feedback;
}

export type FeedbackRow = Feedback & { student: Pick<Student, "firstName" | "lastName" | "className" | "phone"> };

export async function listFeedbacks(): Promise<FeedbackRow[]> {
  const rows = await q<Feedback & { firstName: string; lastName: string; className: string; phone: string | null }>(
    `SELECT f.*, s.first_name, s.last_name, s.class_name, s.phone
     FROM feedbacks f JOIN students s ON s.id = f.student_id
     ORDER BY f.created_at DESC`,
  );
  return rows.map(({ firstName, lastName, className, phone, ...f }) => ({ ...f, student: { firstName, lastName, className, phone } }));
}

/** Yalnızca "Yapılacak" durumundaki geri bildirimi tamamlar; değiştiyse true. */
export async function completeFeedback(id: string, adminId: string): Promise<boolean> {
  const rows = await q("UPDATE feedbacks SET status = 'DONE', completed_at = now(), completed_by = $2 WHERE id = $1 AND status = 'TODO' RETURNING id", [id, adminId]);
  return rows.length > 0;
}

// ---------------------------------------------------------------- denetim kaydı

export async function addAudit(entry: Omit<AuditLog, "id" | "createdAt">): Promise<void> {
  await tx((c) => insertRow(c, "audit_logs", { ...entry, id: newId("aud"), createdAt: nowIso() }));
}

export function listAudit(limit = 200): Promise<(AuditLog & { adminName: string | null })[]> {
  return q(
    `SELECT a.*, u.full_name AS admin_name FROM audit_logs a LEFT JOIN admin_users u ON u.id = a.admin_user_id
     ORDER BY a.created_at DESC LIMIT $1`,
    [limit],
  );
}

// ---------------------------------------------------------------- bağlantı kontrolü

/** Ortak veritabanına bağlantıyı ve temel tablo sayılarını döner (örnek sayfa ve /api/health için). */
export async function dbHealth(): Promise<{ serverTime: string; latencyMs: number; counts: Record<string, number> }> {
  const t0 = Date.now();
  const [r] = await q<{ serverTime: string; students: number; adminUsers: number; kiosks: number; attendanceEvents: number }>(
    `SELECT now() AS server_time,
       (SELECT count(*) FROM students)::int AS students,
       (SELECT count(*) FROM admin_users)::int AS admin_users,
       (SELECT count(*) FROM kiosks)::int AS kiosks,
       (SELECT count(*) FROM attendance_events)::int AS attendance_events`,
  );
  const { serverTime, ...counts } = r;
  return { serverTime, latencyMs: Date.now() - t0, counts };
}

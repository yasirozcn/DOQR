// Öğrenci düzenleme (yalnızca ADMIN): yanlış yazılan ad, sınıf, telefon veya veli bilgisi silip yeniden eklemeden düzeltilir.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/Icon";
import { getStudent, listStudentGuardians } from "@/lib/db/repo";
import { requireWebAdmin } from "@/lib/session";
import { StudentForm } from "../StudentForms";

export const dynamic = "force-dynamic";

export default async function EditStudentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireWebAdmin();
  const { id } = await params;
  const [student, guardians] = await Promise.all([getStudent(id), listStudentGuardians(id)]);
  if (!student) notFound();
  return (
    <div className="mx-auto max-w-[780px] space-y-6">
      <div>
        <Link href="/ogrenciler" className="inline-flex items-center gap-1 text-sm font-bold text-brand-700 hover:text-brand-800">
          <Icon name="chevronLeft" />
          Öğrenciler
        </Link>
        <h1 className="page-title mt-2">
          {student.firstName} {student.lastName}
        </h1>
        <p className="page-sub">Şifre, telefon bağlantısı ve giriş-çıkış kayıtları değişmez. Telefon numarası değişirse öğrenci uygulamaya yeni numarasıyla girer.</p>
      </div>
      <section className="card p-6">
        <StudentForm student={student} guardians={guardians} />
      </section>
    </div>
  );
}

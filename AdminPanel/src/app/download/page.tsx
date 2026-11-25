// DOQR indirme sayfası (okul girişindeki afişlerin QR kodu buraya gelir). Giriş gerektirmez, veritabanı okumaz.
// Ziyaretçinin cihazına göre mağaza bağlantısını öne çıkarır; bilgisayardan açanlara telefonla okutacakları QR'ı gösterir.
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Icon, type IconName } from "@/components/Icon";
import { SCHOOL } from "../(public)/school";

export const metadata: Metadata = {
  title: "DOQR'u indirin · İzmir Fen Lisesi",
  description: "İzmir Fen Lisesi'nin okul giriş-çıkış uygulaması DOQR'u App Store'dan indirin.",
};

const APP_STORE_URL = "https://apps.apple.com/tr/app/doqr-student-tracking-system/id6824836487?l=tr";

const STEPS: { icon: IconName; title: string; text: string }[] = [
  { icon: "smartphone", title: "Telefonunuzla giriş yapın", text: "Okula kayıtlı cep numaranızla girin; ilk girişte şifrenizi oluşturun." },
  { icon: "qr", title: "Kapıdaki QR kodu okutun", text: "Kod her 5 saniyede yenilenir; Bluetooth kapıda olduğunuzu doğrular." },
  { icon: "message", title: "Veliniz bilgilendirilir", text: "Giriş ve çıkışınız kaydedilir, velinize WhatsApp'tan mesaj gider." },
];

function platformOf(userAgent: string): "ios" | "android" | "other" {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  return "other";
}

export default async function DownloadPage() {
  const platform = platformOf((await headers()).get("user-agent") ?? "");

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <section className="relative overflow-hidden bg-brand-800 text-white">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_55%_at_15%_0%,rgba(0,140,138,0.55),transparent_70%),radial-gradient(45%_45%_at_95%_100%,rgba(245,183,61,0.18),transparent_70%)]" />

        <div className="relative mx-auto grid max-w-5xl items-center gap-12 px-5 pt-10 pb-14 md:grid-cols-[1fr_auto] md:pt-16 md:pb-20">
          <div>
            <div className="flex items-center gap-4">
              <span className="flex h-20 w-20 items-center justify-center rounded-[22px] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.25)]">
                {/* eslint-disable-next-line @next/next/no-img-element -- küçük statik logo; görüntü iyileştirmesi gerekmez */}
                <img src="/logo.png" alt="DOQR logosu" width={64} height={64} />
              </span>
              <span>
                <span className="block text-2xl font-extrabold tracking-tight">DOQR</span>
                <span className="block text-sm text-white/75">{SCHOOL.name}</span>
              </span>
            </div>

            <h1 className="mt-8 max-w-xl text-4xl leading-[1.1] font-extrabold tracking-[-0.03em] md:text-5xl">
              Okul kapısından saniyeler içinde geçin.
            </h1>
            <p className="mt-4 max-w-lg text-lg leading-relaxed text-white/80">
              Kapıdaki QR kodu okutun; giriş ve çıkışınız kaydedilsin, veliniz anında bilgilensin.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href={APP_STORE_URL} className="rounded-[10px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-brand-800 focus-visible:outline-none">
                {/* eslint-disable-next-line @next/next/no-img-element -- Apple'ın resmi rozeti değiştirilmeden kullanılır */}
                <img src="/app-store-badge.svg" alt="App Store'dan indirin" width={168} height={56} className="h-14 w-auto" />
              </a>
              <span className="flex h-14 items-center gap-3 rounded-[10px] border border-white/25 bg-white/5 px-4" aria-disabled="true">
                <Icon name="smartphone" className="h-6 w-6 text-white/70" />
                <span className="leading-tight">
                  <span className="block text-[11px] font-semibold tracking-wide text-accent uppercase">Çok yakında</span>
                  <span className="block font-semibold text-white/85">Google Play</span>
                </span>
              </span>
            </div>

            {platform === "android" && (
              <p className="mt-5 max-w-lg rounded-xl bg-white/10 px-4 py-3 text-sm leading-relaxed text-white/90">
                Android sürümü çok yakında Google Play&apos;de. Yayınlandığında bu sayfadan indirebileceksiniz.
              </p>
            )}
          </div>

          <div className="hidden w-64 rounded-3xl bg-white p-5 text-center text-slate-900 shadow-[0_24px_60px_rgba(0,0,0,0.3)] md:block">
            {/* eslint-disable-next-line @next/next/no-img-element -- bu sayfanın adresini taşıyan statik QR */}
            <img src="/download-qr.svg" alt="Bu sayfanın QR kodu" width={216} height={216} className="mx-auto" />
            <p className="mt-4 font-bold">Telefonunuzla okutun</p>
            <p className="mt-1 text-sm text-slate-500">Kamerayı koda tutun, indirme sayfası telefonunuzda açılsın.</p>
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-5xl flex-1 px-5 py-12 md:py-16">
        <h2 className="text-2xl font-extrabold tracking-tight">Nasıl çalışır?</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="card p-6">
              <span className="flex items-center justify-between">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
                  <Icon name={step.icon} className="h-6 w-6" />
                </span>
                <span className="text-sm font-bold text-slate-400">{i + 1} / {STEPS.length}</span>
              </span>
              <h3 className="mt-5 text-lg font-bold">{step.title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-slate-600">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <footer className="mx-auto flex w-full max-w-5xl flex-wrap gap-x-5 gap-y-2 border-t border-slate-200 px-5 py-6 text-sm text-slate-500">
        <Link href="/destek" className="hover:text-slate-900">Destek</Link>
        <Link href="/gizlilik" className="hover:text-slate-900">Gizlilik Politikası</Link>
        <a href={SCHOOL.website} className="hover:text-slate-900">{SCHOOL.name}</a>
      </footer>
    </div>
  );
}

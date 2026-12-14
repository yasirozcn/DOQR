// Web paneli oturumu: 12 saatlik JWT, fb_admin httpOnly çerezinde.
import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { signToken, verifyToken } from "./auth";
import { config } from "./config";
import { getAdmin } from "./db/repo";
import type { AdminUser } from "./db/types";

const COOKIE = "fb_admin";

export async function createWebSession(adminId: string) {
  const token = await signToken({ sub: adminId, role: "web-admin" }, "12h");
  const jar = await cookies();
  jar.set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: config.cookieSecure, path: "/", maxAge: 12 * 3600 });
}

export async function destroyWebSession() {
  (await cookies()).delete(COOKIE);
}

/** Görevlinin (STAFF) panelde açabildiği tek sayfa. */
export const STAFF_HOME = "/ogrenciler";

/**
 * Oturumdaki panel kullanıcısı: ADMIN veya STAFF (görevli). KIOSK hesabı panele giremez.
 * Rol token'dan değil veritabanından okunur: rolü değişen hesabın yetkisi hemen değişir.
 * cache: layout ve sayfa aynı istekte ikisi de çağırdığında veritabanına bir kez gidilir.
 */
export const getWebAdmin = cache(async (): Promise<AdminUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const claims = await verifyToken(token);
  if (!claims || claims.role !== "web-admin") return null;
  const admin = await getAdmin(claims.sub);
  return admin && (admin.role === "ADMIN" || admin.role === "STAFF") ? admin : null;
});

/** ADMIN veya STAFF; oturum yoksa /login. Yalnızca görevlinin de kullanabildiği yerlerde (Öğrenciler, manuel giriş-çıkış). */
export async function requirePanelUser(): Promise<AdminUser> {
  const admin = await getWebAdmin();
  if (!admin) redirect("/login");
  return admin;
}

/**
 * Yalnızca ADMIN; oturum yoksa /login, görevli kendi sayfasına yönlendirilir. Layout istemci içi gezinmede
 * yeniden çalışmadığı için her panel sayfası ve Server Action da veriyi okumadan önce bunu çağırır.
 */
export async function requireWebAdmin(): Promise<AdminUser> {
  const admin = await requirePanelUser();
  if (admin.role !== "ADMIN") redirect(STAFF_HOME);
  return admin;
}

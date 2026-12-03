/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import { withDangerousMod, type ConfigPlugin } from "expo/config-plugins";
import type { ConfigContext, ExpoConfig } from "expo/config";

// app.json'daki ayarlar + derleme anında belirlenenler.
// Sunucu adresi http:// ise (yerel ağdaki test sunucusu) Android'in düz HTTP engeli bu derleme için kaldırılır.
// Canlı/TestFlight derlemelerinde adres https:// olduğu için engel açık kalır.
// iOS: Expo'nun hazır derlenmiş modülleri kapalı; başka Swift sürümüyle derlendikleri için yeni Xcode'da açılamıyorlar.
export default ({ config }: ConfigContext): ExpoConfig => {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? "";
  const allowHttp = apiUrl.startsWith("http://");
  const withPlugins: ExpoConfig = {
    ...(config as ExpoConfig),
    plugins: [...(config.plugins ?? []), ["expo-build-properties", { android: { usesCleartextTraffic: allowHttp }, ios: { usePrecompiledModules: false } }]],
  };
  return apiUrl.startsWith("https://") ? withUserCertificates(withPlugins, new URL(apiUrl).hostname) : withPlugins;
};

// Okul ağı (MEB) HTTPS trafiğini kendi sertifikasıyla açıp inceliyor; o sertifika cihaza "kullanıcı sertifikası" olarak kurulur.
// Android uygulamaları varsayılan olarak yalnızca sistem sertifikalarına güvenir: yalnızca API sunucusu için kullanıcı sertifikalarına da güvenilir.
// Yalnızca release derlemesine eklenir: bu ayar dosyası varken manifest'teki düz HTTP izni yok sayılır, debug'da Metro (http) çalışmazdı.
const withUserCertificates: ConfigPlugin<string> = (config, host) =>
  withDangerousMod(config, [
    "android",
    (modConfig) => {
      const releaseDir = path.join(modConfig.modRequest.platformProjectRoot, "app/src/release");
      fs.mkdirSync(path.join(releaseDir, "res/xml"), { recursive: true });
      fs.writeFileSync(
        path.join(releaseDir, "AndroidManifest.xml"),
        `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:networkSecurityConfig="@xml/network_security_config" />
</manifest>
`,
      );
      fs.writeFileSync(
        path.join(releaseDir, "res/xml/network_security_config.xml"),
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config>
    <domain includeSubdomains="false">${host}</domain>
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </domain-config>
</network-security-config>
`,
      );
      return modConfig;
    },
  ]);

# SwellPro · Aplicación Móvil de Surf, Mareas y Previsión Marina (PWA)

Aplicación web progresiva (PWA) instalable directamente en **iOS (Safari)** y **Android (Chrome/Edge)** sin necesidad de pasar por App Store o Google Play.

## Características Principales
1. **Posicionamiento GPS Automático + Geocodificación Costera**: Detecta tu ubicación exacta al abrir la app y obtiene el nombre de tu costa/localidad, además de incluir un selector rápido con spots de España y del circuito mundial.
2. **Telemetría de Oleaje en Tiempo Real**: Altura significativa, rango de series, periodo pico, energía en kJ, brújula direccional animada, separación entre **Swell primario** y **Mar de viento**, e índice de calidad de surf (1 a 5 estrellas).
3. **Curva Mareal Astronómica & Coeficientes**: Gráfica SVG interactiva con marcador de hora actual, próximas pleamares/bajamares, tendencia (subiendo/bajando), coeficiente mareal y fase lunar.
4. **Viento y Meteorología Marina**: Detección automática de viento *Offshore / Cross-shore / Onshore*, rachas, temperatura del aire, temperatura superficial del mar, recomendación automática de grosor de neopreno, índice UV, presión atmosférica y horas de amanecer/ocaso.
5. **Previsión Detallada a 7 Días**: Desglose cada 3 horas e historial de mareas de varios días.
6. **Instalable en Móvil y Soporte Offline**: Incluye `manifest.json` y `sw.js` (Service Worker) con caché local.

## Cómo ejecutarla e instalarla en tu móvil
1. Descomprime este archivo `.zip`.
2. Sube la carpeta a cualquier hosting gratuito HTTPS (como **Netlify Drop**, **Vercel**, **GitHub Pages** o **Cloudflare Pages**) o ejecútala en local con un servidor estático (`npx serve .` o `python -m http.server 8080`).
3. Abre la URL en el navegador de tu teléfono:
   - **iPhone (Safari):** Pulsa *Compartir* → *Añadir a pantalla de inicio*.
   - **Android (Chrome):** Pulsa el botón *Instalar* dentro de la propia app o en el menú `⋮` → *Instalar aplicación*.

## App Android (APK) + Widget de pantalla de inicio

La carpeta `android/` contiene una app Android nativa que empaqueta esta misma web (se copia automáticamente en cada compilación) y añade un **widget** para la pantalla de inicio con:

- 📍 Tu ubicación actual (GPS) o el spot que tengas elegido en la app
- 🌙 Marea: altura actual, si sube o baja, próximas pleamar/bajamar y curva de las próximas horas (nivel del mar de Open-Meteo; si no hay dato en ese punto se usa el modelo armónico de la app, marcado como "est.")
- 🌊 Olas: altura, periodo, dirección y swell
- 💨 Viento: velocidad, dirección, rachas y si es offshore / cross / onshore
- ☀️ Tiempo y temperatura del aire y del agua

El widget se actualiza solo cada ~30 minutos y con el botón ↻. Las unidades (m/ft, kt/km/h, °C/°F) se toman de los ajustes de la app.

### Descargar el APK
Cada push compila el APK con GitHub Actions (workflow **Build Android APK**):
- En la pestaña **Actions** → la última ejecución → artefacto `SurfTide-apk`.
- En cada push a `main` también se publica en **Releases** (`SurfTide.apk`), cómodo para descargar desde el móvil.

En el móvil: abre el APK y permite "instalar apps de fuentes desconocidas". Luego mantén pulsada la pantalla de inicio → **Widgets** → **SurfTide**, o usa el botón *Añadir widget* en la pestaña *Widget / Ajustes* de la app.

### Compilar en local
Con Android Studio o el SDK de Android instalado: `cd android && ./gradlew assembleRelease`.

### Firma
Por defecto se firma con `android/app/debug.keystore` (clave de depuración incluida a propósito para que cada versión se instale encima de la anterior). Para firmar con tu propia clave añade los secretos `SURFTIDE_KEYSTORE_BASE64`, `SURFTIDE_KEYSTORE_PASSWORD`, `SURFTIDE_KEY_ALIAS` y `SURFTIDE_KEY_PASSWORD` en el repositorio.

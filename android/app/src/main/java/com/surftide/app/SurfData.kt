package com.surftide.app

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt

/** Un punto de la curva de marea (hora local + altura en metros). */
data class TidePoint(val time: LocalDateTime, val height: Double)

data class TideEvent(val high: Boolean, val time: LocalDateTime, val height: Double)

data class SurfConditions(
    val placeName: String,
    val lat: Double,
    val lon: Double,
    val fetchedAt: ZonedDateTime,
    // Oleaje
    val waveHeight: Double?,
    val wavePeriod: Double?,
    val waveDirection: Double?,
    val swellHeight: Double?,
    val swellPeriod: Double?,
    val waterTemp: Double?,
    // Tiempo y viento
    val airTemp: Double?,
    val weatherCode: Int?,
    val windKmh: Double?,
    val windDirection: Double?,
    val gustsKmh: Double?,
    // Marea
    val tideCurve: List<TidePoint>,
    val tideNow: Double?,
    val tideRising: Boolean?,
    val nextTides: List<TideEvent>,
    val tideIsModel: Boolean,
)

object SurfData {

    private fun httpGetJson(url: String): JSONObject {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 15000
        conn.readTimeout = 20000
        conn.setRequestProperty("Accept", "application/json")
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw RuntimeException("HTTP $code")
            return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            conn.disconnect()
        }
    }

    private fun JSONObject.optDoubleOrNull(key: String): Double? =
        if (has(key) && !isNull(key)) optDouble(key).takeIf { !it.isNaN() } else null

    fun reverseGeocode(lat: Double, lon: Double): String? = try {
        val json = httpGetJson(
            "https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=$lat&longitude=$lon&localityLanguage=es"
        )
        val city = listOf("locality", "city", "principalSubdivision")
            .map { json.optString(it) }.firstOrNull { it.isNotBlank() }
        city
    } catch (e: Exception) {
        null
    }

    fun fetch(lat: Double, lon: Double, placeName: String): SurfConditions {
        val la = String.format(Locale.US, "%.4f", lat)
        val lo = String.format(Locale.US, "%.4f", lon)
        val tz = URLEncoder.encode("auto", "UTF-8")

        val weather = httpGetJson(
            "https://api.open-meteo.com/v1/forecast?latitude=$la&longitude=$lo" +
                "&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
                "&timezone=$tz"
        )
        val zone = runCatching { ZoneId.of(weather.optString("timezone")) }.getOrDefault(ZoneId.systemDefault())
        val wCur = weather.optJSONObject("current") ?: JSONObject()

        // La API marina puede fallar en puntos muy interiores: no bloquea el widget.
        val marine = runCatching {
            httpGetJson(
                "https://marine-api.open-meteo.com/v1/marine?latitude=$la&longitude=$lo" +
                    "&current=wave_height,wave_direction,wave_period,swell_wave_height,swell_wave_period,sea_surface_temperature" +
                    "&hourly=sea_level_height_msl&past_days=1&forecast_days=2&timezone=$tz"
            )
        }.getOrNull()
        val mCur = marine?.optJSONObject("current") ?: JSONObject()

        val now = ZonedDateTime.now(zone)
        val nowLocal = now.toLocalDateTime()

        var curve = parseSeaLevel(marine)
        val tideIsModel = curve.size < 12
        if (tideIsModel) curve = TideModel.series(lat, lon, nowLocal)

        // Ventana para dibujar: de 3 h antes a 21 h después de ahora
        val window = curve.filter {
            !it.time.isBefore(nowLocal.minusHours(3)) && !it.time.isAfter(nowLocal.plusHours(21))
        }
        val tideNow = interpolate(curve, nowLocal)
        val soon = interpolate(curve, nowLocal.plusMinutes(30))
        val rising = if (tideNow != null && soon != null) soon >= tideNow else null
        val events = findExtrema(curve).filter { it.time.isAfter(nowLocal) }.take(3)

        return SurfConditions(
            placeName = placeName,
            lat = lat,
            lon = lon,
            fetchedAt = now,
            waveHeight = mCur.optDoubleOrNull("wave_height"),
            wavePeriod = mCur.optDoubleOrNull("wave_period"),
            waveDirection = mCur.optDoubleOrNull("wave_direction"),
            swellHeight = mCur.optDoubleOrNull("swell_wave_height"),
            swellPeriod = mCur.optDoubleOrNull("swell_wave_period"),
            waterTemp = mCur.optDoubleOrNull("sea_surface_temperature"),
            airTemp = wCur.optDoubleOrNull("temperature_2m"),
            weatherCode = wCur.optDoubleOrNull("weather_code")?.toInt(),
            windKmh = wCur.optDoubleOrNull("wind_speed_10m"),
            windDirection = wCur.optDoubleOrNull("wind_direction_10m"),
            gustsKmh = wCur.optDoubleOrNull("wind_gusts_10m"),
            tideCurve = window,
            tideNow = tideNow,
            tideRising = rising,
            nextTides = events,
            tideIsModel = tideIsModel,
        )
    }

    private val isoLocal = DateTimeFormatter.ISO_LOCAL_DATE_TIME

    private fun parseSeaLevel(marine: JSONObject?): List<TidePoint> {
        val hourly = marine?.optJSONObject("hourly") ?: return emptyList()
        val times = hourly.optJSONArray("time") ?: return emptyList()
        val levels = hourly.optJSONArray("sea_level_height_msl") ?: return emptyList()
        val out = ArrayList<TidePoint>()
        for (i in 0 until minOf(times.length(), levels.length())) {
            if (levels.isNull(i)) continue
            val t = runCatching { LocalDateTime.parse(times.getString(i), isoLocal) }.getOrNull() ?: continue
            out.add(TidePoint(t, levels.getDouble(i)))
        }
        return out
    }

    private fun minutesBetween(a: LocalDateTime, b: LocalDateTime) =
        java.time.Duration.between(a, b).toMinutes().toDouble()

    fun interpolate(curve: List<TidePoint>, t: LocalDateTime): Double? {
        for (i in 0 until curve.size - 1) {
            val a = curve[i]
            val b = curve[i + 1]
            if (!t.isBefore(a.time) && !t.isAfter(b.time)) {
                val span = minutesBetween(a.time, b.time)
                if (span <= 0) return a.height
                val f = minutesBetween(a.time, t) / span
                return a.height + (b.height - a.height) * f
            }
        }
        return null
    }

    /** Pleamares y bajamares, afinando la hora con una parábola sobre los 3 puntos vecinos. */
    fun findExtrema(curve: List<TidePoint>): List<TideEvent> {
        val out = ArrayList<TideEvent>()
        for (i in 1 until curve.size - 1) {
            val p = curve[i - 1].height
            val c = curve[i].height
            val n = curve[i + 1].height
            val isHigh = c > p && c >= n
            val isLow = c < p && c <= n
            if (!isHigh && !isLow) continue
            val step = minutesBetween(curve[i - 1].time, curve[i].time)
            val denom = p - 2 * c + n
            var offset = if (abs(denom) > 1e-9) 0.5 * (p - n) / denom else 0.0
            offset = offset.coerceIn(-1.0, 1.0)
            val h = c - 0.25 * (p - n) * offset
            out.add(TideEvent(isHigh, curve[i].time.plusMinutes((offset * step).roundToInt().toLong()), h))
        }
        return out
    }
}

/**
 * Modelo armónico aproximado M2/S2 (el mismo que usa la web app) para cuando
 * la API no devuelve nivel del mar en ese punto.
 */
object TideModel {
    private const val SYNODIC = 29.53058867
    private const val M2 = 12.4206012
    private const val S2 = 12.0
    private val knownNewMoon = ZonedDateTime.parse("2026-01-18T19:52:00Z").toInstant().toEpochMilli()

    fun series(lat: Double, lon: Double, now: LocalDateTime): List<TidePoint> {
        val out = ArrayList<TidePoint>()
        val zone = ZoneId.systemDefault()
        for (dayOffset in -1L..1L) {
            val day = now.toLocalDate().plusDays(dayOffset).atStartOfDay()
            val dayStartMs = day.atZone(zone).toInstant().toEpochMilli()
            val daysSinceNew = (dayStartMs - knownNewMoon) / 86400000.0
            val cyclePos = ((daysSinceNew % SYNODIC) + SYNODIC) % SYNODIC
            val lunarAngle = cyclePos / SYNODIC * 2 * PI
            val spring = 0.5 + 0.5 * cos(2 * lunarAngle)
            val isMed = lat > 35 && lat < 45 && lon > -5.3 && lon < 36
            val mean = if (isMed) 0.45 else 2.35
            val amp = if (isMed) 0.18 else 1.05 + spring * 0.95
            val daysFromEpoch = dayStartMs / 86400000.0
            val basePhase = ((daysFromEpoch * 24) % M2) * (2 * PI / M2) + lon * PI / 180
            var m = 0
            while (m < 1440) {
                val h = m / 60.0
                val m2 = cos(2 * PI * h / M2 - basePhase)
                val s2 = 0.34 * cos(2 * PI * h / S2 - basePhase * 1.03)
                out.add(TidePoint(day.plusMinutes(m.toLong()), maxOf(0.08, mean + amp * (0.76 * m2 + 0.24 * s2))))
                m += 30
            }
        }
        return out
    }
}

package com.surftide.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.appwidget.AppWidgetManager
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.time.LocalDateTime
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

object WidgetRenderer {
    private const val PREFS = "surftide_widget_cache"
    private val hhmm = DateTimeFormatter.ofPattern("HH:mm")

    // ---------- Unidades (sincronizadas desde los ajustes de la app) ----------
    data class Units(val height: String, val wind: String, val temp: String)

    fun saveUnits(ctx: Context, height: String, wind: String, temp: String) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("u_height", height).putString("u_wind", wind).putString("u_temp", temp).apply()
    }

    private fun units(ctx: Context): Units {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return Units(p.getString("u_height", "m")!!, p.getString("u_wind", "kt")!!, p.getString("u_temp", "c")!!)
    }

    private fun fmtHeight(m: Double?, u: Units): String = when {
        m == null -> "--"
        u.height == "ft" -> String.format(Locale.US, "%.1f ft", m * 3.28084)
        else -> String.format(Locale.US, "%.1f m", m)
    }

    private fun fmtWind(kmh: Double?, u: Units): String = when {
        kmh == null -> "--"
        u.wind == "kmh" -> "${kmh.roundToInt()} km/h"
        else -> "${(kmh / 1.852).roundToInt()} kt"
    }

    private fun fmtTemp(c: Double?, u: Units): String = when {
        c == null -> "--°"
        u.temp == "f" -> "${(c * 9 / 5 + 32).roundToInt()}°"
        else -> "${c.roundToInt()}°"
    }

    private fun compass(deg: Double?): String {
        if (deg == null) return "--"
        val dirs = arrayOf("N", "NE", "E", "SE", "S", "SO", "O", "NO")
        return dirs[(((deg % 360) + 360) % 360 / 45.0).roundToInt() % 8]
    }

    private fun weatherEmoji(code: Int?): String = when {
        code == null -> "🌡️"
        code == 0 -> "☀️"
        code <= 3 -> "⛅"
        code <= 48 -> "🌫️"
        code <= 67 -> "🌧️"
        code <= 77 -> "❄️"
        code <= 82 -> "🌦️"
        else -> "⛈️"
    }

    private fun weatherText(code: Int?): String = when {
        code == null -> ""
        code == 0 -> "Despejado"
        code <= 3 -> "Nubes y claros"
        code <= 48 -> "Niebla"
        code <= 57 -> "Llovizna"
        code <= 67 -> "Lluvia"
        code <= 77 -> "Nieve"
        code <= 82 -> "Chubascos"
        else -> "Tormenta"
    }

    /** Misma lógica que la web: viento contra la dirección del swell. */
    private fun windRelation(windDir: Double?, swellDir: Double?, windKmh: Double?): String {
        if (windKmh == null) return ""
        if (windKmh < 10) return "GLASSY"
        if (windDir == null || swellDir == null) return ""
        val diff = abs(((windDir - swellDir + 540) % 360) - 180)
        return when {
            diff < 55 -> "OFFSHORE"
            diff < 115 -> "CROSS"
            else -> "ONSHORE"
        }
    }

    // ---------- Pintado ----------
    fun render(ctx: Context, d: SurfConditions, stale: Boolean, error: String? = null) {
        val u = units(ctx)
        val views = RemoteViews(ctx.packageName, R.layout.widget_surf)

        views.setTextViewText(R.id.w_place, "📍 ${d.placeName}")
        val ago = Duration.between(d.fetchedAt, ZonedDateTime.now(d.fetchedAt.zone)).toMinutes()
        val updated = when {
            error != null -> error
            ago < 2 -> "Actualizado ahora · ${d.fetchedAt.format(hhmm)}"
            else -> "Actualizado ${d.fetchedAt.format(hhmm)}" + if (stale) " · toca ↻" else ""
        }
        views.setTextViewText(R.id.w_updated, updated)

        // Olas
        views.setTextViewText(R.id.w_wave, fmtHeight(d.waveHeight, u))
        val waveSub = buildString {
            append(d.wavePeriod?.let { "${it.roundToInt()} s" } ?: "-- s")
            append(" · ").append(compass(d.waveDirection))
            if (d.swellHeight != null) append("\nSwell ").append(fmtHeight(d.swellHeight, u))
        }
        views.setTextViewText(R.id.w_wave_sub, if (d.waveHeight == null) "Sin datos de mar" else waveSub)

        // Viento
        views.setTextViewText(R.id.w_wind, "${fmtWind(d.windKmh, u)} ${compass(d.windDirection)}")
        val rel = windRelation(d.windDirection, d.waveDirection, d.windKmh)
        views.setTextViewText(
            R.id.w_wind_sub,
            "Rachas ${fmtWind(d.gustsKmh, u)}" + if (rel.isNotEmpty()) "\n$rel" else ""
        )

        // Tiempo
        views.setTextViewText(R.id.w_weather_title, "${weatherEmoji(d.weatherCode)} TIEMPO")
        views.setTextViewText(R.id.w_air, fmtTemp(d.airTemp, u))
        val waterLine = d.waterTemp?.let { "Agua ${fmtTemp(it, u)}" } ?: weatherText(d.weatherCode)
        views.setTextViewText(R.id.w_water, waterLine + if (d.waterTemp != null) "\n${weatherText(d.weatherCode)}" else "")

        // Marea
        val arrow = when (d.tideRising) { true -> "▲ subiendo"; false -> "▼ bajando"; null -> "" }
        views.setTextViewText(
            R.id.w_tide_now,
            "🌙 Marea ${d.tideNow?.let { String.format(Locale.US, "%.1f m", it) } ?: "--"} $arrow" +
                if (d.tideIsModel) " (est.)" else ""
        )
        views.setTextViewText(
            R.id.w_tide_next,
            d.nextTides.take(2).joinToString("  ·  ") {
                (if (it.high) "Pleamar " else "Bajamar ") + it.time.format(hhmm)
            }.ifEmpty { "--" }
        )
        if (d.tideCurve.size >= 2) {
            views.setImageViewBitmap(R.id.w_tide_chart, drawTide(d.tideCurve, ZonedDateTime.now(d.fetchedAt.zone).toLocalDateTime()))
        }

        SurfWidgetProvider.attachClicks(ctx, views)
        AppWidgetManager.getInstance(ctx).updateAppWidget(SurfWidgetProvider.widgetIds(ctx), views)
    }

    fun showRefreshing(ctx: Context) {
        val views = RemoteViews(ctx.packageName, R.layout.widget_surf)
        views.setTextViewText(R.id.w_updated, "Actualizando…")
        AppWidgetManager.getInstance(ctx).partiallyUpdateAppWidget(SurfWidgetProvider.widgetIds(ctx), views)
    }

    fun renderCachedOrPlaceholder(ctx: Context, error: String? = null) {
        val cached = loadCache(ctx)
        if (cached != null) {
            render(ctx, cached, stale = true, error = error)
        } else {
            val views = RemoteViews(ctx.packageName, R.layout.widget_surf)
            views.setTextViewText(R.id.w_updated, error ?: ctx.getString(R.string.widget_loading))
            SurfWidgetProvider.attachClicks(ctx, views)
            AppWidgetManager.getInstance(ctx).updateAppWidget(SurfWidgetProvider.widgetIds(ctx), views)
        }
    }

    private fun drawTide(curve: List<TidePoint>, now: LocalDateTime): Bitmap {
        val w = 720
        val h = 150
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val start = curve.first().time
        val totalMin = Duration.between(start, curve.last().time).toMinutes().toFloat().coerceAtLeast(1f)
        val minH = curve.minOf { it.height }
        val maxH = curve.maxOf { it.height }
        val range = (maxH - minH).coerceAtLeast(0.1)
        val pad = 10f
        fun x(t: LocalDateTime) = Duration.between(start, t).toMinutes() / totalMin * w
        fun y(v: Double) = (pad + (1 - (v - minH) / range) * (h - 2 * pad)).toFloat()

        val line = Path()
        curve.forEachIndexed { i, p -> if (i == 0) line.moveTo(x(p.time), y(p.height)) else line.lineTo(x(p.time), y(p.height)) }
        val fill = Path(line).apply { lineTo(w.toFloat(), h.toFloat()); lineTo(0f, h.toFloat()); close() }

        c.drawPath(fill, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, 0f, 0f, h.toFloat(), Color.argb(110, 0, 229, 255), Color.argb(10, 2, 132, 199), Shader.TileMode.CLAMP)
        })
        c.drawPath(line, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; strokeWidth = 4f; color = Color.rgb(0, 229, 255)
        })

        // Marcas de pleamar/bajamar
        val dot = Paint(Paint.ANTI_ALIAS_FLAG)
        SurfData.findExtrema(curve).forEach { e ->
            val ex = x(e.time)
            if (ex < 0 || ex > w) return@forEach
            dot.color = if (e.high) Color.rgb(56, 189, 248) else Color.rgb(245, 158, 11)
            c.drawCircle(ex, y(e.height), 7f, dot)
        }

        // Línea de "ahora"
        val nx = x(now)
        c.drawLine(nx, 0f, nx, h.toFloat(), Paint().apply {
            color = Color.WHITE; strokeWidth = 3f; pathEffect = DashPathEffect(floatArrayOf(8f, 6f), 0f)
        })
        SurfData.interpolate(curve, now)?.let { c.drawCircle(nx, y(it), 9f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }) }
        return bmp
    }

    // ---------- Caché (para pintar al instante y sin conexión) ----------
    fun saveCache(ctx: Context, d: SurfConditions) {
        val j = JSONObject()
            .put("place", d.placeName).put("lat", d.lat).put("lon", d.lon)
            .put("at", d.fetchedAt.toString())
            .put("wh", d.waveHeight).put("wp", d.wavePeriod).put("wd", d.waveDirection)
            .put("sh", d.swellHeight).put("sp", d.swellPeriod).put("sst", d.waterTemp)
            .put("air", d.airTemp).put("code", d.weatherCode)
            .put("wk", d.windKmh).put("wdir", d.windDirection).put("gust", d.gustsKmh)
            .put("model", d.tideIsModel)
            .put("curve", JSONArray().apply { d.tideCurve.forEach { put(JSONArray().put(it.time.toString()).put(it.height)) } })
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("last", j.toString()).apply()
    }

    private fun JSONObject.d(k: String): Double? = if (isNull(k)) null else optDouble(k).takeIf { !it.isNaN() }

    private fun loadCache(ctx: Context): SurfConditions? = runCatching {
        val s = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("last", null) ?: return null
        val j = JSONObject(s)
        val arr = j.getJSONArray("curve")
        val curve = (0 until arr.length()).map {
            val p = arr.getJSONArray(it)
            TidePoint(LocalDateTime.parse(p.getString(0)), p.getDouble(1))
        }
        val at = ZonedDateTime.parse(j.getString("at"))
        // Recalcula estado de marea respecto a la hora actual con la curva guardada
        val nowLocal = ZonedDateTime.now(at.zone).toLocalDateTime()
        val tideNow = SurfData.interpolate(curve, nowLocal)
        val soon = SurfData.interpolate(curve, nowLocal.plusMinutes(30))
        SurfConditions(
            placeName = j.getString("place"), lat = j.getDouble("lat"), lon = j.getDouble("lon"),
            fetchedAt = at,
            waveHeight = j.d("wh"), wavePeriod = j.d("wp"), waveDirection = j.d("wd"),
            swellHeight = j.d("sh"), swellPeriod = j.d("sp"), waterTemp = j.d("sst"),
            airTemp = j.d("air"), weatherCode = j.d("code")?.toInt(),
            windKmh = j.d("wk"), windDirection = j.d("wdir"), gustsKmh = j.d("gust"),
            tideCurve = curve, tideNow = tideNow,
            tideRising = if (tideNow != null && soon != null) soon >= tideNow else null,
            nextTides = SurfData.findExtrema(curve).filter { it.time.isAfter(nowLocal) }.take(3),
            tideIsModel = j.optBoolean("model"),
        )
    }.getOrNull()
}

package com.surftide.app

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Descarga las condiciones para la ubicación actual y repinta todos los widgets. */
class SurfWidgetWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val ctx = applicationContext
        if (!SurfWidgetProvider.hasWidgets(ctx)) return@withContext Result.success()

        val saved = SpotStore.savedSpot(ctx)
        var spot: Spot = saved ?: Spot(43.3858, -2.6989, "Mundaka · Bizkaia", fromGps = false)

        // Si el usuario no fijó un spot concreto en la app, seguimos al GPS.
        if (!SpotStore.usesFixedSpot(ctx)) {
            val loc = SpotStore.currentLocation(ctx)
            if (loc != null) {
                val moved = saved == null ||
                    distanceKm(saved.lat, saved.lon, loc.latitude, loc.longitude) > 1.0 ||
                    saved.name.isNullOrBlank()
                val name = if (moved) SurfData.reverseGeocode(loc.latitude, loc.longitude) else saved?.name
                spot = Spot(loc.latitude, loc.longitude, name, fromGps = true)
                SpotStore.saveSpot(ctx, spot.lat, spot.lon, spot.name, fromGps = true)
            }
        }

        val placeName = spot.name?.takeIf { it.isNotBlank() }
            ?: String.format(java.util.Locale.US, "%.2f°, %.2f°", spot.lat, spot.lon)

        try {
            val data = SurfData.fetch(spot.lat, spot.lon, placeName)
            WidgetRenderer.saveCache(ctx, data)
            WidgetRenderer.render(ctx, data, stale = false)
            Result.success()
        } catch (e: Exception) {
            WidgetRenderer.renderCachedOrPlaceholder(ctx, error = "Sin conexión · toca ↻")
            if (runAttemptCount < 3) Result.retry() else Result.failure()
        }
    }

    private fun distanceKm(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val r = FloatArray(1)
        android.location.Location.distanceBetween(lat1, lon1, lat2, lon2, r)
        return r[0] / 1000.0
    }
}

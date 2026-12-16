package com.surftide.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import androidx.core.content.ContextCompat
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.Executors
import kotlin.coroutines.resume

data class Spot(val lat: Double, val lon: Double, val name: String?, val fromGps: Boolean)

/** Guarda el último spot (GPS o elegido en la app) y obtiene la ubicación del móvil. */
object SpotStore {
    private const val PREFS = "surftide_widget"

    fun saveSpot(ctx: Context, lat: Double, lon: Double, name: String?, fromGps: Boolean) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putFloat("lat", lat.toFloat())
            .putFloat("lon", lon.toFloat())
            .putString("name", name)
            .putBoolean("gps", fromGps)
            .putLong("ts", System.currentTimeMillis())
            .apply()
    }

    fun savedSpot(ctx: Context): Spot? {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!p.contains("lat")) return null
        return Spot(
            p.getFloat("lat", 0f).toDouble(),
            p.getFloat("lon", 0f).toDouble(),
            p.getString("name", null),
            p.getBoolean("gps", true),
        )
    }

    /** true si el usuario eligió un spot fijo en la app (no "Mi ubicación"). */
    fun usesFixedSpot(ctx: Context): Boolean {
        val s = savedSpot(ctx) ?: return false
        return !s.fromGps
    }

    fun hasLocationPermission(ctx: Context) =
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** Ubicación actual del móvil (o la última conocida); null si no hay permiso o no se obtiene. */
    @SuppressLint("MissingPermission")
    suspend fun currentLocation(ctx: Context): Location? {
        if (!hasLocationPermission(ctx)) return null
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = lm.getProviders(true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val provider = when {
                LocationManager.FUSED_PROVIDER in providers -> LocationManager.FUSED_PROVIDER
                LocationManager.NETWORK_PROVIDER in providers -> LocationManager.NETWORK_PROVIDER
                LocationManager.GPS_PROVIDER in providers -> LocationManager.GPS_PROVIDER
                else -> null
            }
            if (provider != null) {
                val fresh = runCatching {
                    withTimeoutOrNull(12_000) {
                        suspendCancellableCoroutine<Location?> { cont ->
                            val signal = CancellationSignal()
                            cont.invokeOnCancellation { signal.cancel() }
                            val executor = Executors.newSingleThreadExecutor()
                            lm.getCurrentLocation(provider, signal, executor) { loc ->
                                executor.shutdown()
                                if (cont.isActive) cont.resume(loc)
                            }
                        }
                    }
                }.getOrNull()
                if (fresh != null) return fresh
            }
        }

        return providers.mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
            .maxByOrNull { it.time }
    }
}

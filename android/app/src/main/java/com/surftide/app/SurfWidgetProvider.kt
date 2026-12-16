package com.surftide.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

class SurfWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        // Pinta enseguida lo último guardado (o "cargando") y pide datos frescos.
        WidgetRenderer.renderCachedOrPlaceholder(context)
        schedulePeriodic(context)
        refreshNow(context)
    }

    override fun onEnabled(context: Context) {
        schedulePeriodic(context)
    }

    override fun onDisabled(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(PERIODIC_WORK)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_REFRESH) {
            WidgetRenderer.showRefreshing(context)
            refreshNow(context)
        }
    }

    companion object {
        const val ACTION_REFRESH = "com.surftide.app.ACTION_REFRESH"
        private const val PERIODIC_WORK = "surftide_widget_periodic"
        private const val ONE_SHOT_WORK = "surftide_widget_now"

        private val netConstraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        fun schedulePeriodic(context: Context) {
            val req = PeriodicWorkRequestBuilder<SurfWidgetWorker>(30, TimeUnit.MINUTES)
                .setConstraints(netConstraints)
                .build()
            WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork(PERIODIC_WORK, ExistingPeriodicWorkPolicy.UPDATE, req)
        }

        fun refreshNow(context: Context) {
            if (!hasWidgets(context)) return
            val req = OneTimeWorkRequestBuilder<SurfWidgetWorker>()
                .setConstraints(netConstraints)
                .build()
            WorkManager.getInstance(context)
                .enqueueUniqueWork(ONE_SHOT_WORK, ExistingWorkPolicy.REPLACE, req)
        }

        fun widgetIds(context: Context): IntArray =
            AppWidgetManager.getInstance(context)
                .getAppWidgetIds(ComponentName(context, SurfWidgetProvider::class.java))

        fun hasWidgets(context: Context) = widgetIds(context).isNotEmpty()

        /** Toque en el widget → abre la app; botón ↻ → refresca. */
        fun attachClicks(context: Context, views: RemoteViews) {
            val open = PendingIntent.getActivity(
                context, 0,
                Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            views.setOnClickPendingIntent(R.id.widget_root, open)
            val refresh = PendingIntent.getBroadcast(
                context, 1,
                Intent(context, SurfWidgetProvider::class.java).setAction(ACTION_REFRESH),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            views.setOnClickPendingIntent(R.id.w_refresh, refresh)
        }
    }
}

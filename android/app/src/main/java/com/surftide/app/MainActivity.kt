package com.surftide.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.webkit.WebViewAssetLoader

/**
 * Envuelve la web app (copiada en assets/www) en un WebView y expone un
 * pequeño puente JS ("SurfTideAndroid") para comunicarse con el widget.
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private var pendingGeo: Pair<String, GeolocationPermissions.Callback>? = null

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setGeolocationEnabled(true)
            allowFileAccess = false
            allowContentAccess = false
        }
        webView.setBackgroundColor(0xFF050F1A.toInt())

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.host == "appassets.androidplatform.net") return false
                // Enlaces externos → navegador
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                if (SpotStore.hasLocationPermission(this@MainActivity)) {
                    callback.invoke(origin, true, false)
                } else {
                    pendingGeo = origin to callback
                    requestPermissions(
                        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
                        REQ_LOCATION,
                    )
                }
            }
        }

        webView.addJavascriptInterface(Bridge(), "SurfTideAndroid")

        if (savedInstanceState != null) webView.restoreState(savedInstanceState)
        else webView.loadUrl(START_URL)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_LOCATION) {
            val granted = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
            pendingGeo?.let { (origin, cb) -> cb.invoke(origin, granted, false) }
            pendingGeo = null
            if (granted) SurfWidgetProvider.refreshNow(this)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    override fun onStop() {
        super.onStop()
        // Al salir de la app el widget se pone al día con el último spot.
        SurfWidgetProvider.refreshNow(this)
    }

    inner class Bridge {
        /** La web avisa del spot que está mostrando (GPS o elegido en el selector). */
        @JavascriptInterface
        fun saveSpot(lat: Double, lon: Double, name: String?, fromGps: Boolean) {
            SpotStore.saveSpot(this@MainActivity, lat, lon, name, fromGps)
        }

        @JavascriptInterface
        fun saveUnits(height: String, wind: String, temp: String) {
            WidgetRenderer.saveUnits(this@MainActivity, height, wind, temp)
        }

        @JavascriptInterface
        fun canPinWidget(): Boolean =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                AppWidgetManager.getInstance(this@MainActivity).isRequestPinAppWidgetSupported

        /** Muestra el diálogo del sistema para añadir el widget a la pantalla de inicio. */
        @JavascriptInterface
        fun pinWidget() {
            runOnUiThread {
                val mgr = AppWidgetManager.getInstance(this@MainActivity)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mgr.isRequestPinAppWidgetSupported) {
                    mgr.requestPinAppWidget(ComponentName(this@MainActivity, SurfWidgetProvider::class.java), null, null)
                } else {
                    Toast.makeText(
                        this@MainActivity,
                        "Mantén pulsada la pantalla de inicio → Widgets → SurfTide",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            }
        }
    }

    companion object {
        private const val REQ_LOCATION = 42
        private const val START_URL = "https://appassets.androidplatform.net/assets/www/index.html"
    }
}

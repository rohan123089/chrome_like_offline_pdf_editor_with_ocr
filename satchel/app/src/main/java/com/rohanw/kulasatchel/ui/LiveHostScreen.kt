package com.rohanw.kulasatchel.ui

import android.annotation.SuppressLint
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.rohanw.kulasatchel.SatchelViewModel
import org.json.JSONObject

/**
 * WebView host for own-device Live (notes + PDF ink) over the Sync Kit / Yjs relay bundle.
 * Bridge: SatchelLive.* ↔ assets/live/host.html + bundle.js
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun LiveHostScreen(vm: SatchelViewModel) {
    val session = vm.liveSession ?: return
    val bridge = remember(session.rel) {
        object {
            @JavascriptInterface
            fun hostReady() {
                /* openLive injected after page load */
            }

            @JavascriptInterface
            fun onReady(json: String) { /* no-op */ }

            @JavascriptInterface
            fun onStatus(status: String, peer: String) {
                vm.liveStatus = status
                vm.livePeer = peer
            }

            @JavascriptInterface
            fun flushText(text: String) {
                vm.flushLiveText(text)
            }

            @JavascriptInterface
            fun flushInk(json: String) {
                vm.flushLiveInk(json)
            }

            @JavascriptInterface
            fun persistYdoc(updateB64: String) {
                vm.persistLiveYdoc(updateB64)
            }

            @JavascriptInterface
            fun onPeers(n: Int) {
                if (n > 0) vm.livePeer = "laptop"
            }

            @JavascriptInterface
            fun onText(text: String) {
                /* live mirror — flush on leave */
            }

            @JavascriptInterface
            fun leaveLive() {
                vm.closeLive()
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose { /* WebView destroyed with AndroidView */ }
    }

    AndroidView(
        modifier = Modifier.fillMaxSize(),
        factory = { ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                addJavascriptInterface(bridge, "SatchelLive")
                webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView?, url: String?) {
                        val payload = JSONObject().apply {
                            put("kind", session.kind)
                            put("relPath", session.rel)
                            put("fileId", session.fileId)
                            put("seedText", session.seedText)
                            put("seedInk", session.seedInk)
                            put("relayUrl", session.relayUrl)
                            put("relayHttpUrl", session.relayUrl)
                            put("relayToken", session.relayToken)
                            put("relayWsUrl", session.relayWsUrl)
                            put("workspaceId", session.workspaceId)
                            put("remoteWorkspaceId", session.workspaceId)
                            put("keyB64", session.keyB64)
                            put("displayName", session.deviceLabel)
                            put("pageCount", 1)
                        }
                        val js = "window.SatchelLiveHost && window.SatchelLiveHost.openLive(${JSONObject.quote(payload.toString())});"
                        view?.evaluateJavascript(js, null)
                    }
                }
                loadUrl("file:///android_asset/live/host.html")
            }
        },
    )
}

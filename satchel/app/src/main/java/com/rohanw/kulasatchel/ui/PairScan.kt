package com.rohanw.kulasatchel.ui

import android.content.Context
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode

/**
 * Scans the QR code the laptop shows (Settings → Pair phone). Uses Google's code scanner, so Satchel
 * needs no camera permission of its own and no scanning code. If Play services is missing or the scan
 * fails, [onFail] gets a plain sentence and the caller offers "paste the code" instead.
 */
object PairScan {
    fun start(ctx: Context, onRaw: (String) -> Unit, onFail: (String) -> Unit) {
        val options = GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .enableAutoZoom()
            .build()
        runCatching {
            GmsBarcodeScanning.getClient(ctx, options).startScan()
                .addOnSuccessListener { barcode ->
                    val raw = barcode.rawValue
                    if (raw.isNullOrBlank()) onFail("Couldn't read that code. Try again, or paste it instead.")
                    else onRaw(raw)
                }
                .addOnCanceledListener { /* backed out: nothing to say */ }
                .addOnFailureListener {
                    onFail("QR scanning isn't available on this phone. Paste the code from the laptop instead.")
                }
        }.onFailure {
            onFail("QR scanning isn't available on this phone. Paste the code from the laptop instead.")
        }
    }
}

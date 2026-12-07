package com.rohanw.kulasatchel.ui

import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.rohanw.kulasatchel.SatchelViewModel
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

/**
 * Returns the function the "Scan QR" buttons call. Tries Google's scanner first; if Play services can't
 * provide it (missing, module not downloaded, no network) it opens Satchel's own camera scanner instead,
 * and only falls back to the paste box if the camera permission is refused.
 */
@Composable
fun rememberPairScanner(vm: SatchelViewModel): () -> Unit {
    val ctx = LocalContext.current
    val camera = rememberLauncherForActivityResult(ScanContract()) { res ->
        val raw = res.contents
        if (!raw.isNullOrBlank()) {
            vm.pairFromScan(raw)
        } else if (res.originalIntent?.hasExtra(com.google.zxing.client.android.Intents.Scan.MISSING_CAMERA_PERMISSION) == true) {
            vm.message = "Satchel needs camera permission to scan. Allow it, or paste the code instead."
            vm.pairPasteOpen = true
        }
    }
    return {
        PairScan.start(
            ctx,
            onRaw = { vm.pairFromScan(it) },
            onFail = {
                camera.launch(
                    ScanOptions()
                        .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                        .setPrompt("Point at the QR code on your laptop")
                        .setBeepEnabled(false)
                        .setOrientationLocked(false),
                )
            },
        )
    }
}

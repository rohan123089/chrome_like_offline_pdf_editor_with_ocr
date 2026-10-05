package com.rohanw.pdfeditor.pdf

import com.rohanw.pdfeditor.core.Box
import com.tom_roush.pdfbox.cos.COSBase
import com.tom_roush.pdfbox.cos.COSName
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDCheckBox
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDChoice
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDComboBox
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDField
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDPushButton
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDRadioButton
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDSignatureField
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDTerminalField
import com.tom_roush.pdfbox.pdmodel.interactive.form.PDTextField
import java.io.ByteArrayOutputStream

enum class FieldKind { Text, Check, Radio, Choice }

/**
 * One widget of an AcroForm field. [rect] is in PDF user space on 0-based [pageIndex].
 * For check boxes and radio buttons [onValue] is the value this widget stands for.
 */
data class FormWidget(
    val name: String,
    val label: String,
    val kind: FieldKind,
    val pageIndex: Int,
    val rect: Box,
    val value: String,
    val onValue: String = "",
    val options: List<String> = emptyList(),
    val optionLabels: List<String> = emptyList(),
    val multiline: Boolean = false,
    val editable: Boolean = false,
    val maxLen: Int = 0,
    val readOnly: Boolean = false,
)

/** Fills the PDF's own form fields (AcroForm). Values are written into the base PDF. */
object Forms {
    private fun load(bytes: ByteArray, password: String?): PDDocument =
        PDDocument.load(bytes, password.orEmpty()).also { if (it.isEncrypted) it.isAllSecurityToBeRemoved = true }

    private fun onState(w: PDAnnotationWidget): String =
        w.appearance?.normalAppearance?.takeIf { it.isSubDictionary }?.subDictionary?.keys
            ?.map { it.name }?.firstOrNull { it != "Off" }.orEmpty()

    fun read(bytes: ByteArray, password: String?): List<FormWidget> = runCatching {
        load(bytes, password).use { doc ->
            val form = doc.documentCatalog.acroForm ?: return emptyList()
            val pageOf = HashMap<COSBase, Int>()
            doc.pages.forEachIndexed { i, p ->
                runCatching { p.annotations }.getOrNull()?.forEach { a -> pageOf[a.cosObject] = i }
            }
            val out = ArrayList<FormWidget>()
            for (field in form.fieldTree) {
                if (field !is PDTerminalField) continue
                if (field is PDSignatureField || field is PDPushButton) continue
                val name = field.fullyQualifiedName ?: continue
                val label = field.alternateFieldName?.takeIf { it.isNotBlank() } ?: field.partialName ?: name
                for (w in field.widgets) {
                    val r = w.rectangle ?: continue
                    if (r.width < 2 || r.height < 2) continue
                    val page = pageOf[w.cosObject] ?: w.page?.let { doc.pages.indexOf(it) }?.takeIf { it >= 0 } ?: continue
                    val box = Box(r.lowerLeftX.toDouble(), r.lowerLeftY.toDouble(), r.upperRightX.toDouble(), r.upperRightY.toDouble())
                    val ro = field.isReadOnly
                    out += when (field) {
                        is PDTextField -> FormWidget(
                            name, label, FieldKind.Text, page, box, field.value.orEmpty(),
                            multiline = field.isMultiline, maxLen = field.maxLen.coerceAtLeast(0), readOnly = ro,
                        )
                        is PDCheckBox -> FormWidget(name, label, FieldKind.Check, page, box, field.value.orEmpty(), onValue = onState(w).ifEmpty { field.onValue }, readOnly = ro)
                        is PDRadioButton -> FormWidget(name, label, FieldKind.Radio, page, box, field.value.orEmpty(), onValue = onState(w), readOnly = ro)
                        is PDChoice -> FormWidget(
                            name, label, FieldKind.Choice, page, box, field.value.firstOrNull().orEmpty(),
                            options = field.optionsExportValues, optionLabels = field.optionsDisplayValues,
                            editable = field is PDComboBox && field.isEdit, readOnly = ro,
                        )
                        else -> continue
                    }
                }
            }
            out
        }
    }.getOrDefault(emptyList())

    class Applied(val bytes: ByteArray, val failed: List<String>)

    /** Sets field values by fully qualified name. Check boxes and radios take their on value, or "Off". */
    fun apply(bytes: ByteArray, password: String?, values: Map<String, String>): Applied = load(bytes, password).use { doc ->
        val form = doc.documentCatalog.acroForm ?: return Applied(bytes, values.keys.toList())
        val failed = ArrayList<String>()
        for ((name, v) in values) {
            val f: PDField = form.getField(name) ?: run { failed += name; null } ?: continue
            val ok = runCatching {
                when (f) {
                    is PDCheckBox -> if (v == "Off" || v.isEmpty()) f.unCheck() else if (v in f.onValues) f.setValue(v) else f.check()
                    is PDRadioButton -> f.setValue(v.ifEmpty { "Off" })
                    is PDChoice -> f.setValue(v)
                    is PDTextField -> f.setValue(v)
                    else -> error("not fillable")
                }
            }.isSuccess
            if (!ok) {
                // Some forms have fonts PDFBox can't lay out; the value still goes in and viewers redraw it.
                val okRaw = runCatching {
                    f.cosObject.setString(COSName.V, v)
                    form.needAppearances = true
                }.isSuccess
                if (!okRaw) failed += name
            }
        }
        Applied(ByteArrayOutputStream().also { doc.save(it) }.toByteArray(), failed)
    }
}

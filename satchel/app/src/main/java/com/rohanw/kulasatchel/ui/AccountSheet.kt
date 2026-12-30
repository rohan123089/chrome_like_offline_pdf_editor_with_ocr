package com.rohanw.kulasatchel.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.ui.theme.SheetShape

/** Opens as a browser tab on top of this app where the browser can (the extra asks for that), so Android keeps the app awake to hear the answer. */
private fun openPage(context: Context, url: String) {
    val i = Intent(Intent.ACTION_VIEW, Uri.parse(url))
    i.putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) })
    context.startActivity(i)
}

@Composable
fun CloudflareButton(vm: SatchelViewModel, label: String) {
    val context = LocalContext.current
    Button(
        onClick = { vm.signInCloudflare { url -> runCatching { openPage(context, url) }.onFailure { vm.closeAccount(); vm.message = "No browser found to sign in with" } } },
        colors = ButtonDefaults.buttonColors(containerColor = Paper.colors.accent, contentColor = androidx.compose.ui.graphics.Color.White),
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
    ) { Text(label) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountSheet(vm: SatchelViewModel) {
    val step = vm.accountStep ?: return
    var password by remember { mutableStateOf("") }
    ModalBottomSheet(
        onDismissRequest = { vm.closeAccount() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Paper.colors.surface,
        shape = SheetShape,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 28.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when (step) {
                is SatchelViewModel.AccountStep.Browser -> {
                    Title("Finish signing in in your browser")
                    Body("Sign in on Cloudflare's page and press Authorize, then come back here.")
                }
                is SatchelViewModel.AccountStep.Pick -> {
                    Title("Which Cloudflare account?")
                    for (a in step.accounts) TextButton(onClick = { vm.pickAccount(a) }, modifier = Modifier.heightIn(min = 48.dp)) { Text(a.name, color = Paper.colors.ink) }
                }
                is SatchelViewModel.AccountStep.Password -> {
                    Title("Type your Kula password")
                    Body("Signed in to ${step.name}. This is the password you chose in Kula on your computer.")
                    OutlinedTextField(
                        value = password, onValueChange = { password = it }, label = { Text("Kula password") }, singleLine = true, enabled = !step.busy,
                        isError = step.error != null, supportingText = step.error?.let { { Text(it) } },
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { vm.finishAccount(password) }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Button(
                        onClick = { vm.finishAccount(password) }, enabled = !step.busy && password.isNotEmpty(),
                        colors = ButtonDefaults.buttonColors(containerColor = Paper.colors.accent, contentColor = androidx.compose.ui.graphics.Color.White),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) { Text(if (step.busy) "Connecting…" else "Connect") }
                }
                is SatchelViewModel.AccountStep.Failed -> { Title("That didn't work"); Body(step.why) }
            }
            TextButton(onClick = { vm.closeAccount() }, modifier = Modifier.heightIn(min = 48.dp)) { Text(if (step is SatchelViewModel.AccountStep.Failed) "Close" else "Cancel", color = Paper.colors.ink) }
        }
    }
}

@Composable private fun Title(t: String) = Text(t, style = MaterialTheme.typography.titleLarge, color = Paper.colors.ink)
@Composable private fun Body(t: String) = Text(t, style = MaterialTheme.typography.bodyMedium, color = Paper.colors.muted)
